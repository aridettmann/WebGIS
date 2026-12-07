"""Tile build config: a layer entry's "file" names its tile file (rebuild to a new name, old file kept as a backup)."""
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import build_tiles as bt  # noqa: E402


class FileName(unittest.TestCase):
    def test_stem_defaults_to_the_layer_id(self):
        self.assertEqual(bt.file_stem({"id": "native-vegetation"}), "native-vegetation")
        self.assertEqual(bt.file_stem({"id": "native-vegetation", "file": "native-vegetation-all"}), "native-vegetation-all")

    def test_catalogue_points_at_the_named_file(self):
        with tempfile.TemporaryDirectory() as d:
            out = Path(d)
            (out / "veg-all.pmtiles").write_bytes(b"x")  # not a real PMTiles file: stats fail, so built = False
            (out / "veg.pmtiles").write_bytes(b"x")
            cfg = {"settings": {"out_dir": str(out)}, "groups": [],
                   "layers": [{"id": "veg", "file": "veg-all", "minzoom": 10, "maxzoom": 13, "catalog": {"name": "Veg", "kind": "fill"}}]}
            path = out / "layers.json"
            bt.write_catalog(cfg, path)
            entry = json.loads(path.read_text(encoding="utf-8"))["layers"][0]
            self.assertEqual(entry["source"], {"type": "pmtiles", "file": "veg-all.pmtiles", "sourceLayer": "veg"})
            self.assertEqual((entry["minzoom"], entry["maxzoom"]), (10, 13))


class OtherStates(unittest.TestCase):
    """--state qld: copies of the Victorian entries, clipped to the state's box, into their own folders."""

    def cfg(self, out):
        return {"settings": {"out_dir": str(out), "work_dir": str(out / "work")},
                "groups": [{"id": "aois", "name": "AOI's", "parent": None, "order": 1},
                           {"id": "infrastructure", "name": "Infrastructure", "parent": None, "order": 4}],
                "layers": [{"id": "transmission-lines", "clip_bbox": [139.5, -39.6, 150.6, -33.4], "minzoom": 4, "maxzoom": 13,
                            "catalog": {"name": "Electricity transmission lines", "group": "infrastructure", "kind": "line",
                                        "notes": "Victoria", "style": {"color": "#8b9298", "width": 2}}}],
                "planned": [{"id": "satellite-imagery", "name": "Satellite imagery", "kind": "raster"}, {"id": "military-areas", "name": "Military", "kind": "raster"}],
                "states": {"qld": {"drop_groups": ["aois"], "planned": ["satellite-imagery"],
                                   "layers": [{"from": "transmission-lines", "catalog": {"notes": "Queensland"}}]}}}

    def test_state_config_copies_and_clips_without_touching_victoria(self):
        with tempfile.TemporaryDirectory() as d:
            out = Path(d)
            states = out / "states.json"
            states.write_text(json.dumps({"states": [{"id": "qld", "name": "Queensland", "clip": [137.9, -29.4, 153.8, -9.0], "tiles": "qld", "catalog": "qld/layers.json"}]}), encoding="utf-8")
            cfg = self.cfg(out)
            before = json.dumps(cfg, sort_keys=True)
            q = bt.state_config(cfg, "qld", states)
            self.assertEqual(json.dumps(cfg, sort_keys=True), before)  # Victoria's config unchanged
            self.assertEqual(q["settings"]["out_dir"], str(out / "qld"))
            self.assertEqual(q["settings"]["work_dir"], str(out / "work" / "qld"))
            self.assertTrue(q["catalog_path"].endswith(str(Path("catalog") / "qld" / "layers.json")))
            layer = q["layers"][0]
            self.assertEqual(layer["clip_bbox"], [137.9, -29.4, 153.8, -9.0])
            self.assertEqual(layer["catalog"]["notes"], "Queensland")
            self.assertEqual(layer["catalog"]["style"], {"color": "#8b9298", "width": 2})  # Victoria's colours
            self.assertEqual([g["id"] for g in q["groups"]], ["infrastructure"])
            self.assertEqual([p["id"] for p in q["planned"]], ["satellite-imagery"])
            self.assertNotEqual(bt.layer_hash(layer, None), bt.layer_hash(cfg["layers"][0], None))

    def test_state_catalogue_is_written_to_its_own_file(self):
        with tempfile.TemporaryDirectory() as d:
            out = Path(d)
            states = out / "states.json"
            states.write_text(json.dumps({"states": [{"id": "qld", "clip": [137.9, -29.4, 153.8, -9.0], "tiles": "qld"}]}), encoding="utf-8")
            q = bt.state_config(self.cfg(out), "qld", states)
            path = out / "qld-layers.json"
            bt.write_catalog(q, path)
            cat = json.loads(path.read_text(encoding="utf-8"))
            self.assertEqual(cat["tilesDir"], str(out / "qld"))
            self.assertEqual(sorted(l["id"] for l in cat["layers"]), ["satellite-imagery", "transmission-lines"])

    def test_unknown_state_or_layer_stops(self):
        with tempfile.TemporaryDirectory() as d:
            out = Path(d)
            with self.assertRaises(SystemExit):
                bt.state_config(self.cfg(out), "nsw", out / "none.json")
            cfg = self.cfg(out)
            cfg["states"]["qld"]["layers"] = [{"from": "nope"}]
            cfg["states"]["qld"]["clip_bbox"] = [1, 2, 3, 4]
            with self.assertRaises(SystemExit):
                bt.state_config(cfg, "qld", out / "none.json")


class StateOnlyLayers(unittest.TestCase):
    """A state's own sources ("id", no "from"), its extra groups and roots, and this computer's settings file."""

    def cfg(self, out):
        return {"settings": {"out_dir": str(out), "work_dir": str(out / "work"), "roots": {"local": "C:/vic"}},
                "groups": [{"id": "planning", "name": "Planning", "parent": None, "order": 6}],
                "layers": [{"id": "parcels", "minzoom": 11, "maxzoom": 14, "catalog": {"name": "Land parcels", "kind": "fill"}}],
                "states": {"qld": {"clip_bbox": [137.9, -29.4, 153.8, -9.0],
                                   "roots": {"qld_downloads": "E:/WebGIS-data/downloads"},
                                   "extra_groups": [{"id": "planning-qld-extra", "name": "Extra", "parent": "planning", "order": 9}],
                                   "layers": [{"id": "qld-cadastre", "source": {"root": "qld_downloads", "path": "qld/x.gpkg", "layer": "x"},
                                               "minzoom": 12, "maxzoom": 14,
                                               "catalog": {"name": "Cadastre", "group": "planning", "kind": "fill"}}]}}}

    def test_state_only_entry_is_taken_whole_and_clipped(self):
        with tempfile.TemporaryDirectory() as d:
            out = Path(d)
            q = bt.state_config(self.cfg(out), "qld", out / "none.json")
            self.assertEqual([l["id"] for l in q["layers"]], ["qld-cadastre"])
            self.assertEqual(q["layers"][0]["clip_bbox"], [137.9, -29.4, 153.8, -9.0])
            self.assertEqual([g["id"] for g in q["groups"]], ["planning", "planning-qld-extra"])
            self.assertEqual(q["settings"]["roots"], {"qld_downloads": "E:/WebGIS-data/downloads", "local": "C:/vic"})
            self.assertEqual(bt.source_path(q, q["layers"][0]["source"]), Path("E:/WebGIS-data/downloads/qld/x.gpkg"))

    def test_this_computers_roots_win_over_the_states_defaults(self):
        with tempfile.TemporaryDirectory() as d:
            out = Path(d)
            local = out / "local.json"
            local.write_text(json.dumps({"settings": {"engine": "pyogrio", "roots": {"qld_downloads": "D:/elsewhere"}}}), encoding="utf-8")
            cfg = bt.with_local_settings(self.cfg(out), local)
            self.assertEqual(cfg["settings"]["engine"], "pyogrio")
            self.assertEqual(cfg["settings"]["roots"], {"local": "C:/vic", "qld_downloads": "D:/elsewhere"})
            q = bt.state_config(cfg, "qld", out / "none.json")
            self.assertEqual(q["settings"]["roots"]["qld_downloads"], "D:/elsewhere")
            self.assertIs(bt.with_local_settings(cfg, out / "missing.json"), cfg)

    def test_file_suffix_rebuild_keeps_the_old_file_in_the_catalogue_until_the_new_one_exists(self):
        with tempfile.TemporaryDirectory() as d:
            out = Path(d)
            cfg = self.cfg(out)
            cfg["states"]["qld"]["file_suffix"] = "-border"
            q = bt.state_config(cfg, "qld", out / "none.json")
            layer = q["layers"][0]
            self.assertEqual((layer["file"], layer["file_before"]), ("qld-cadastre-border", "qld-cadastre"))
            plain = bt.state_config(self.cfg(out), "qld", out / "none.json")["layers"][0]
            self.assertEqual(bt.layer_hash({**layer, "file_before": "x"}, None), bt.layer_hash(layer, None))
            (out / "qld").mkdir()
            (out / "qld" / "qld-cadastre.pmtiles").write_bytes(b"old")
            bt.write_catalog(q, out / "a.json")
            self.assertEqual(json.loads((out / "a.json").read_text(encoding="utf-8"))["layers"][0]["source"]["file"], "qld-cadastre.pmtiles")
            (out / "qld" / "qld-cadastre-border.pmtiles").write_bytes(b"new")
            bt.write_catalog(q, out / "b.json")
            self.assertEqual(json.loads((out / "b.json").read_text(encoding="utf-8"))["layers"][0]["source"]["file"], "qld-cadastre-border.pmtiles")
            self.assertNotIn("file_before", plain)

    def test_bad_state_only_entries_stop(self):
        with tempfile.TemporaryDirectory() as d:
            out = Path(d)
            cfg = self.cfg(out)
            cfg["states"]["qld"]["layers"].append({"id": "no-source"})
            with self.assertRaises(SystemExit):
                bt.state_config(cfg, "qld", out / "none.json")
            cfg = self.cfg(out)
            cfg["states"]["qld"]["layers"].append(dict(cfg["states"]["qld"]["layers"][0]))
            with self.assertRaises(SystemExit):
                bt.state_config(cfg, "qld", out / "none.json")



class StateRasters(unittest.TestCase):
    """A state's raster maps (tools/build_wind_rasters.py --state): copies of a Victorian raster entry with the state's
    box, and catalogue entries added without rewriting the rest of the catalogue (Global Wind Atlas, 7 Dec 2026)."""

    def cfg(self, out):
        return {"settings": {"out_dir": str(out), "work_dir": str(out / "work")}, "groups": [], "layers": [],
                "rasters": [{"id": "gwa", "scale": "speed", "clip_bbox": [140.9, -39.3, 150.1, -33.9],
                             "values": {"units": "m/s"},
                             "catalog": {"name": "GWA", "group": "wind-maps", "order": 6, "kind": "raster", "defaultVisible": False,
                                         "values": {"file": "gwa.values", "measure": "Mean", "units": "m/s"}}}],
                "states": {"aus": {"rasters": [{"from": "gwa", "values_step": 4, "catalog": {"name": "GWA overview"}}]},
                           "nsw": {"rasters": [{"from": "gwa"}]}, "sa": {"rasters": [{"from": "nothing"}]}}}

    def states(self, out):
        f = out / "states.json"
        f.write_text(json.dumps({"states": [{"id": "aus", "clip": [112.0, -44.5, 159.5, -9.0], "tiles": "aus"},
                                            {"id": "nsw", "clip": [140.9, -37.6, 153.7, -28.0], "tiles": "nsw"},
                                            {"id": "sa", "clip": [128.9, -38.2, 141.1, -25.9]}]}), encoding="utf-8")
        return f

    def test_copied_with_the_states_box_and_its_changes(self):
        with tempfile.TemporaryDirectory() as d:
            out = Path(d)
            cfg = self.cfg(out)
            before = json.dumps(cfg, sort_keys=True)
            aus = bt.state_config(cfg, "aus", self.states(out))["rasters"]
            nsw = bt.state_config(cfg, "nsw", self.states(out))["rasters"]
            self.assertEqual(json.dumps(cfg, sort_keys=True), before)
            self.assertEqual(aus[0]["clip_bbox"], [112.0, -44.5, 159.5, -9.0])
            self.assertEqual((aus[0]["values_step"], aus[0]["catalog"]["name"], aus[0]["catalog"]["group"]), (4, "GWA overview", "wind-maps"))
            self.assertEqual(nsw[0]["clip_bbox"], [140.9, -37.6, 153.7, -28.0])
            self.assertNotIn("values_step", nsw[0])
            self.assertEqual(nsw[0]["catalog"], cfg["rasters"][0]["catalog"])
            with self.assertRaises(SystemExit):
                bt.state_config(cfg, "sa", self.states(out))

    def test_merge_adds_only_the_raster_entry(self):
        with tempfile.TemporaryDirectory() as d:
            out = Path(d)
            q = bt.state_config(self.cfg(out), "nsw", self.states(out))
            tiles = Path(q["settings"]["out_dir"])
            tiles.mkdir(parents=True)
            (tiles / "gwa.pmtiles").write_bytes(b"x")
            (tiles / "gwa.values").write_bytes(b"x")
            (tiles / "gwa.build.json").write_text(json.dumps({"stats": {"minzoom": 5, "maxzoom": 10, "bounds": [140.9, -37.6, 153.7, -28.0]}}), encoding="utf-8")
            path = out / "layers.json"
            other = {"id": "roads", "name": "Roads", "group": "infrastructure", "order": 2, "built": True, "source": {"file": "roads.pmtiles"}}
            path.write_text(json.dumps({"version": 2, "tilesDir": "E:/elsewhere", "groups": [{"id": "wind-maps"}], "layers": [other]}, indent=2) + "\n", encoding="utf-8")
            bt.merge_raster_entries(q, ["gwa"], path)
            text = path.read_text(encoding="utf-8")
            cat = json.loads(text)
            self.assertTrue(text.endswith("\n"))
            self.assertEqual(cat["tilesDir"], "E:/elsewhere")
            self.assertEqual(cat["layers"][0], other)  # untouched
            gwa = cat["layers"][1]
            self.assertEqual((gwa["id"], gwa["built"], gwa["maxzoom"], gwa["defaultVisible"]), ("gwa", True, 10, False))
            self.assertEqual(gwa["values"]["file"], "gwa.values")
            bt.merge_raster_entries(q, ["gwa"], path)  # again: replaced, not added twice
            self.assertEqual([l["id"] for l in json.loads(path.read_text(encoding="utf-8"))["layers"]], ["roads", "gwa"])
            with self.assertRaises(SystemExit):
                bt.merge_raster_entries(q, ["unknown"], path)

try:
    import pyogrio  # noqa: F401
    HAVE_PYOGRIO = "PMTiles" in pyogrio.list_drivers()
except Exception:  # pragma: no cover - only where the package is missing
    HAVE_PYOGRIO = False


@unittest.skipUnless(HAVE_PYOGRIO, "pyogrio with the PMTiles writer is not installed")
class PyogrioEngine(unittest.TestCase):
    """engine "pyogrio": a real (tiny) build from a GeoPackage, clipped to the box, into a PMTiles file and the catalogue."""

    def test_build_writes_tiles_stamp_and_catalogue(self):
        import geopandas as gpd
        from shapely.geometry import Point, box
        with tempfile.TemporaryDirectory() as d:
            out = Path(d)
            src = out / "src.gpkg"
            gpd.GeoDataFrame({"name": ["Pūmicestone in", "out"], "secret": ["x", "y"], "kv": [275, 132]},
                             geometry=[box(146, -20, 146.1, -19.9), Point(170, -40).buffer(0.1)],
                             crs="EPSG:4326").to_file(src, layer="things", driver="GPKG")
            layer = {"id": "qld-things", "source": {"root": "data", "path": "src.gpkg", "layer": "things"},
                     "sql": "SELECT name, kv, geom FROM {table}", "clip_bbox": [137.9, -29.4, 153.8, -9.0],
                     "minzoom": 6, "maxzoom": 10, "catalog": {"name": "Things", "kind": "fill"}}
            cfg = {"settings": {"engine": "pyogrio", "out_dir": str(out / "tiles"), "work_dir": str(out / "work"),
                                "roots": {"data": str(out)}}, "groups": [], "layers": [layer]}
            rec = bt.build_layer(cfg, layer)
            self.assertEqual(rec["status"], "ok", rec.get("error"))
            self.assertEqual(rec["features"], 1)  # the one outside the box is left out
            f = out / "tiles" / "qld-things.pmtiles"
            stats = bt.pmtiles_stats(f)
            self.assertEqual((stats["minzoom"], stats["maxzoom"]), (6, 10))
            self.assertTrue(stats["tiles"] > 0)
            stamp = json.loads(f.with_suffix(".build.json").read_text(encoding="utf-8"))
            self.assertEqual(stamp["engine"], "pyogrio")
            self.assertIsNone(bt.build_layer(cfg, layer))  # up to date: skipped
            bt.write_catalog(cfg, out / "layers.json")
            entry = json.loads((out / "layers.json").read_text(encoding="utf-8"))["layers"][0]
            self.assertTrue(entry["built"])
            self.assertEqual(entry["source"]["sourceLayer"], "qld-things")
            import pyogrio as po
            self.assertEqual(po.read_dataframe(f)["name"].tolist()[0], "Pūmicestone in")  # strings stay UTF-8 on Windows

    def test_state_border_cut_drops_points_and_cuts_shapes(self):
        import geopandas as gpd
        import pyogrio as po
        from shapely.geometry import LineString, Point, box
        with tempfile.TemporaryDirectory() as d:
            out = Path(d)
            gpd.GeoDataFrame({"code": ["1", "2"]}, geometry=[box(150, -34, 151, -33), box(151, -34, 152, -33)],
                             crs=4326).to_file(out / "ste.gpkg", layer="ste")
            src = out / "src.gpkg"
            gpd.GeoDataFrame({"n": [1, 2]}, geometry=[Point(150.5, -33.5), Point(151.5, -33.5)], crs=4326).to_file(src, layer="pts")
            gpd.GeoDataFrame({"n": [1]}, geometry=[LineString([(150.2, -33.5), (151.8, -33.5)])], crs=4326).to_file(src, layer="lns")
            gpd.GeoDataFrame({"n": [1, 2]}, geometry=[box(150.5, -33.8, 151.5, -33.2), box(150.1, -33.9, 150.2, -33.8)],
                             crs=4326).to_file(src, layer="pol")
            spec = {"root": "data", "path": "ste.gpkg", "layer": "ste", "field": "code", "value": "1"}
            for name, kind, kept in (("pts", "POINT", 1), ("lns", "MULTILINESTRING", 1), ("pol", "MULTIPOLYGON", 2)):
                layer = {"id": f"t-{name}", "source": {"root": "data", "path": "src.gpkg", "layer": name},
                         "geometry_type": kind, "clip_bbox": [149.5, -34.5, 153, -32.5],
                         "clip_polygon": {**spec, "file": str(out / "ste.gpkg")}, "minzoom": 6, "maxzoom": 9}
                cfg = {"settings": {"engine": "pyogrio", "out_dir": str(out / "tiles"), "work_dir": str(out / "work"),
                                    "roots": {"data": str(out)}}, "layers": [layer]}
                rec = bt.build_layer(cfg, layer)
                self.assertEqual((rec["status"], rec["features"]), ("ok", kept), name)
                df = po.read_dataframe(out / "tiles" / f"t-{name}.pmtiles").to_crs(4326)
                self.assertLessEqual(df.total_bounds[2], 151.0 + 0.01, name)  # nothing east of the border

    def test_layers_with_bands_are_refused(self):
        with tempfile.TemporaryDirectory() as d:
            out = Path(d)
            (out / "src.gpkg").write_bytes(b"")
            layer = {"id": "banded", "source": {"root": "data", "path": "src.gpkg"}, "minzoom": 6, "maxzoom": 10,
                     "bands": [{"name": "z6", "minzoom": 6, "maxzoom": 7}]}
            cfg = {"settings": {"engine": "pyogrio", "out_dir": str(out / "tiles"), "work_dir": str(out / "work"),
                                "roots": {"data": str(out)}}, "layers": [layer]}
            rec = bt.build_layer(cfg, layer)
            self.assertEqual(rec["status"], "failed")
            self.assertIn("bands", rec["error"])


if __name__ == "__main__":
    unittest.main()
