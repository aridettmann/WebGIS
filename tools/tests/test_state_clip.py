"""Clipping a state's layers to the real state border (tools/state_clip.py, build_tiles.py "clip_polygon")."""
import importlib.util
import json
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

TOOLS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(TOOLS))

import build_tiles as bt  # noqa: E402

HAVE_GEO = all(importlib.util.find_spec(m) for m in ("geopandas", "pyogrio", "shapely", "pyproj"))


def write_states(path):
    """Two 'states' side by side: A = 150-151 E, B = 151-152 E (both 34-33 S), and the sea east of 152 E."""
    import geopandas as gpd
    from shapely.geometry import box
    gpd.GeoDataFrame({"code": ["1", "2"]}, geometry=[box(150, -34, 151, -33), box(151, -34, 152, -33)],
                     crs=4326).to_file(path, layer="ste", driver="GPKG")


class StateConfig(unittest.TestCase):
    def test_every_layer_gets_the_border_unless_it_opts_out(self):
        with tempfile.TemporaryDirectory() as d:
            out = Path(d)
            states = out / "states.json"
            states.write_text(json.dumps({"states": [{"id": "x", "clip": [149, -35, 153, -32], "tiles": "x"}]}), encoding="utf-8")
            cfg = {"settings": {"out_dir": str(out), "work_dir": str(out / "w"), "roots": {"dl": str(out)}},
                   "groups": [], "planned": [],
                   "layers": [{"id": "lines", "minzoom": 4, "maxzoom": 8, "catalog": {"name": "L", "kind": "line"}}],
                   "states": {"x": {"clip_polygon": {"root": "dl", "path": "b.gpkg", "layer": "ste", "field": "code", "value": "1"},
                                    "file_suffix": "-clip",
                                    "layers": [{"from": "lines"},
                                               {"id": "border", "clip_polygon": False, "source": {"root": "dl", "path": "b.gpkg"},
                                                "minzoom": 4, "maxzoom": 8, "catalog": {"name": "B", "kind": "line"}}]}}}
            x = bt.state_config(cfg, "x", states)
            lines, border = x["layers"]
            self.assertEqual(lines["clip_polygon"]["file"], str(out / "b.gpkg"))
            self.assertEqual(lines["clip_polygon"]["value"], "1")
            self.assertNotIn("clip_polygon", border)
            self.assertEqual((bt.file_stem(lines), bt.file_stem(border)), ("lines-clip", "border-clip"))
            self.assertNotIn("clip_polygon", cfg["layers"][0])  # Victoria's entry untouched
            self.assertNotEqual(bt.layer_hash(lines, None), bt.layer_hash({**lines, "clip_polygon": None}, None))


@unittest.skipUnless(HAVE_GEO, "needs geopandas, pyogrio, shapely and pyproj")
class Mask(unittest.TestCase):
    def setUp(self):
        self.d = Path(tempfile.mkdtemp())
        self.border = self.d / "b.gpkg"
        write_states(self.border)

    def tearDown(self):
        shutil.rmtree(self.d, ignore_errors=True)

    def test_sea_kept_neighbour_taken_out(self):
        import state_clip
        m = state_clip.mask_polygon(self.border, {"layer": "ste", "field": "code", "value": "1"}, [149.5, -34.5, 153, -32.5])
        self.assertTrue(m.contains(state_clip_point(150.5, -33.5)))   # in the state
        self.assertFalse(m.intersects(state_clip_point(151.5, -33.5)))  # in the neighbour
        self.assertTrue(m.contains(state_clip_point(152.5, -33.5)))   # sea beyond the neighbour is kept
        own = state_clip.mask_polygon(self.border, {"layer": "ste", "field": "code", "value": "1", "sea": False}, [149.5, -34.5, 153, -32.5])
        self.assertFalse(own.contains(state_clip_point(152.5, -33.5)))
        self.assertAlmostEqual(own.area, 1.0, places=6)

    def test_points_dropped_lines_and_polygons_cut(self):
        import geopandas as gpd
        import pyogrio
        import state_clip
        from shapely.geometry import LineString, Point, box
        try:
            import gdal_cli
        except ImportError:
            self.skipTest("needs the GDAL shim (tools/gdal_cli.py) of the NSW branch")
        spec = {"layer": "ste", "field": "code", "value": "1", "sea": False}
        mask = state_clip.mask_file(self.border, spec, [149.5, -34.5, 153, -32.5], self.d / "work")
        self.assertEqual(mask, state_clip.mask_file(self.border, spec, [149.5, -34.5, 153, -32.5], self.d / "work"))  # reused
        src = self.d / "src.gpkg"
        gpd.GeoDataFrame({"n": [1, 2]}, geometry=[Point(150.5, -33.5), Point(151.5, -33.5)], crs=4326).to_file(src, layer="pts")
        gpd.GeoDataFrame({"n": [1]}, geometry=[LineString([(150.2, -33.5), (151.8, -33.5)])], crs=4326).to_file(src, layer="lns")
        gpd.GeoDataFrame({"n": [1]}, geometry=[box(150.5, -33.8, 151.5, -33.2)], crs=4326).to_file(src, layer="pol")
        for layer, kept in (("pts", 1), ("lns", 1), ("pol", 1)):
            out = self.d / f"{layer}.gpkg"
            rc = gdal_cli.ogr2ogr(["-f", "GPKG", str(out), str(src), "-nln", "full", "-t_srs", "EPSG:3857",
                                   "-sql", f"SELECT n, geom FROM {layer}"])
            self.assertEqual(rc, 0)
            counts = state_clip.clip_gpkg(out, "full", mask)
            self.assertEqual(counts["dropped"], 1 if layer == "pts" else 0, layer)
            self.assertEqual(counts["cut"], 0 if layer == "pts" else 1, layer)
            df = pyogrio.read_dataframe(str(out), layer="full").to_crs(4326)
            self.assertEqual(list(df["n"]), [1], layer)
            self.assertEqual(len(df), kept, layer)
            self.assertLessEqual(df.total_bounds[2], 151.0 + 1e-6, layer)  # nothing east of the border

    def test_border_lines_are_the_shared_edge_only(self):
        import pyogrio
        import state_clip
        out = self.d / "borders.gpkg"
        self.assertEqual(state_clip.border_lines(self.border, "code", out), ["1 / 2"])
        df = pyogrio.read_dataframe(str(out))
        self.assertAlmostEqual(df.geometry.iloc[0].length, 1.0, places=6)  # the 151 E edge, no coastline
        self.assertEqual(tuple(round(v, 6) for v in df.total_bounds), (151.0, -34.0, 151.0, -33.0))
        with self.assertRaises(SystemExit):
            state_clip.border_lines(self.border, "code", out)  # never overwrites

    def test_outlines_are_each_states_own_ring_with_islands_but_no_specks(self):
        import geopandas as gpd
        import pyogrio
        import shapely
        import state_clip
        from shapely.geometry import box
        # State 1 with an island (about 0.1 x 0.1 degree, roughly 100 km2) and a speck (about 0.0001 km2) off its coast.
        one = shapely.union_all([box(150, -34, 151, -33), box(150.2, -34.5, 150.3, -34.4), box(150.5, -34.6, 150.5001, -34.5999)])
        src = self.d / "islands.gpkg"
        gpd.GeoDataFrame({"code": ["1", "2"]}, geometry=[one, box(151, -34, 152, -33)], crs=4326).to_file(src, layer="ste", driver="GPKG")
        out = self.d / "outlines.gpkg"
        rows = state_clip.outline_lines(src, "code", out, piece_vertices=3)
        self.assertEqual([(r["state"], r["parts_kept"], r["parts_dropped"]) for r in rows], [("1", 2, 1), ("2", 1, 0)])
        df = pyogrio.read_dataframe(str(out))
        one_lines = shapely.union_all(df[df.state == "1"].geometry.values)
        self.assertAlmostEqual(one_lines.length, 4.0 + 0.4, places=6)  # the whole square (coast and land border) + the island
        self.assertGreater(len(df[df.state == "1"]), 2)  # cut into short pieces
        self.assertEqual(tuple(round(v, 6) for v in df[df.state == "2"].total_bounds), (151.0, -34.0, 152.0, -33.0))
        with self.assertRaises(SystemExit):
            state_clip.outline_lines(src, "code", out)  # never overwrites


def state_clip_point(x, y):
    from shapely.geometry import Point
    return Point(x, y)


if __name__ == "__main__":
    unittest.main()
