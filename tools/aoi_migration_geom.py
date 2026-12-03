"""Geometry helpers for the old-AOI migration (GDAL/OGR `osgeo`, run under QGIS's Python).

All area work is in EPSG:7855 (GDA2020 / MGA zone 55). Files hold lon/lat GeoJSON
(GDA2020, x = longitude). Tested in tools/tests/test_aoi_migration_geom.py.
"""
import json
import sqlite3

from osgeo import ogr, osr

ogr.UseExceptions()

_LONLAT = osr.SpatialReference(); _LONLAT.ImportFromEPSG(7844)
_LONLAT.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
_MGA = osr.SpatialReference(); _MGA.ImportFromEPSG(7855)
_MGA.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
TO_MGA = osr.CoordinateTransformation(_LONLAT, _MGA)
TO_LONLAT = osr.CoordinateTransformation(_MGA, _LONLAT)

SLIVER_M2 = 1.0          # residual parts smaller than this are numerical slivers
SLIVER_HALF_WIDTH_M = 0.05  # ...or narrower than 10 cm everywhere


def from_geojson(geometry):
    g = ogr.CreateGeometryFromJson(json.dumps(geometry))
    if g is None:
        raise ValueError("unreadable geometry")
    g.FlattenTo2D()
    return g


def to_geojson(g, precision=10):
    return json.loads(g.ExportToJson(options=[f"COORDINATE_PRECISION={precision}"]))


def export_valid(g_lonlat, precision=10):
    """GeoJSON for a lon/lat geometry that is still valid after coordinate rounding.
    Thin computed shapes (residual strips) can self-touch once rounded; repair them in
    lon/lat until the written file parses as valid."""
    out = to_geojson(g_lonlat, precision)
    for _ in range(3):
        back = from_geojson(out)
        if back.IsValid():
            return out
        out = to_geojson(make_valid(back)[0], precision)
    raise ValueError("could not write a valid geometry")


def polygonal(g):
    """Only the polygon parts of g, as a MultiPolygon (possibly empty)."""
    out = ogr.Geometry(ogr.wkbMultiPolygon)
    if g is None or g.IsEmpty():
        return out
    t = ogr.GT_Flatten(g.GetGeometryType())
    if t == ogr.wkbPolygon:
        out.AddGeometry(g)
    elif t in (ogr.wkbMultiPolygon, ogr.wkbGeometryCollection):
        for i in range(g.GetGeometryCount()):
            part = polygonal(g.GetGeometryRef(i))
            for j in range(part.GetGeometryCount()):
                out.AddGeometry(part.GetGeometryRef(j))
    return out


def make_valid(g):
    """(valid polygonal geometry, was_invalid)."""
    if g.IsValid():
        return g.Clone(), False
    fixed = polygonal(g.MakeValid())
    if not fixed.IsValid():
        fixed = polygonal(fixed.Buffer(0))
    return fixed, True


def to_mga(g):
    m = g.Clone()
    m.AssignSpatialReference(_LONLAT)
    m.Transform(TO_MGA)
    return m


def to_lonlat(m):
    g = m.Clone()
    g.AssignSpatialReference(_MGA)
    g.Transform(TO_LONLAT)
    return g


def area_ha_lonlat(g):
    return to_mga(g).GetArea() / 10000.0


def union_all(geoms):
    geoms = [g for g in geoms if g is not None and not g.IsEmpty()]
    if not geoms:
        return ogr.Geometry(ogr.wkbMultiPolygon)
    coll = ogr.Geometry(ogr.wkbGeometryCollection)
    for g in geoms:
        coll.AddGeometry(g)
    return polygonal(coll.UnaryUnion())


def split_slivers(m):
    """Split a metric MultiPolygon into (real land, sliver area m2)."""
    keep = ogr.Geometry(ogr.wkbMultiPolygon)
    sliver = 0.0
    m = polygonal(m)
    for i in range(m.GetGeometryCount()):
        part = m.GetGeometryRef(i)
        a = part.GetArea()
        if a < SLIVER_M2 or part.Buffer(-SLIVER_HALF_WIDTH_M).IsEmpty():
            sliver += a
        else:
            keep.AddGeometry(part)
    return keep, sliver


def compare_shapes(saved_m, index_m):
    """(area difference fraction, overlap fraction) between two metric shapes."""
    a1, a2 = saved_m.GetArea(), index_m.GetArea()
    if a2 <= 0:
        return 1.0, 0.0
    inter = saved_m.Intersection(index_m).GetArea()
    return abs(a1 - a2) / a2, inter / max(a1, a2)


def shapes_match(saved_m, index_m, area_tol=0.005, overlap_min=0.99):
    d, o = compare_shapes(saved_m, index_m)
    return d <= area_tol and o >= overlap_min, d, o


class LandIndex:
    """Read-only access to web-gis-data/index/land.sqlite."""

    def __init__(self, path):
        self.db = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
        self.meta = dict(self.db.execute("SELECT key, value FROM meta"))
        self._cache = {}

    @property
    def version(self):
        return self.meta.get("properties_version", "unknown")

    def get_mga(self, pfi):
        pfi = str(pfi)
        if pfi not in self._cache:
            row = self.db.execute("SELECT wkb FROM properties WHERE pfi=?", (pfi,)).fetchone()
            self._cache[pfi] = None if row is None else to_mga(ogr.CreateGeometryFromWkb(bytes(row[0])))
        return self._cache[pfi]
