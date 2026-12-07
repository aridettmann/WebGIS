"""Australia as a "state" (owner, 5 Dec 2026: "an Australia-wide section ... all of the data that is Australia-wide on
it"): the aus block of tools/tiles.config.json, catalog/states.json, and Victoria's own border cut (owner, 5 Dec 2026:
"In the Victorian section, the transmission lines go beyond the state border. I don't want that.")."""
import importlib.util
import json
import sys
import unittest
from pathlib import Path

TOOLS = Path(__file__).resolve().parents[1]
REPO = TOOLS.parent
sys.path.insert(0, str(TOOLS))

import build_tiles as bt  # noqa: E402


def config():
    cfg = bt.load_config(TOOLS / "tiles.config.json", None)
    roots = {}
    for block in cfg["states"].values():
        roots.update(block.get("roots", {}))
    cfg["settings"]["roots"] = {**roots, **cfg["settings"]["roots"]}  # as a local settings file does
    return cfg


class AustraliaBlock(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.cfg = config()
        cls.aus = bt.state_config(cls.cfg, "aus")
        cls.layers = {l["id"]: l for l in cls.aus["layers"]}

    def test_listed_last_with_the_whole_country_and_no_aois(self):
        states = json.loads((REPO / "catalog" / "states.json").read_text(encoding="utf-8"))["states"]
        self.assertEqual([s["id"] for s in states], ["vic", "qld", "nsw", "sa", "wa", "aus"])
        aus = states[-1]
        self.assertEqual((aus["name"], aus["short"], aus["tiles"]), ("Australia", "AUS", "aus"))
        self.assertEqual((aus["aois"], aus["addressSearch"], aus["sections"]), (False, False, []))
        w, s, e, n = aus["clip"]
        self.assertTrue(w <= 113.0 and e >= 153.7 and s <= -43.7 and n >= -10.6)
        self.assertEqual(self.aus["catalog_path"], str(REPO / "catalog" / "aus" / "layers.json"))
        self.assertTrue(self.aus["settings"]["out_dir"].replace("\\", "/").endswith("/aus"))

    def test_national_layers_only_and_never_cut_at_a_border(self):
        for lid, l in self.layers.items():
            with self.subTest(layer=lid):
                self.assertFalse(l.get("clip_polygon"))
                self.assertIn(l["source"]["root"], {"downloads", "au_downloads", "derived", "layers"})
                path = l["source"]["path"]
                self.assertTrue(path.startswith(("national/", "australian-heritage", "native-title", "renewmap_")), path)
        self.assertNotIn("aois", [g["id"] for g in self.aus["groups"]])

    def test_every_state_border_with_the_same_look(self):
        border = self.layers["state-border"]
        vic = next(l for l in self.cfg["layers"] if l["id"] == "state-border")
        self.assertNotIn("WHERE", border["sql"])
        self.assertEqual(border["source"], vic["source"])
        self.assertEqual(border["catalog"]["style"], vic["catalog"]["style"])
        self.assertEqual((border["minzoom"], border["maxzoom"]), (vic["minzoom"], vic["maxzoom"]))

    def test_the_datasets_asked_for(self):
        for lid in ("transmission-lines", "terminal-stations", "power-stations", "rez-2024-isp", "wetlands-international",
                    "weather-radars", "world-heritage", "national-heritage", "commonwealth-heritage",
                    "native-title-determinations", "native-title-applications"):
            self.assertIn(lid, self.layers)
        self.assertFalse(any("gnaf" in json.dumps(l["source"]).lower() or "g-naf" in json.dumps(l["source"]).lower()
                             for l in self.layers.values()))


class VictoriaCutAtItsBorder(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.cfg = bt.resolve_clip_polygons(config())
        cls.by_id = {l["id"]: l for l in cls.cfg["layers"]}

    def test_infrastructure_that_carries_on_is_cut_at_victoria(self):
        for lid in ("transmission-lines", "data-centres", "wind-turbines", "substation-outlines", "energy-projects",
                    "transmission-projects", "terminal-stations", "wind-farm-cables"):
            with self.subTest(layer=lid):
                spec = self.by_id[lid]["clip_polygon"]
                self.assertEqual((spec["field"], spec["value"], spec["sea"]), ("state_code_2021", "2", True))
                self.assertTrue(spec["file"].replace("\\", "/").endswith("abs-state-boundaries-2021-2026-12-03/0-ste.gpkg"))

    def test_constraints_reaching_across_the_border_are_left_whole(self):
        for lid in ("airports", "airport-buffers-5km", "building-points", "birds-bats-concern", "state-border"):
            with self.subTest(layer=lid):
                self.assertFalse(self.by_id[lid].get("clip_polygon"))

    def test_other_states_still_use_their_own_border(self):
        nsw = {l["id"]: l for l in bt.state_config(config(), "nsw")["layers"]}
        self.assertEqual(nsw["transmission-lines"]["clip_polygon"]["value"], "1")

    def test_an_unknown_name_is_refused(self):
        cfg = {"settings": {"roots": {}}, "clip_polygons": {}, "layers": [{"id": "x", "clip_polygon": "nowhere", "clip_bbox": [0, 0, 1, 1]}]}
        with self.assertRaises(SystemExit):
            bt.resolve_clip_polygons(cfg)


class TurbinesOnAWholeStateView(unittest.TestCase):
    """Owner, 7 Dec 2026: zoomed out to all of Queensland and could not see the turbines. A light z3-5 band under the
    z6-14 detail, in new files (the old z6-14 files stay), in every state map."""

    FILES = {"vic": "wind-turbines-far", "aus": "wind-turbines-far", "sa": "wind-turbines-far", "wa": "wind-turbines-far",
             "nsw": "wind-turbines-far-clip", "qld": "wind-turbines-far-border"}

    def test_config_keeps_the_low_zooms_in_every_state(self):
        cfg = config()
        for state, stem in self.FILES.items():
            with self.subTest(state=state):
                layers = bt.resolve_clip_polygons(cfg)["layers"] if state == "vic" else bt.state_config(cfg, state)["layers"]
                t = next(l for l in layers if l["id"] == "wind-turbines")
                self.assertEqual((t["minzoom"], t["maxzoom"]), (3, 14))
                self.assertEqual([(b["minzoom"], b["maxzoom"]) for b in t["bands"]], [(3, 5)])
                self.assertIn("project_status", t["bands"][0]["fields"])  # the status colours still apply
                self.assertEqual(bt.file_stem(t), stem)

    def test_catalogues_point_at_the_new_files_from_zoom_3(self):
        for state, stem in self.FILES.items():
            with self.subTest(state=state):
                path = REPO / "catalog" / ("layers.json" if state == "vic" else f"{state}/layers.json")
                t = next(l for l in json.loads(path.read_text(encoding="utf-8"))["layers"] if l["id"] == "wind-turbines")
                self.assertEqual((t["source"]["file"], t["minzoom"]), (stem + ".pmtiles", 3))


class SouthAndWesternAustralia(unittest.TestCase):
    """South Australia and Western Australia (owner, 5 Dec 2026: "Can you make a South Australian and Western
    Australian state as well, even if there's not really any layers on Western Australia?"): the national layers cut
    at each state's own border, its own outline on top."""

    @classmethod
    def setUpClass(cls):
        cls.cfg = config()
        cls.states = {s["id"]: s for s in json.loads((REPO / "catalog" / "states.json").read_text(encoding="utf-8"))["states"]}

    def test_cut_at_their_own_border_with_their_own_outline(self):
        for sid, name, code in (("sa", "South Australia", "4"), ("wa", "Western Australia", "5")):
            with self.subTest(state=sid):
                st = self.states[sid]
                self.assertEqual((st["aois"], st["addressSearch"], st["sections"], st["tiles"]), (False, False, [], sid))
                layers = {l["id"]: l for l in bt.state_config(self.cfg, sid)["layers"]}
                self.assertIn(f"WHERE state = '{name}'", layers["state-border"]["sql"])
                self.assertFalse(layers["state-border"].get("clip_polygon"))
                for lid, l in layers.items():
                    if lid != "state-border":
                        self.assertEqual(l["clip_polygon"]["value"], code, lid)

    def test_sa_has_rezs_wa_has_not_and_both_have_renewmap_wind(self):
        sa = {l["id"] for l in bt.state_config(self.cfg, "sa")["layers"]}
        wa = {l["id"] for l in bt.state_config(self.cfg, "wa")["layers"]}
        self.assertIn("rez-2024-isp", sa)
        self.assertNotIn("rez-2024-isp", wa)  # WA is not in the NEM
        for lid in ("wind-turbines", "wind-farms-renewmap"):  # RenewMap's Australia-wide file of 7 Dec 2026
            self.assertIn(lid, sa)
            self.assertIn(lid, wa)
        for both in ("transmission-lines", "terminal-stations", "power-stations", "wetlands-international", "weather-radars",
                     "world-heritage", "national-heritage", "commonwealth-heritage", "native-title-determinations",
                     "native-title-applications"):
            self.assertIn(both, sa)
            self.assertIn(both, wa)

    def test_middle_mga_zones(self):
        self.assertEqual(self.states["sa"]["defaultCrs"], "EPSG:7853")
        self.assertEqual(self.states["wa"]["defaultCrs"], "EPSG:7850")


@unittest.skipUnless(importlib.util.find_spec("osgeo") is not None, "needs QGIS's Python")
class AustraliaGlossary(unittest.TestCase):
    def test_coverage_is_the_whole_country(self):
        import build_glossary as bg
        vic = {"version": 1, "layers": [{"id": "transmission-lines", "coverage": "Australia"}]}
        cat = {"groups": [], "layers": [{"id": "transmission-lines", "name": "Lines", "built": True}]}
        g = bg.state_glossary(vic, cat, "Australia")
        self.assertEqual(g["layers"][0]["coverage"], "Australia")


if __name__ == "__main__":
    unittest.main()
