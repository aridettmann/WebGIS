"""Geometry tests for the AOI migration (residual piece, boundary repair, property matching).

Need GDAL's `osgeo`, so run them under QGIS's Python:

    python tools/qgis_python.py -m unittest discover -s tools/tests

Under plain `python` they are skipped.
"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

try:
    import aoi_migration_geom as geom
    from migrate_aois import Converter
    HAVE_OSGEO = True
except ImportError:
    HAVE_OSGEO = False

X0, Y0, D = 145.0, -37.5, 0.01   # ~0.88 km x 1.1 km squares in central Victoria


def sq(x, y, dx=D, dy=D):
    return {"type": "Polygon", "coordinates": [[[x, y], [x + dx, y], [x + dx, y + dy], [x, y + dy], [x, y]]]}


def layout(boundary, props, inputs=None, gap=None):
    lay = {"id": "L", "name": "L", "settings": {"property_gap_m": 60},
           "layers": {"boundary": {"features": [{"geometry": boundary}]},
                      "properties": {"features": [{"geometry": g, "properties": {"prop_pfi": pfi}} for pfi, g in props]}}}
    if inputs:
        lay["aoi_inputs"] = {"mode": "composite", "entries": inputs}
    if gap:
        lay["aoi_gap_join"] = {"version": 1, "added_geometry": gap}
    return lay


class FakeIndex:
    version = "test-index"

    def __init__(self, shapes):
        self.shapes = shapes

    def get_mga(self, pfi):
        g = self.shapes.get(pfi)
        return None if g is None else geom.to_mga(geom.from_geojson(g))


@unittest.skipUnless(HAVE_OSGEO, "needs GDAL osgeo (run under tools/qgis_python.py)")
class GeometryTests(unittest.TestCase):
    def test_residual_piece_holds_unexplained_land(self):
        # Boundary = 3 squares wide; properties cover the first two -> one square of residual.
        boundary = sq(X0, Y0, 3 * D, D)
        p1, p2 = sq(X0, Y0), sq(X0 + D, Y0)
        conv = Converter(FakeIndex({"1": p1, "2": p2}))
        pieces, derived, info = conv.convert(layout(boundary, [("1", p1), ("2", p2)]), "var-x")
        self.assertEqual([p["kind"] for p in pieces], ["property", "property", "shape"])
        res = pieces[-1]
        self.assertEqual(res["origin"], "legacy-residual")
        third = geom.area_ha_lonlat(geom.from_geojson(sq(X0 + 2 * D, Y0)))
        self.assertAlmostEqual(info["residualHa"], third, delta=0.05)  # long edges bend slightly in MGA
        self.assertAlmostEqual(geom.area_ha_lonlat(geom.from_geojson(res["geometry"])), third, delta=0.05)
        self.assertEqual(derived["propertyCount"], 2)
        self.assertTrue(derived["hasOtherLand"])
        self.assertEqual(derived["by"], "migrated-legacy")
        self.assertIs(derived["boundary"], boundary)          # valid boundary kept unchanged

    def test_no_residual_when_fully_explained_and_bridges_not_residual(self):
        boundary = sq(X0, Y0, 3 * D, D)
        p1, p3 = sq(X0, Y0), sq(X0 + 2 * D, Y0)
        bridge = sq(X0 + D, Y0)
        conv = Converter(FakeIndex({"1": p1, "3": p3}))
        pieces, derived, info = conv.convert(layout(boundary, [("1", p1), ("3", p3)], gap=bridge), "var-x")
        self.assertEqual([p["kind"] for p in pieces], ["property", "property"])
        self.assertGreater(info["bridgeHa"], 50)
        self.assertEqual(info["residualHa"], 0)
        self.assertFalse(derived["hasOtherLand"])

    def test_invalid_boundary_is_repaired(self):
        bow = {"type": "Polygon", "coordinates": [[[X0, Y0], [X0 + D, Y0 + D], [X0 + D, Y0], [X0, Y0 + D], [X0, Y0]]]}
        conv = Converter(FakeIndex({}))
        pieces, derived, info = conv.convert(layout(bow, []), "var-x")
        self.assertIsNotNone(info["repair"])
        out = geom.from_geojson(derived["boundary"])
        self.assertTrue(out.IsValid())
        self.assertEqual(derived["boundary"]["type"], "MultiPolygon")
        self.assertGreater(derived["areaHa"], 0)
        self.assertEqual(pieces[-1]["origin"], "legacy-residual")

    def test_shape_mismatch_or_missing_pfi_keeps_saved_shape(self):
        boundary = sq(X0, Y0, 2 * D, D)
        saved_small = sq(X0, Y0, D / 2, D)           # half of the index shape (e.g. parcels removed)
        p2 = sq(X0 + D, Y0)
        conv = Converter(FakeIndex({"1": sq(X0, Y0)}))
        pieces, derived, info = conv.convert(layout(boundary, [("1", saved_small), ("2", p2)]), "var-x")
        self.assertEqual(pieces[0]["kind"], "shape")
        self.assertEqual(pieces[0]["origin"], "legacy-property")
        self.assertEqual(pieces[0]["pfi"], "1")
        self.assertIs(pieces[0]["geometry"], saved_small)    # source shape not modified
        self.assertEqual(pieces[1]["origin"], "legacy-property")   # PFI 2 not in index
        self.assertEqual(info["missing"], ["2"])
        self.assertEqual(derived["propertyCount"], 2)
        self.assertEqual(pieces[-1]["origin"], "legacy-residual")  # the other half of square 1

    def test_drawn_input_and_listed_property_input(self):
        boundary = sq(X0, Y0, 2 * D, D)
        p1, drawn = sq(X0, Y0), sq(X0 + D, Y0)
        inputs = [{"kind": "drawing", "geometry": drawn, "added_at": "2026-11-10T03:03:13+00:00"},
                  {"kind": "source", "geometry": p1, "source": 475,
                   "source_feature": {"properties": {"prop_pfi": "1"}}}]
        conv = Converter(FakeIndex({"1": p1}))
        pieces, derived, info = conv.convert(layout(boundary, [("1", p1)], inputs=inputs), "var-x")
        self.assertEqual([(p["kind"], p.get("origin")) for p in pieces], [("property", None), ("shape", "drawn")])
        self.assertEqual(info["stats"]["input-already-listed"], 1)
        self.assertEqual(derived["propertyCount"], 1)


if __name__ == "__main__":
    unittest.main()
