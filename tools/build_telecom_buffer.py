"""Build the telecommunications buffer (old source 389) as polygons, from the ACMA distance raster.

The source is a Float32 raster of the distance (metres) from each cell to the nearest ACMA telecommunications line
(`Layers\\Rasters\\Telecom_ACMA_line Distance From Nearest_VIC__4aa67b70.tif`, 0.00099 degree cells, EPSG:4326,
no-data -9999). The old QGIS project ("Wind Prospecting Vic.qgz", layer "Telecom line WP") drew it as one red colour
with every cell from 200 to 70,000 m fully transparent, so the buffer the owner saw is "cells closer than 200 m".
This tool keeps exactly those cells and turns them into polygons (gdal.Polygonize, 8-connected), one feature per
connected patch, so the buffer can be drawn with a solid edge (REQ198), counted in hectares and used as a land rule.

    python tools/build_telecom_buffer.py                    # writes <out> (default: web-gis-data/derived/...)
    python tools/build_telecom_buffer.py --out <scratch>/telecom-buffer-200m.gpkg
    python tools/build_telecom_buffer.py --below 200        # the cut-off in metres (default 200, as the old map)

Output: a GeoPackage with layer `features` (EPSG:4326; fields `fid`, `below_m`; for the map tiles) and layer
`pieces` (the same cells cut into 128-cell blocks; read by box by the server), both with an R-tree. The cells' edges are
kept as they are (stair steps of about 90 x 110 m): the buffer is only as fine as the source raster.
Never replaces a file: stops if the output exists. The source is only read. Runs under QGIS's Python (GDAL and
numpy; re-starts itself there). No network access. Then build its tiles: `python tools/build_tiles.py telecom-buffer`.
"""
import argparse
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import qgis_python  # noqa: E402

qgis_python.ensure_osgeo()

import numpy as np  # noqa: E402
from osgeo import gdal, ogr, osr  # noqa: E402

gdal.UseExceptions()
ogr.UseExceptions()

TOOLS = Path(__file__).resolve().parent
SOURCE_NAME = "Rasters/Telecom_ACMA_line Distance From Nearest_VIC__4aa67b70.tif"
DEFAULT_OUT = r"C:\Users\ari.dettmann_bec\code\web-gis-data\derived\telecom-buffer-200m.gpkg"


def source_path():
    cfg = json.loads((TOOLS / "tiles.config.json").read_text(encoding="utf-8"))
    return Path(cfg["settings"]["roots"]["layers"]) / SOURCE_NAME


def build(src, out, below):
    if out.exists():
        raise SystemExit(f"{out} already exists; nothing was written. Choose another --out or move it away first.")
    out.parent.mkdir(parents=True, exist_ok=True)
    t0 = time.time()
    ds = gdal.Open(str(src))
    band = ds.GetRasterBand(1)
    nodata = band.GetNoDataValue()
    w, h = ds.RasterXSize, ds.RasterYSize
    mask = gdal.GetDriverByName("MEM").Create("", w, h, 1, gdal.GDT_Byte)
    mask.SetGeoTransform(ds.GetGeoTransform())
    mask.SetProjection(ds.GetProjection())
    mb = mask.GetRasterBand(1)
    kept = 0
    step = 512
    for y in range(0, h, step):
        rows = min(step, h - y)
        a = band.ReadAsArray(0, y, w, rows)
        m = (a >= 0) & (a < below)
        if nodata is not None:
            m &= a != nodata
        kept += int(m.sum())
        mb.WriteArray(m.astype(np.uint8), 0, y)
    mb.SetNoDataValue(0)
    srs = osr.SpatialReference()
    srs.ImportFromEPSG(4326)
    srs.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    tmp = out.with_suffix(".building.gpkg")
    if tmp.exists():
        tmp.unlink()
    drv = ogr.GetDriverByName("GPKG")
    od = drv.CreateDataSource(str(tmp))
    lyr = od.CreateLayer("features", srs, ogr.wkbPolygon, options=["GEOMETRY_NAME=geom", "FID=fid", "SPATIAL_INDEX=YES"])
    lyr.CreateField(ogr.FieldDefn("v", ogr.OFTInteger))
    gdal.Polygonize(mb, mb, lyr, 0, ["8CONNECTED=8"])
    n = lyr.GetFeatureCount()
    # One plain field: the cut-off, so the buffer says what it is.
    lyr.CreateField(ogr.FieldDefn("below_m", ogr.OFTInteger))
    lyr.StartTransaction()
    for f in lyr:
        f.SetField("below_m", int(below))
        lyr.SetFeature(f)
    lyr.CommitTransaction()
    # The same buffer cut into 128 x 128 cell blocks (about 13 km): layer `pieces`, for reading by box at run time
    # (a whole corridor can cross the state; a block keeps each answer small). Same cells, same area.
    pieces = od.CreateLayer("pieces", srs, ogr.wkbPolygon, options=["GEOMETRY_NAME=geom", "FID=fid", "SPATIAL_INDEX=YES"])
    pieces.CreateField(ogr.FieldDefn("v", ogr.OFTInteger))
    gt = ds.GetGeoTransform()
    block = 128
    for by in range(0, h, block):
        for bx in range(0, w, block):
            bw, bh = min(block, w - bx), min(block, h - by)
            a = mb.ReadAsArray(bx, by, bw, bh)
            if not a.any():
                continue
            sub = gdal.GetDriverByName("MEM").Create("", bw, bh, 1, gdal.GDT_Byte)
            sub.SetGeoTransform((gt[0] + bx * gt[1], gt[1], 0, gt[3] + by * gt[5], 0, gt[5]))
            sub.SetProjection(ds.GetProjection())
            sb = sub.GetRasterBand(1)
            sb.WriteArray(a)
            sb.SetNoDataValue(0)
            gdal.Polygonize(sb, sb, pieces, 0, ["8CONNECTED=8"])
    pieces.CreateField(ogr.FieldDefn("below_m", ogr.OFTInteger))
    pieces.StartTransaction()
    for f in pieces:
        f.SetField("below_m", int(below))
        pieces.SetFeature(f)
    pieces.CommitTransaction()
    n_pieces = pieces.GetFeatureCount()
    od = None
    tmp.replace(out)
    cell = ds.GetGeoTransform()[1]
    print(json.dumps({
        "source": str(src), "out": str(out), "belowM": below, "cellsKept": kept, "features": n, "pieces": n_pieces,
        "cellDeg": cell, "bytes": out.stat().st_size, "seconds": round(time.time() - t0, 1),
    }, indent=1))


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--out", default=DEFAULT_OUT)
    p.add_argument("--below", type=float, default=200.0, help="keep cells closer than this many metres (default 200)")
    p.add_argument("--source", default=None, help="the distance raster (default: the layers root's copy)")
    a = p.parse_args(argv)
    build(Path(a.source) if a.source else source_path(), Path(a.out), a.below)


if __name__ == "__main__":
    main()
