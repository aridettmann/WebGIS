"""Layer glossary helpers: dates read from data, ratings and paths without user names."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

try:
    import osgeo  # noqa: F401
    HAVE_GDAL = True
except ImportError:
    HAVE_GDAL = False


@unittest.skipUnless(HAVE_GDAL, "needs QGIS's Python (run: python tools/qgis_python.py -m unittest discover -s tools/tests)")
class GlossaryHelpers(unittest.TestCase):
    def setUp(self):
        import build_glossary as g
        self.g = g

    def test_dates(self):
        day = self.g.day
        self.assertEqual(day("2026-10-21T08:31:44+00:00"), "2026-10-21")
        self.assertEqual(day("2005"), "2005")
        self.assertEqual(day("2017/12/08 00:00:00"), "2017-12-08")
        self.assertIsNone(day("3020-01-01"))
        self.assertIsNone(day("not a date"))

    def test_ratings(self):
        import datetime as dt
        today = dt.date.today()
        self.assertEqual(self.g.rating(today.isoformat()), "Current")
        self.assertEqual(self.g.rating(str(today.year - 3)), "Ageing")
        self.assertEqual(self.g.rating("2005"), "Old")
        self.assertEqual(self.g.rating(None), "Unknown")

    def test_paths_start_at_home(self):
        p = Path.home() / "Documents" / "x.gpkg"
        self.assertTrue(self.g.tilde(p).startswith("~"))
        self.assertNotIn(Path.home().name, self.g.tilde(p))

    def test_licence_and_publisher_words(self):
        self.assertEqual(self.g.licence_of("Vicmap © State of Victoria, CC BY 4.0"), "CC BY 4.0 (as stated in the map credits)")
        self.assertEqual(self.g.licence_of("RenewMap (licensed)"), "Licensed dataset; terms not recorded")
        self.assertEqual(self.g.licence_of(None), "not recorded")
        self.assertEqual(self.g.publisher_of("Vicmap © State of Victoria (DTP), CC BY 4.0"), "Vicmap © State of Victoria (DTP)")


@unittest.skipUnless(HAVE_GDAL, "needs QGIS's Python (run: python tools/qgis_python.py -m unittest discover -s tools/tests)")
class StateGlossary(unittest.TestCase):
    def test_another_state_takes_the_victorian_record_without_victorian_rules(self):
        import build_glossary as g
        vic = {"version": 1, "note": "n", "layers": [
            {"id": "transmission-lines", "name": "Electricity transmission lines", "coverage": "Australia (clipped to Victoria and nearby)",
             "landRules": ["Transmission lines"], "sections": ["Grid"], "builtDate": "2026-11-19", "display": "built",
             "rely": "National dataset; positions are approximate at property scale. Used for the transmission rule and Grid."},
            {"id": "brolga-screening", "name": "Brolga", "coverage": "Victoria"}]}
        cat = {"groups": [{"id": "infrastructure", "name": "Infrastructure", "parent": None},
                          {"id": "infrastructure-transmission-lines", "name": "Transmission lines", "parent": "infrastructure"}],
               "layers": [{"id": "transmission-lines", "name": "Electricity transmission lines", "group": "infrastructure-transmission-lines", "built": True},
                          {"id": "only-in-qld", "name": "New", "group": "infrastructure"}]}
        out = g.state_glossary(vic, cat, "Queensland", {"transmission-lines": "2026-12-03"})
        self.assertEqual(out["state"], "Queensland")
        self.assertEqual(len(out["layers"]), 1)
        rec = out["layers"][0]
        self.assertEqual(rec["coverage"], "Australia (clipped to Queensland and nearby)")
        self.assertEqual((rec["landRules"], rec["sections"], rec["builtDate"]), ([], [], "2026-12-03"))
        self.assertEqual(rec["group"], "Infrastructure / Transmission lines")
        self.assertNotIn("transmission rule", rec["rely"])
        self.assertEqual(vic["layers"][0]["sections"], ["Grid"])  # the Victorian glossary is not changed

    def test_a_states_own_download_gives_its_record_from_source_json(self):
        import json
        import tempfile
        import build_glossary as g
        with tempfile.TemporaryDirectory() as d:
            folder = Path(d) / "qld" / "protected-areas-2026-12-03"
            folder.mkdir(parents=True)
            meta = {"state": "qld", "publisher": "State of Queensland", "licence": "CC BY 4.0 (State of Queensland)",
                    "date": "2026-12-03", "status": "done", "url": ["https://example.invalid/MapServer/10"],
                    "files": [{"file": "10-pa.gpkg", "layer_url": "https://example.invalid/MapServer/10", "layer_name": "Protected areas",
                               "features": 1010, "bytes": 11788288, "sha256": "ab" * 32, "removed_fields": [],
                               "service_copyright": "(c) State of Queensland"}]}
            (folder / "source.json").write_text(json.dumps(meta), encoding="utf-8")
            cfg = {"state": "qld", "settings": {"roots": {"qld_downloads": d}}}
            entry = {"id": "qld-protected-areas", "source": {"root": "qld_downloads", "path": "qld/protected-areas-2026-12-03/10-pa.gpkg"},
                     "catalog": {"attribution": "Protected areas, (c) State of Queensland, CC BY 4.0", "notes": "Parks and forests."}}
            layer = {"id": "qld-protected-areas", "name": "Protected areas", "group": "env", "kind": "fill", "built": True}
            rec = g.download_record(layer, entry, cfg, "Queensland", lambda gid: "Constraints / Environmental", {"qld-protected-areas": "2026-12-03"})
            self.assertEqual(rec["publisher"], "State of Queensland")
            self.assertEqual(rec["licence"], "CC BY 4.0 (State of Queensland)")
            self.assertEqual(rec["sourceUrls"], ["https://example.invalid/MapServer/10"])
            self.assertIn("https://example.invalid/MapServer/10", rec["obtained"])
            self.assertEqual((rec["count"], rec["dataDate"], rec["builtDate"], rec["rating"]), (1010, "2026-12-03", "2026-12-03", "Current"))
            self.assertEqual(rec["coverage"], "Queensland (clipped)")
            self.assertEqual(rec["sha256"], ["ab" * 32])
            self.assertEqual(rec["notRecorded"], [])
            self.assertTrue(rec["sourceFile"].endswith("10-pa.gpkg"))
            meta["status"] = "pending"
            (folder / "source.json").write_text(json.dumps(meta), encoding="utf-8")
            self.assertIsNone(g.download_record(layer, entry, cfg, "Queensland", lambda gid: "", {}))


if __name__ == "__main__":
    unittest.main()
