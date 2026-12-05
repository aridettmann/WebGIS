"""The private "Automated Siting Study" state (owner, 5 Dec 2026: "show me all the finds but in a section that only I
can see"): its data never goes into the repo or the coworker package.

    python -m unittest discover -s tools/tests
"""
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parents[1]
REPO = HERE.parent
sys.path.insert(0, str(HERE))
import build_siting_study as study  # noqa: E402


class StaysOutOfTheRepo(unittest.TestCase):
    def test_refuses_a_folder_inside_the_repo(self):
        for bad in (REPO, REPO / "catalog", REPO / "docs" / "dev" / "x"):
            with self.assertRaises(SystemExit):
                study.check_outside_repo(bad)
        with tempfile.TemporaryDirectory() as d:
            self.assertEqual(study.check_outside_repo(d), Path(d).resolve())

    def test_register_refuses_the_repo_too(self):
        with self.assertRaises(SystemExit):
            study.register(REPO / "catalog", {"id": "auto"})

    def test_the_default_folder_is_outside_the_repo(self):
        self.assertNotIn(REPO, study.DEFAULT_ROOT.resolve().parents)

    def test_no_private_state_in_the_repo_catalogue(self):
        ids = [s["id"] for s in json.loads((REPO / "catalog" / "states.json").read_text(encoding="utf-8"))["states"]]
        self.assertNotIn(study.STATE_ID, ids)
        self.assertFalse((REPO / "catalog" / "private-states.json").exists())

    def test_git_ignores_or_does_not_track_private_files(self):
        try:
            tracked = subprocess.run(["git", "ls-files"], cwd=REPO, capture_output=True, text=True, check=True).stdout
        except (OSError, subprocess.CalledProcessError):
            self.skipTest("git not available")
        for word in ("private-states.json", "siting-study.gpkg", "ds-portfolio.pmtiles", "sf6-sites.pmtiles"):
            self.assertNotIn(word, tracked)


class DropsOwnerFields(unittest.TestCase):
    def test_private_fields_are_dropped(self):
        import geopandas as gpd
        from shapely.geometry import Point
        df = gpd.GeoDataFrame({"rank": [1], "pfis": ["1;2"], "owner_groups": ["x"], "landowners_est": [3], "PFI": [9],
                               "name_hint": ["A"]}, geometry=[Point(0, 0)], crs="EPSG:4326")
        self.assertEqual(sorted(c for c in study._clean(df).columns if c != "geometry"), ["name_hint", "rank"])

    def test_site_rows_carry_only_the_popup_fields(self):
        import geopandas as gpd
        from shapely.geometry import Point
        df = gpd.GeoDataFrame({"rank": [2], "id": ["SF6 02"], "name_hint": ["B"], "mw_layout": [101.26], "pfis": ["7"],
                               "turbines": [16], "ws150_ms": [7.234], "grid_to": ["X"], "grid_km": [3.3],
                               "coe_adj_per_mwh": [88.1]}, geometry=[Point(0, 0)], crs="EPSG:4326")
        out = study.site_rows(df, screen_mw="mw_layout", full_mw=None, screen_t="turbines", full_t=None, wind="ws150_ms",
                              grid_to="grid_to", grid_kv=None, grid_km="grid_km", coe="coe_adj_per_mwh")
        self.assertNotIn("pfis", out.columns)
        self.assertEqual(out.iloc[0]["mw_screen"], 101.3)
        self.assertEqual(out.iloc[0]["site_id"], "SF6 02")
        popup = {f["field"] for f in study.SITE_FIELDS}
        self.assertTrue(set(out.columns) - {"geometry"} <= popup)
        self.assertFalse({f["field"] for f in study.SITE_FIELDS + study.TURBINE_FIELDS} & study.PRIVATE_FIELDS)


class Layers(unittest.TestCase):
    def test_the_16_farm_set_alone_is_on_by_default(self):
        on = [l["id"] for l in study.layers() if l["catalog"].get("defaultVisible")]
        self.assertEqual(on, ["ds-portfolio", "ds-portfolio-turbines"])

    def test_every_find_is_a_layer(self):
        ids = {l["id"] for l in study.layers()}
        self.assertTrue({"ds-portfolio", "ds-tradeoff", "ds-ranked", "ds-frequency", "sf6-sites", "sf6-turbines",
                         "sf5-sites", "sf5-turbines"} <= ids)

    def test_context_layers_are_reused_from_the_victorian_tiles(self):
        with tempfile.TemporaryDirectory() as d:
            cat = Path(d) / "layers.json"
            cat.write_text(json.dumps({"groups": [], "layers": [{"id": "ds-portfolio", "group": "design-search"}]}))
            out = study.add_context(cat)
            reused = [l for l in out["layers"] if l.get("source", {}).get("base") == "vic"]
            self.assertEqual(sorted(l["id"] for l in reused), sorted(study.CONTEXT))
            study.add_context(cat)  # twice: no duplicates
            self.assertEqual(len(json.loads(cat.read_text())["layers"]), 1 + len(study.CONTEXT))


class LoadAois(unittest.TestCase):
    def test_only_a_server_on_this_computer(self):
        import load_siting_study_aois as load
        for bad in ("http://192.168.1.5:8800", "https://example.com"):
            with self.assertRaises(SystemExit):
                load.Api(bad)
        load.Api("http://127.0.0.1:8813")

    def test_design_names_number_the_16_first_then_the_trade_off_set(self):
        import load_siting_study_aois as load
        if not (load.DESIGN / "Non-overlapping set.csv").exists():
            self.skipTest("design search release not on this computer")
        sites = load.design_sites()
        groups = [g for g, *_ in sites]
        self.assertEqual(groups.count("portfolio"), 16)
        self.assertEqual(groups[:16], ["portfolio"] * 16)
        import pandas as pd
        union = set(pd.read_csv(load.DESIGN / "Non-overlapping set.csv")["id"]) | set(pd.read_csv(load.DESIGN / "Trade-off set.csv")["id"])
        self.assertEqual(len(sites), len(union))
        self.assertEqual([n for _, n, *_ in sites], list(range(1, len(sites) + 1)))
        self.assertTrue(sites[0][2].startswith("DS 01 "))
        self.assertEqual(len({i for *_, i in sites}), len(sites))
        for *_, sid in sites:
            self.assertTrue(load.design_file(sid).exists(), sid)

    def test_the_study_store_must_be_outside_the_repo(self):
        import load_siting_study_aois as load
        self.assertNotIn(REPO, load.DEFAULT_STORE.resolve().parents)


class CoworkerPackage(unittest.TestCase):
    def test_the_package_carries_no_private_state(self):
        import make_coworker_package as pkg
        if not (REPO / "app" / "web" / "dist" / "index.html").exists():
            self.skipTest("web app not built")
        items, _ = pkg.app_items(index_present=set())
        names = [i.rel for i in items]
        self.assertFalse([n for n in names if "private-states" in n or "siting-study" in n.lower()])
        self.assertFalse([n for n in names if n.startswith("catalog/") and "auto" in Path(n).parts])
        config = json.loads(next(i for i in items if i.rel == "webgis.config.json").content)
        self.assertNotIn("private-states", json.dumps(config))


if __name__ == "__main__":
    unittest.main()
