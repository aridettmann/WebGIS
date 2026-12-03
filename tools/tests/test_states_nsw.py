"""New South Wales in the states framework: state-only layer entries, this computer's settings file, the NSW block of
tools/tiles.config.json, the state's own glossary records, and the GDAL command shim (tools/gdal_cli.py)."""
import importlib.util
import json
import re
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

TOOLS = Path(__file__).resolve().parents[1]
REPO = TOOLS.parent
sys.path.insert(0, str(TOOLS))

import build_tiles as bt  # noqa: E402
import gdal_cli  # noqa: E402


def base_cfg(out):
    return {"settings": {"out_dir": str(out), "work_dir": str(out / "work"), "roots": {"downloads": "C:/laptop/dl"}},
            "groups": [{"id": "aois", "name": "AOI's", "parent": None, "order": 1},
                       {"id": "planning", "name": "Planning", "parent": None, "order": 6}],
            "layers": [{"id": "easements", "minzoom": 12, "maxzoom": 14, "clip_bbox": [139.5, -39.6, 150.6, -33.4],
                        "catalog": {"name": "Mapped easements", "group": "planning", "kind": "line", "style": {"color": "#f3a6b2"}}}],
            "planned": [{"id": "satellite-imagery", "name": "Satellite imagery", "kind": "raster"}],
            "states": {"nsw": {"drop_groups": ["aois"],
                               "planned": ["satellite-imagery", {"id": "properties", "name": "Property boundaries", "kind": "fill"}],
                               "layers": [{"id": "lalc", "source": {"root": "downloads", "path": "nsw/x.gpkg", "layer": "x"},
                                           "minzoom": 4, "maxzoom": 12, "catalog": {"name": "LALC", "group": "planning", "kind": "fill"}},
                                          {"from": "easements", "source": {"root": "downloads", "path": "nsw/e.gpkg", "layer": "e"},
                                           "catalog": {"name": "Easements (cadastre)", "kind": "fill"}}]}}}


class StateOnlyLayers(unittest.TestCase):
    def test_state_only_entries_and_overridden_sources(self):
        with tempfile.TemporaryDirectory() as d:
            out = Path(d)
            states = out / "states.json"
            states.write_text(json.dumps({"states": [{"id": "nsw", "clip": [140.9, -37.6, 153.7, -28.0], "tiles": "nsw",
                                                      "catalog": "nsw/layers.json"}]}), encoding="utf-8")
            cfg = base_cfg(out)
            before = json.dumps(cfg, sort_keys=True)
            n = bt.state_config(cfg, "nsw", states)
            self.assertEqual(json.dumps(cfg, sort_keys=True), before)  # Victoria untouched
            lalc, eas = n["layers"]
            self.assertEqual(lalc["id"], "lalc")
            self.assertEqual(lalc["clip_bbox"], [140.9, -37.6, 153.7, -28.0])
            self.assertEqual(eas["source"]["path"], "nsw/e.gpkg")  # NSW source over Victoria's entry
            self.assertEqual(eas["catalog"]["style"], {"color": "#f3a6b2"})  # Victoria's colour kept
            self.assertEqual(eas["catalog"]["kind"], "fill")
            self.assertEqual(eas["clip_bbox"], [140.9, -37.6, 153.7, -28.0])
            self.assertEqual([p["id"] for p in n["planned"]], ["satellite-imagery", "properties"])
            path = out / "layers.json"
            bt.write_catalog(n, path)
            cat = json.loads(path.read_text(encoding="utf-8"))
            self.assertEqual(sorted(l["id"] for l in cat["layers"]), ["easements", "lalc", "properties", "satellite-imagery"])
            self.assertFalse(any(l["built"] for l in cat["layers"]))


class LocalSettings(unittest.TestCase):
    def test_this_computers_paths_are_laid_over_the_settings(self):
        with tempfile.TemporaryDirectory() as d:
            out = Path(d)
            cfg_path = out / "tiles.config.json"
            cfg_path.write_text(json.dumps(base_cfg(out)), encoding="utf-8")
            self.assertEqual(bt.load_config(cfg_path, out / "none.json")["settings"]["roots"]["downloads"], "C:/laptop/dl")
            local = out / "local.json"
            local.write_text(json.dumps({"gdal_bin": "E:/bin", "roots": {"derived": "E:/derived"}}), encoding="utf-8")
            s = bt.load_config(cfg_path, local)["settings"]
            self.assertEqual(s["gdal_bin"], "E:/bin")
            self.assertEqual(s["roots"], {"downloads": "C:/laptop/dl", "derived": "E:/derived"})
            self.assertEqual(s["out_dir"], str(out))


class NswBlock(unittest.TestCase):
    """The real NSW block: every layer has a source under the two portable roots, a Victorian group, and identify
    fields the SQL actually returns."""

    @classmethod
    def setUpClass(cls):
        cls.cfg = bt.load_config(TOOLS / "tiles.config.json", None)
        cls.nsw = bt.state_config(cls.cfg, "nsw")

    def test_layers_groups_and_sources(self):
        groups = {g["id"] for g in self.nsw["groups"]}
        self.assertNotIn("aois", groups)
        ids = [l["id"] for l in self.nsw["layers"]]
        self.assertEqual(len(ids), len(set(ids)))
        self.assertGreaterEqual(len(ids), 20)
        for l in self.nsw["layers"]:
            with self.subTest(layer=l["id"]):
                self.assertIn(l["source"]["root"], ("downloads", "derived"))
                self.assertIn(l["catalog"]["group"], groups)
                self.assertEqual(l["clip_bbox"], [140.9, -37.6, 153.7, -28.0])
                self.assertTrue(self.nsw["settings"]["out_dir"].endswith("nsw"))
                cols = set(re.findall(r"AS (\w+)", l["sql"])) | {c.strip().strip('"') for c in l["sql"].split("FROM")[0].replace("SELECT", "").split(",")}
                for f in l["catalog"].get("identify", []):
                    self.assertIn(f["field"], cols)

    def test_no_wind_atlas_and_no_personal_fields(self):
        text = json.dumps(self.cfg["states"]["nsw"]).lower()
        self.assertNotIn("globalwindatlas", text.replace(" ", ""))
        self.assertNotIn("gwa", re.findall(r"[a-z]+", text))
        for word in ("grantee", "applicant", "representative", "owner", "holder", "contact"):
            self.assertNotIn(word + " as", text)

    def test_victoria_unchanged(self):
        vic = bt.load_config(TOOLS / "tiles.config.json", None)
        self.assertNotIn("state", vic)
        self.assertTrue(all("nsw" not in l["id"] for l in vic["layers"]))


HAVE_GDAL = importlib.util.find_spec("osgeo") is not None


@unittest.skipUnless(HAVE_GDAL, "needs QGIS's Python (run: python tools/qgis_python.py -m unittest discover -s tools/tests)")
class OwnGlossaryRecords(unittest.TestCase):
    def test_state_records_replace_victorian_ones(self):
        import build_glossary as bg
        vic = {"version": 1, "layers": [{"id": "terminal-stations", "publisher": "VicGrid", "coverage": "Victoria"},
                                        {"id": "data-centres", "publisher": "RenewMap", "coverage": "Australia"}]}
        cat = {"groups": [{"id": "infra", "name": "Infrastructure", "parent": None}],
               "layers": [{"id": "terminal-stations", "name": "Substations", "group": "infra", "built": True},
                          {"id": "lalc-boundaries", "name": "LALC", "group": "infra", "built": True},
                          {"id": "data-centres", "name": "Data centres", "group": "infra"}]}
        own = [{"id": "terminal-stations", "publisher": "Geoscience Australia", "coverage": "Australia (clipped)"},
               {"id": "lalc-boundaries", "publisher": "NSW Spatial Services", "coverage": "New South Wales (clipped)"}]
        g = bg.state_glossary(vic, cat, "New South Wales", {"lalc-boundaries": "2026-12-03"}, own)
        by = {r["id"]: r for r in g["layers"]}
        self.assertEqual(by["terminal-stations"]["publisher"], "Geoscience Australia")
        self.assertEqual(by["lalc-boundaries"]["publisher"], "NSW Spatial Services")
        self.assertEqual(by["lalc-boundaries"]["builtDate"], "2026-12-03")
        self.assertEqual(by["data-centres"]["publisher"], "RenewMap")
        self.assertEqual(g["state"], "New South Wales")
        self.assertEqual(by["lalc-boundaries"]["group"], "Infrastructure")


class GdalShim(unittest.TestCase):
    def test_positional_names_are_found_among_the_options(self):
        dst, src, rest = gdal_cli.split_ogr2ogr(
            ["-f", "GPKG", "out.gpkg", "in.gpkg", "-nln", "full", "-spat", "140.9", "-37.6", "153.7", "-28.0",
             "-sql", "SELECT a FROM t", "-append", "-nlt", "PROMOTE_TO_MULTI", "layer1"])
        self.assertEqual((dst, src), ("out.gpkg", "in.gpkg"))
        self.assertEqual(rest[:2], ["-f", "GPKG"])
        self.assertIn("-37.6", rest)
        self.assertEqual(rest[-1], "layer1")

    @unittest.skipUnless(importlib.util.find_spec("pyogrio") and importlib.util.find_spec("geopandas"), "needs pyogrio")
    def test_round_trip_to_pmtiles(self):
        import geopandas as gpd
        from shapely.geometry import box
        d = Path(tempfile.mkdtemp())
        try:
            src = d / "in.gpkg"
            gpd.GeoDataFrame({"name": ["a", "b"]}, geometry=[box(150, -34, 150.1, -33.9), box(150.2, -34, 150.3, -33.9)],
                             crs=4326).to_file(src, layer="t", driver="GPKG")
            work = d / "work.gpkg"
            self.assertEqual(gdal_cli.ogr2ogr(["-f", "GPKG", str(work), str(src), "-nln", "full", "-t_srs", "EPSG:3857",
                                               "-sql", "SELECT name, geom FROM t", "-nlt", "PROMOTE_TO_MULTI"]), 0)
            self.assertEqual(gdal_cli.ogr2ogr(["-f", "GPKG", str(work), str(src), "-nln", "full", "-t_srs", "EPSG:3857",
                                               "-append", "-sql", "SELECT name, geom FROM t", "-nlt", "PROMOTE_TO_MULTI"]), 0)
            import pyogrio
            self.assertEqual(pyogrio.read_info(str(work), layer="full")["features"], 4)
            out = d / "x.pmtiles"
            self.assertEqual(gdal_cli.ogr2ogr(["-f", "PMTiles", str(out), str(work), "-dsco", "MINZOOM=4", "-dsco", "MAXZOOM=8"]), 0)
            stats = bt.pmtiles_stats(out)
            self.assertEqual((stats["minzoom"], stats["maxzoom"]), (4, 8))
        finally:
            shutil.rmtree(d, ignore_errors=True)


if __name__ == "__main__":
    unittest.main()
