"""Makes the small GeoPackages that localGeoPackage.test.ts reads, and GDAL's own answers for them.

All positions and names are invented. Run from the repository (uses the GDAL that comes with QGIS):

    python app/web/src/test/fixtures/make_gpkg_fixtures.py
"""
import json
import math
import os
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[4] / "tools"))
from qgis_python import ensure_osgeo  # noqa: E402

ensure_osgeo()
from osgeo import gdal, ogr, osr  # noqa: E402

gdal.UseExceptions()
gdal.SetConfigOption("OGR_SQLITE_PRAGMA", "page_size=1024")  # small pages: small files, and overflow pages sooner
gdal.SetConfigOption("OGR_CURRENT_DATE", "2026-12-10T00:00:00.000Z")


def srs(epsg):
    s = osr.SpatialReference()
    s.ImportFromEPSG(epsg)
    s.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    return s


def to_lonlat(epsg):
    return osr.CoordinateTransformation(srs(epsg), srs(4326))


def create(name):
    path = HERE / name
    if path.exists():
        os.remove(path)
    return gdal.GetDriverByName("GPKG").Create(str(path), 0, 0, 0, gdal.GDT_Unknown)


def add(ds, name, epsg, kind, fields, rows):
    layer = ds.CreateLayer(name, srs(epsg) if epsg else None, kind)
    for fname, ftype, sub in fields:
        d = ogr.FieldDefn(fname, ftype)
        d.SetSubType(sub)
        layer.CreateField(d)
    for wkt, values in rows:
        f = ogr.Feature(layer.GetLayerDefn())
        for (fname, _, _), v in zip(fields, values):
            if v is not None:
                f.SetField(fname, v)
        if wkt:
            f.SetGeometry(ogr.CreateGeometryFromWkt(wkt))
        layer.CreateFeature(f)
    return layer


NAME = [("name", ogr.OFTString, 0)]
ds = create("layers.gpkg")
add(ds, "turbines", 7855, ogr.wkbPoint25D,
    NAME + [("height", ogr.OFTReal, 0), ("number", ogr.OFTInteger64, 0), ("built", ogr.OFTInteger, ogr.OFSTBoolean), ("day", ogr.OFTDate, 0)],
    [(f"POINT Z ({400000 + i * 613} {5750000 + i * 317} {100 + i})", (f"T{i + 1} é", 149.5 + i, 9007199254740993 if i == 0 else -i * 70000, i % 2, "2026/12/10")) for i in range(120)]
    + [("POINT Z (500000 5700000 5)", (None, None, None, None, None))])
n = 3000
ring = ", ".join(f"{600000 + 5000 * math.cos(2 * math.pi * i / n):.3f} {5800000 + 5000 * math.sin(2 * math.pi * (i % n) / n):.3f}" for i in range(n + 1))
add(ds, "boundary", 28355, ogr.wkbMultiPolygon, NAME,
    [(f"MULTIPOLYGON ((({ring}), (600000 5800000, 600100 5800000, 600100 5800100, 600000 5800000)), ((610000 5800000, 611000 5800000, 611000 5801000, 610000 5800000)))", ("Big",))])
add(ds, "tracks", 4326, ogr.wkbLineStringZM, NAME, [("LINESTRING ZM (146 -38 10 1, 146.1 -38.1 20 2)", ("Track",))])
add(ds, "mixed", 7844, ogr.wkbUnknown, NAME,
    [("GEOMETRYCOLLECTION (POINT (146 -38), GEOMETRYCOLLECTION (LINESTRING (146 -38, 147 -38), POLYGON ((146 -38, 147 -38, 147 -37, 146 -38))))", ("Nested",)),
     ("MULTIPOINT ((146 -38), (147 -38))", ("Points",)),
     ("MULTILINESTRING ((146 -38, 147 -38), (146 -37, 147 -37))", ("Lines",)),
     ("COMPOUNDCURVE ((146 -38, 147 -38), CIRCULARSTRING (147 -38, 147.5 -37.5, 147 -37))", ("Arc",)),
     ("MULTISURFACE (((146 -38, 147 -38, 147 -37, 146 -38)))", ("Straight surface",))])
add(ds, "gaps", 7844, ogr.wkbUnknown, NAME,
    [(None, ("No shape",)), ("POINT EMPTY", ("Empty point",)), ("POLYGON EMPTY", ("Empty area",)), ("POINT (146.5 -38.5)", ("Real",))])
add(ds, "amg", 20255, ogr.wkbPoint, NAME, [("POINT (400000 5750000)", ("AGD66",))])
add(ds, "owners_list", None, ogr.wkbNone, NAME, [(None, ("Only a table",))])
ds = None
tile = gdal.GetDriverByName("MEM").Create("", 256, 256, 3)
tile.SetProjection(srs(3857).ExportToWkt())
tile.SetGeoTransform((16000000, 10, 0, -4600000, 0, -10))
gdal.GetDriverByName("GPKG").CreateCopy(str(HERE / "layers.gpkg"), tile, options=["APPEND_SUBDATASET=YES", "RASTER_TABLE=picture"])

ds = create("one.gpkg")
add(ds, "site", 7899, ogr.wkbPolygon, NAME, [("POLYGON ((2600000 2400000, 2601000 2400000, 2601000 2401000, 2600000 2400000))", ("Site A",))])
ds = None
for f in ("layers.gpkg", "one.gpkg"):
    ds = gdal.OpenEx(str(HERE / f), gdal.OF_UPDATE | gdal.OF_VECTOR)
    ds.ExecuteSQL("VACUUM")
    ds = None

# GDAL's answers: every position of every layer, and one position in each coordinate system the app converts.
expected = {"layers": {}, "systems": []}
ds = gdal.OpenEx(str(HERE / "layers.gpkg"), gdal.OF_VECTOR)
for i in range(ds.GetLayerCount()):
    layer = ds.GetLayer(i)
    if not layer.GetSpatialRef():
        continue
    t = osr.CoordinateTransformation(layer.GetSpatialRef(), srs(4326))
    entry = {"count": layer.GetFeatureCount()}
    if layer.GetName() in ("turbines", "boundary"):
        pts = []
        for f in layer:
            g = f.GetGeometryRef().Clone()
            g.Transform(t)
            line = g if g.GetGeometryType() in (ogr.wkbPoint, ogr.wkbPoint25D) else g.GetGeometryRef(0).GetGeometryRef(0)
            pts += [[round(line.GetX(k), 8), round(line.GetY(k), 8)] for k in range(0, line.GetPointCount(), 100)]
        entry["points"] = pts
    expected["layers"][layer.GetName()] = entry
ds = None
for epsg in [*range(7849, 7857), *range(28349, 28357), *range(32749, 32757), 3857, 7899, 3111, 3308, 8058, 3577, 9473]:
    zone = epsg % 100
    lon, lat = (zone * 6 - 181, -33.0) if 49 <= zone <= 56 and epsg not in (3857,) else (146.5, -36.5)
    s = srs(epsg)
    x, y, _ = osr.CoordinateTransformation(srs(4326), s).TransformPoint(lon, lat)
    x, y = round(x, 3), round(y, 3)
    back = to_lonlat(epsg).TransformPoint(x, y)
    expected["systems"].append({"epsg": epsg, "xy": [x, y], "lonlat": [round(back[0], 8), round(back[1], 8)]})
(HERE / "gpkg_expected.json").write_text(json.dumps(expected, separators=(",", ":")) + "\n", encoding="utf-8")
