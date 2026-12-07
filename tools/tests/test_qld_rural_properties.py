"""Queensland rural properties layer: download paging, field clean-up and the config / catalogue entries."""
import json
import sys
import unittest
import urllib.parse
from pathlib import Path

TOOLS = Path(__file__).resolve().parents[1]
REPO = TOOLS.parent
sys.path.insert(0, str(TOOLS))

import build_qld_rural_property_tiles as tiles  # noqa: E402
import download_qld_rural_properties as dl  # noqa: E402


class DownloadTest(unittest.TestCase):
    def test_page_url_pages_by_object_id_on_the_qld_host_only(self):
        url = dl.page_url(4000)
        parts = urllib.parse.urlsplit(url)
        self.assertEqual(parts.scheme, "https")
        self.assertEqual(parts.netloc, "spatial-gis.information.qld.gov.au")
        q = dict(urllib.parse.parse_qsl(parts.query))
        self.assertEqual(q["where"], "objectid > 4000")
        self.assertEqual(q["orderByFields"], "objectid")
        self.assertEqual(q["outSR"], "7844")
        self.assertEqual(q["f"], "geojson")

    def test_user_agent(self):
        self.assertEqual(dl.UA, "web-gis-prospecting/1.0")


class FieldsTest(unittest.TestCase):
    def test_dates_and_blanks(self):
        self.assertEqual(tiles.iso_date(1464739200000), "2016-06-01")
        self.assertIsNone(tiles.iso_date(None))
        self.assertIsNone(tiles.clean("  "))
        self.assertEqual(tiles.clean(" Harkaway "), "Harkaway")
        self.assertEqual(tiles.clean(3), 3)


class EntriesTest(unittest.TestCase):
    def test_config_entry_is_display_only_and_named(self):
        entry = tiles.config_entry()
        self.assertEqual(entry["id"], "qld-rural-properties")
        self.assertFalse(entry["clip_polygon"])
        self.assertEqual(entry["catalog"]["name"], "Rural properties (named farms)")
        fields = {f["field"] for f in entry["catalog"]["identify"]}
        self.assertIn("name", fields)
        for f in fields:  # every popup field is written to the tiles
            self.assertRegex(entry["sql"], rf"\b{f}\b")

    def test_catalogue_entry_matches_config(self):
        cat = json.loads((REPO / "catalog" / "qld" / "layers.json").read_text(encoding="utf-8"))
        layer = next(l for l in cat["layers"] if l["id"] == "qld-rural-properties")
        entry = tiles.config_entry()
        self.assertEqual(layer["source"], {"type": "pmtiles", "file": "qld-rural-properties.pmtiles",
                                           "sourceLayer": "qld-rural-properties"})
        self.assertEqual(layer["identify"], entry["catalog"]["identify"])
        self.assertEqual(layer["style"], entry["catalog"]["style"])
        self.assertNotEqual(layer["style"]["outline"], next(l for l in cat["layers"] if l["id"] == "qld-cadastre")["style"]["outline"])


if __name__ == "__main__":
    unittest.main()
