"""Queensland land index: what counts as a property (tools/qld_land.py) and a build from a tiny DCDB fixture
(tools/build_qld_land_index.py; the build needs GDAL's osgeo: python tools/qgis_python.py -m unittest ...)."""
import gzip
import importlib.util
import json
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path

TOOLS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(TOOLS))

import qld_land  # noqa: E402

HAVE_OSGEO = importlib.util.find_spec("osgeo") is not None


def lot(lotplan, x, y, d=0.01, parcel="Lot Type Parcel", cover="Base", tenure="Freehold", lot_area=None):
    ring = [[x, y], [x + d, y], [x + d, y + d], [x, y + d], [x, y]]
    return {"type": "Feature", "geometry": {"type": "Polygon", "coordinates": [ring]},
            "properties": {"lot": "1", "plan": "X", "lotplan": lotplan, "tenure": tenure, "parcel_typ": parcel,
                           "cover_typ": cover, "shire_name": "Test Regional", "locality": "Testville",
                           "lot_area": lot_area}}


class ClassifyTest(unittest.TestCase):
    def test_base_lots_are_properties_flagged_by_tenure(self):
        self.assertEqual(qld_land.classify(lot("1RP1", 0, 0)["properties"]), (True, ""))
        self.assertEqual(qld_land.classify(lot("2PH3", 0, 0, tenure="Lands Lease")["properties"]), (True, "lease"))
        self.assertEqual(qld_land.classify(lot("3R1", 0, 0, tenure="Reserve")["properties"]), (True, "reserve"))
        self.assertEqual(qld_land.classify(lot("4SL1", 0, 0, tenure="State Land")["properties"]), (True, "state-land"))
        self.assertEqual(qld_land.classify(lot("5NP1", 0, 0, tenure="National Park")["properties"]), (True, "protected"))
        self.assertEqual(qld_land.classify(lot("6X1", 0, 0, tenure="Something New")["properties"]), (True, "other"))

    def test_roads_easements_water_strata_and_unlinked_are_left_out(self):
        self.assertEqual(qld_land.classify(lot("", 0, 0, parcel="Road Type Parcel", tenure=None)["properties"]), (False, "road"))
        self.assertEqual(qld_land.classify(lot("AE1", 0, 0, parcel="Easement", cover="Easement", tenure="Easement")["properties"]), (False, "easement"))
        self.assertEqual(qld_land.classify(lot("", 0, 0, parcel="Watercourse", tenure=None)["properties"]), (False, "watercourse"))
        self.assertEqual(qld_land.classify(lot("", 0, 0, parcel="Unlinked parcel or inter", tenure=None)["properties"]), (False, "unlinked-parcel"))
        self.assertEqual(qld_land.classify(lot("7SP1", 0, 0, cover="Strata")["properties"]), (False, "strata-or-volumetric"))
        self.assertEqual(qld_land.classify(lot("8SP1", 0, 0, cover="Volumetric")["properties"]), (False, "strata-or-volumetric"))
        self.assertEqual(qld_land.classify(lot("", 0, 0)["properties"]), (False, "no-lot-plan"))

    def test_mga_zone_and_size_band(self):
        self.assertEqual(qld_land.mga_epsg(141.0), 7854)
        self.assertEqual(qld_land.mga_epsg(144.0), 7855)  # a boundary goes east, like the app
        self.assertEqual(qld_land.mga_epsg(151.8), 7856)
        self.assertEqual(qld_land.mga_epsg(160.0), 7856)  # limited to 54-56
        self.assertEqual(qld_land.area_band(0.5), -3)
        self.assertEqual(qld_land.area_band(12), 0)
        self.assertEqual(qld_land.area_band(1500), 10)
        self.assertEqual(qld_land.area_band(10 ** 6), 19)


@unittest.skipUnless(HAVE_OSGEO, "needs GDAL osgeo (run: python tools/qgis_python.py -m unittest tools.tests.test_qld_land_index)")
class BuildTest(unittest.TestCase):
    def test_build_from_a_tiny_fixture(self):
        import build_qld_land_index as b
        with tempfile.TemporaryDirectory() as tmp:
            raw = Path(tmp) / "raw"
            raw.mkdir()
            (Path(tmp) / "download.json").write_text(json.dumps({"downloaded": "2026-12-03", "pages_jsonl_sha256": "abc"}))
            # Near Kingaroy (151.8 E, zone 56): two parts of one lot, a lease, a road, an easement and a strata lot.
            page1 = [lot("1RP100", 151.80, -26.50, lot_area=1_000_000), lot("2PH200", 151.90, -26.50, d=0.05, tenure="Lands Lease"),
                     lot("", 151.81, -26.50, parcel="Road Type Parcel", tenure=None),
                     lot("AE5", 151.80, -26.50, parcel="Easement", cover="Easement", tenure="Easement")]
            page2 = [lot("1RP100", 151.82, -26.50), lot("9SP9", 151.80, -26.50, d=0.001, cover="Strata"),
                     lot("3R300", 143.0, -20.0, tenure="Reserve")]  # zone 54/55 boundary side: 143 E is zone 54
            for i, feats in enumerate((page1, page2), 1):
                with gzip.open(raw / f"page-{i:05d}.geojson.gz", "wt", encoding="utf-8") as fh:
                    json.dump({"type": "FeatureCollection", "features": feats}, fh)
            out = Path(tmp) / "land-qld.sqlite"
            meta = b.build(b.parse_args(["--raw", str(raw), "--out", str(out)]))
            self.assertEqual(meta["properties_version"], "qld-dcdb-2026-12-03")
            self.assertEqual(meta["properties_count"], "3")
            self.assertEqual(json.loads(meta["source_rows_left_out"]), {"easement": 1, "road": 1, "strata-or-volumetric": 1})
            self.assertEqual(meta["multi_part_lots"], "1")
            db = sqlite3.connect(out)
            rows = {r[0]: r for r in db.execute("SELECT pfi, area_ha, propnum, lga, flag, parts, epsg, minx, maxx FROM properties")}
            db.close()
            self.assertEqual(sorted(rows), ["1RP100", "2PH200", "3R300"])
            two = rows["1RP100"]
            self.assertEqual(two[5], 2)  # two parts, one property
            self.assertEqual(two[6], 7856)
            self.assertAlmostEqual(two[7], 151.80)
            self.assertAlmostEqual(two[8], 151.83)
            # Two 0.01 degree squares at 26.5 S: about 2 x 110 ha (0.996 km x 1.107 km each).
            self.assertGreater(two[1], 215)
            self.assertLess(two[1], 226)
            self.assertEqual(two[2], "1RP100")
            self.assertEqual(two[3], "Test Regional")
            self.assertEqual(rows["2PH200"][4], "lease")
            self.assertEqual(rows["3R300"][4], "reserve")
            self.assertEqual(rows["3R300"][6], 7854)
            # Never replaced without --force.
            with self.assertRaises(SystemExit):
                b.build(b.parse_args(["--raw", str(raw), "--out", str(out)]))


if __name__ == "__main__":
    unittest.main()
