"""Global Wind Atlas 150 m mean wind speed on every state map (owner, 7 Dec 2026: switched back on for wind speed, a file
downloaded by hand; the app never fetches from the atlas). Checks tools/tiles.config.json and the committed catalogues.
Preliminary prospecting information only."""
import json
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
LAYER = "wind-speed-gwa-150m"


def config():
    return json.loads((REPO / "tools" / "tiles.config.json").read_text(encoding="utf-8"))


def states():
    return json.loads((REPO / "catalog" / "states.json").read_text(encoding="utf-8"))["states"]


class Config(unittest.TestCase):
    def setUp(self):
        self.cfg = config()
        self.gwa = next(r for r in self.cfg["rasters"] if r["id"] == LAYER)
        self.vic = next(r for r in self.cfg["rasters"] if r["id"] == "wind-speed-blended-150m")

    def test_a_local_file_only(self):
        self.assertEqual(self.gwa["source"], {"root": "downloads", "path": "gwa/2026-12-07/AUS_wind-speed_150m.tif"})
        self.assertNotIn("url", json.dumps(self.gwa["source"]))

    def test_same_colours_as_victorias_150m_map_and_values_in_metres_per_second(self):
        self.assertEqual(self.gwa["scale"], self.vic["scale"])
        self.assertEqual(self.gwa["catalog"]["legend"]["stops"], self.vic["catalog"]["legend"]["stops"])
        self.assertEqual(self.gwa["catalog"]["legend"]["ticks"], self.vic["catalog"]["legend"]["ticks"])
        self.assertEqual(self.gwa["values"]["units"], "m/s")
        self.assertEqual(self.gwa["catalog"]["values"], {"file": LAYER + ".values", "measure": self.gwa["values"]["measure"], "units": "m/s"})

    def test_off_by_default_in_wind_maps_with_its_credit(self):
        c = self.gwa["catalog"]
        self.assertEqual((c["group"], c["kind"], c["defaultVisible"]), ("wind-maps", "raster", False))
        self.assertIn("Global Wind Atlas", c["name"])
        self.assertIn("CC BY 4.0", c["attribution"])
        for words in ("250 m", "2008-2017", "CC BY 4.0", "DTU", "by hand", "never fetches", "Preliminary prospecting information only"):
            self.assertIn(words, c["notes"])

    def test_every_other_state_copies_it_and_australia_is_coarser(self):
        for s in states():
            if s["id"] == "vic":
                continue
            entries = [r for r in self.cfg["states"][s["id"]].get("rasters", []) if r.get("from") == LAYER]
            self.assertEqual(len(entries), 1, s["id"])
        aus = next(r for r in self.cfg["states"]["aus"]["rasters"] if r["from"] == LAYER)
        self.assertEqual(aus["values_step"], 4)
        self.assertIn("1 km", aus["catalog"]["name"])


class Catalogues(unittest.TestCase):
    def test_in_every_catalogue_with_a_readable_value(self):
        blended = None
        for s in states():
            cat = json.loads((REPO / "catalog" / s["catalog"]).read_text(encoding="utf-8"))
            entry = next((l for l in cat["layers"] if l["id"] == LAYER), None)
            self.assertIsNotNone(entry, s["id"])
            self.assertEqual((entry["group"], entry["kind"], entry["defaultVisible"]), ("wind-maps", "raster", False), s["id"])
            self.assertEqual(entry["source"]["file"], LAYER + ".pmtiles")
            self.assertEqual(entry["values"]["units"], "m/s", s["id"])
            self.assertTrue(any(g["id"] == "wind-maps" for g in cat["groups"]), s["id"])
            if s["id"] == "vic":
                blended = next(l for l in cat["layers"] if l["id"] == "wind-speed-blended-150m")
                self.assertEqual(entry["legend"]["stops"], blended["legend"]["stops"])


if __name__ == "__main__":
    unittest.main()
