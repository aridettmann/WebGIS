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


if __name__ == "__main__":
    unittest.main()
