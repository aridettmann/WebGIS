"""NSW land index: what counts as a property (tools/nsw_land.py) and builds from tiny hand-made Property and Lot
fixtures (tools/build_nsw_land_index.py; the builds need GDAL's osgeo: python tools/qgis_python.py -m unittest ...).
No real NSW data: every shape and number here is made up. Preliminary prospecting information only."""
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

import nsw_land  # noqa: E402

HAVE_OSGEO = importlib.util.find_spec("osgeo") is not None
PAST = 946684800000  # 1 Jan 2000, epoch ms
FUTURE = 32503680000000  # 1 Jan 3000


def square(x, y, d=0.01):
    return [[[x, y], [x + d, y], [x + d, y + d], [x, y + d], [x, y]]]


def prop(propid, x, y, d=0.01, ptype=1, **extra):
    return {"type": "Feature", "geometry": {"type": "Polygon", "coordinates": square(x, y, d)},
            "properties": {"propid": propid, "propertytype": ptype, "valnetlotcount": 2, "dissolveparcelcount": 2,
                           "address": "1 MADE UP RD", "housenumber": "1", "urbanity": "R", **extra}}


def lot(lotidstring, x, y, d=0.01, sub=1, level=0, **extra):
    return {"type": "Feature", "geometry": {"type": "Polygon", "coordinates": square(x, y, d)},
            "properties": {"LOTIDSTRING": lotidstring, "CLASSSUBTYPE": sub, "STRATUMLEVEL": level,
                           "PLANLOTAREA": 12.5, "PLANLOTAREAUNITS": "ha", **extra}}


def write_pages(folder, pages):
    folder.mkdir(parents=True, exist_ok=True)
    for i, feats in enumerate(pages, 1):
        with gzip.open(folder / f"page-{i:05d}.geojson.gz", "wt", encoding="utf-8") as fh:
            json.dump({"type": "FeatureCollection", "features": feats}, fh)


class ClassifyTest(unittest.TestCase):
    def test_property_rows_ids_and_flags(self):
        p = lambda **kw: nsw_land.lower_keys(prop(**kw)["properties"])  # noqa: E731
        self.assertEqual(nsw_land.classify_property(p(propid=4123456, x=0, y=0)), (True, "nsw-p4123456", "4123456", ""))
        self.assertEqual(nsw_land.classify_property(p(propid=7, x=0, y=0, ptype=2))[3], "crown")
        self.assertEqual(nsw_land.classify_property(p(propid=8, x=0, y=0, ptype=3))[3], "protected")
        self.assertEqual(nsw_land.classify_property(p(propid=9, x=0, y=0, ptype=4))[3], "protected")
        self.assertEqual(nsw_land.classify_property(p(propid=10, x=0, y=0, ptype=6))[3], "other")
        self.assertEqual(nsw_land.classify_property(p(propid=11, x=0, y=0, ptype=None))[3], "other")
        self.assertEqual(nsw_land.classify_property(p(propid=None, x=0, y=0)), (False, None, None, "no-property-id"))
        self.assertEqual(nsw_land.classify_property(p(propid=12, x=0, y=0, enddate=PAST))[3], "ended")
        self.assertTrue(nsw_land.classify_property(p(propid=13, x=0, y=0, enddate=FUTURE))[0])
        self.assertTrue(nsw_land.classify_property(p(propid=14, x=0, y=0, enddate="3000-01-01"))[0])

    def test_lot_rows_ids_strata_and_old_copies(self):
        c = lambda f: nsw_land.classify(nsw_land.SOURCE_LOT, f["properties"])  # noqa: E731 - upper-case keys on purpose
        self.assertEqual(c(lot("1//DP123456", 0, 0)), (True, "nsw-1__DP123456", "1//DP123456", ""))
        self.assertEqual(c(lot("7/3/DP758123", 0, 0, sub=2))[1], "nsw-7_3_DP758123")
        self.assertEqual(c(lot("1//SP9999", 0, 0, sub=3))[3], "strata-or-stratum")
        self.assertEqual(c(lot("2//DP1", 0, 0, sub=4, level=1))[3], "strata-or-stratum")
        self.assertEqual(c(lot("", 0, 0))[3], "no-property-id")
        old = lot("", 0, 0, LOTNUMBER="5", SECTIONNUMBER="", PLANLABEL="DP42")
        self.assertEqual(c(old)[1:3], ("nsw-5__DP42", "5//DP42"))

    def test_ids_never_look_like_victorian_or_queensland_ones_and_pass_the_server_pattern(self):
        import re
        server = re.compile(r"^[0-9A-Za-z_-]{1,40}$")  # app/server/src/layoutInput.ts PFI
        for pid in (nsw_land.property_id(4123456), nsw_land.lot_id("1//DP123456"), nsw_land.lot_id("A/12/DP1234567")):
            self.assertRegex(pid, server)
            self.assertFalse(pid.isdigit())
            self.assertTrue(pid.startswith("nsw-"))

    def test_reserve_rule(self):
        # With a reserves file: mostly inside a reserve -> reserve, whatever the type (parks stay protected).
        self.assertEqual(nsw_land.reserve_flag("crown", 0.9, True), "reserve")
        self.assertEqual(nsw_land.reserve_flag("", 0.6, True), "reserve")
        self.assertEqual(nsw_land.reserve_flag("crown", 0.1, True), "crown")
        self.assertEqual(nsw_land.reserve_flag("protected", 1.0, True), "protected")
        # Without one: every Crown property is a reserve (the safe side), nothing else changes.
        self.assertEqual(nsw_land.reserve_flag("crown", None, False), "reserve")
        self.assertEqual(nsw_land.reserve_flag("", None, False), "")

    def test_far_apart_parts_are_grouped_locally(self):
        boxes = [(149.0, -34.8, 149.01, -34.79), (149.015, -34.8, 149.02, -34.79), (152.0, -30.0, 152.01, -29.99), (141.5, -32.0, 141.51, -31.99)]
        self.assertEqual(nsw_land.group_boxes(boxes), [[3], [0, 1], [2]])
        self.assertTrue(nsw_land.needs_split((141.5, -34.8, 152.01, -29.99)))
        self.assertFalse(nsw_land.needs_split((149.0, -34.8, 149.2, -34.6)))

    def test_mga_zone_and_size_band(self):
        self.assertEqual(nsw_land.mga_epsg(141.5), 7854)   # Broken Hill
        self.assertEqual(nsw_land.mga_epsg(144.0), 7855)   # a boundary goes east, like the app
        self.assertEqual(nsw_land.mga_epsg(149.0), 7855)   # Yass
        self.assertEqual(nsw_land.mga_epsg(151.8), 7856)   # Hunter
        self.assertEqual(nsw_land.mga_epsg(160.0), 7856)
        self.assertEqual(nsw_land.area_band(0.5), -3)
        self.assertEqual(nsw_land.area_band(1500), 10)


@unittest.skipUnless(HAVE_OSGEO, "needs GDAL osgeo (run: python tools/qgis_python.py -m unittest tools.tests.test_nsw_land_index)")
class BuildTest(unittest.TestCase):
    def test_build_from_a_tiny_property_fixture(self):
        import build_nsw_land_index as b
        with tempfile.TemporaryDirectory() as tmp:
            raw = Path(tmp) / "property"
            # Near Yass (149 E, zone 55): one property drawn in two rows, a Crown property inside a reserve, a Crown
            # property outside it, a national park, an ended row and one without an id; Broken Hill (zone 54) and the
            # Hunter (zone 56).
            write_pages(raw, [
                [prop(1001, 149.00, -34.80), prop(1002, 149.05, -34.80, ptype=2), prop(1003, 149.10, -34.80, ptype=2),
                 prop(1004, 149.20, -34.80, d=0.05, ptype=3)],
                [prop(1001, 149.01, -34.80), prop(1001, 149.00, -34.80), prop(1001, 149.01, -34.80), prop(1005, 149.30, -34.80, enddate=PAST), prop(None, 149.4, -34.8),
                 prop(2001, 141.50, -31.95), prop(3001, 151.80, -32.30),
                 # One propid with parcels 300 km apart (Yass and the Hunter): two local properties.
                 {**prop(4001, 0, 0), "geometry": {"type": "MultiPolygon", "coordinates": [square(149.5, -34.8), square(149.512, -34.8), square(151.9, -32.4)]}}],
            ])
            reserves = Path(tmp) / "crown-reserves.geojson"
            reserves.write_text(json.dumps({"type": "FeatureCollection", "features": [
                {"type": "Feature", "properties": {"reserve_no": "R1"}, "geometry": {"type": "Polygon", "coordinates": square(149.049, -34.801, 0.012)}}]}))
            out = Path(tmp) / "land-nsw.sqlite"
            meta = b.build(b.parse_args(["--input", str(raw), "--reserves", str(reserves), "--out", str(out), "--version", "nsw-property-test"]))
            self.assertEqual(meta["properties_version"], "nsw-property-test")
            self.assertEqual(meta["state"], "nsw")
            self.assertEqual(meta["properties_count"], "8")
            self.assertEqual((meta["far_apart_properties_split"], meta["far_apart_groups"]), ("1", "2"))
            self.assertEqual(json.loads(meta["source_rows_left_out"]), {"ended": 1, "no-property-id": 1})
            self.assertEqual(meta["multi_part_properties"], "1")
            self.assertEqual(meta["repeated_rows_skipped"], "2")  # a superlot's shape repeated row by row
            self.assertEqual(json.loads(meta["properties_by_flag"]), {"crown": 1, "private": 5, "protected": 1, "reserve": 1})
            db = sqlite3.connect(out)
            db.row_factory = sqlite3.Row
            rows = {r["pfi"]: r for r in db.execute("SELECT * FROM properties")}
            cols = [r[1] for r in db.execute("PRAGMA table_info(properties)")]
            db.close()
            self.assertEqual(sorted(rows), ["nsw-p1001", "nsw-p1002", "nsw-p1003", "nsw-p1004", "nsw-p2001", "nsw-p3001", "nsw-p4001-1", "nsw-p4001-2"])
            west, east = rows["nsw-p4001-1"], rows["nsw-p4001-2"]
            self.assertEqual((west["epsg"], west["parts"], west["propnum"]), (7855, 2, "4001 (part 1 of 2)"))
            self.assertEqual((east["epsg"], east["parts"], east["propnum"]), (7856, 1, "4001 (part 2 of 2)"))
            self.assertLess(east["maxx"] - east["minx"], 0.02)
            two = rows["nsw-p1001"]
            self.assertEqual((two["parts"], two["epsg"], two["propnum"], two["tenure"], two["lots"], two["flag"]), (2, 7855, "1001", "Property", 2, ""))
            self.assertAlmostEqual(two["minx"], 149.00)
            self.assertAlmostEqual(two["maxx"], 149.02)
            # Two 0.01 degree squares at 34.8 S: about 2 x 101 ha (0.914 km x 1.109 km each).
            self.assertGreater(two["area_ha"], 196)
            self.assertLess(two["area_ha"], 208)
            self.assertEqual(rows["nsw-p1002"]["flag"], "reserve")
            self.assertGreater(rows["nsw-p1002"]["reserve_share"], 0.95)
            self.assertEqual(rows["nsw-p1003"]["flag"], "crown")
            self.assertEqual(rows["nsw-p1003"]["reserve_share"], 0)
            self.assertEqual(rows["nsw-p1004"]["flag"], "protected")
            self.assertEqual(rows["nsw-p2001"]["epsg"], 7854)
            self.assertEqual(rows["nsw-p3001"]["epsg"], 7856)
            self.assertIsNone(two["lga"])
            # The split can be run again on a built index (--split-existing): nothing left to split, nothing lost.
            again = b.split_existing(str(out))
            self.assertEqual((again["far_apart_properties_split"], again["properties_count"]), ("0", "8"))
            # No street address is copied.
            self.assertNotIn("address", cols)
            # Box lookups (the server's neighbours and crossed-route queries) use an index, not a full scan.
            db = sqlite3.connect(out)
            plan = " ".join(str(r) for r in db.execute(
                "EXPLAIN QUERY PLAN SELECT pfi FROM properties WHERE maxx >= 1 AND minx <= 2 AND maxy >= 3 AND miny <= 4"))
            db.close()
            self.assertIn("properties_box", plan)
            # Never replaced without --force.
            with self.assertRaises(SystemExit):
                b.build(b.parse_args(["--input", str(raw), "--out", str(out)]))

    def test_without_reserves_every_crown_property_is_a_reserve(self):
        import build_nsw_land_index as b
        with tempfile.TemporaryDirectory() as tmp:
            raw = Path(tmp) / "property"
            write_pages(raw, [[prop(1, 149.0, -34.8), prop(2, 149.1, -34.8, ptype=2), prop(3, 149.2, -34.8, ptype=4)]])
            out = Path(tmp) / "land-nsw.sqlite"
            b.build(b.parse_args(["--input", str(raw), "--out", str(out)]))
            db = sqlite3.connect(out)
            flags = dict(db.execute("SELECT pfi, flag FROM properties"))
            meta = dict(db.execute("SELECT key, value FROM meta"))
            db.close()
            self.assertEqual(flags, {"nsw-p1": "", "nsw-p2": "reserve", "nsw-p3": "protected"})
            self.assertTrue(meta["reserves_source"].startswith("none"))

    def test_build_from_a_tiny_lot_fixture(self):
        import build_nsw_land_index as b
        with tempfile.TemporaryDirectory() as tmp:
            raw = Path(tmp) / "lots.geojson"
            raw.write_text(json.dumps({"type": "FeatureCollection", "features": [
                lot("1//DP100", 149.0, -34.8), lot("1//DP100", 149.01, -34.8, sub=2), lot("2/3/DP758001", 149.1, -34.8),
                lot("1//SP500", 149.0, -34.8, d=0.001, sub=3), lot("", 149.3, -34.8)]}))
            out = Path(tmp) / "land-nsw.sqlite"
            meta = b.build(b.parse_args(["--source", "lot", "--input", str(raw), "--out", str(out)]))
            self.assertEqual(meta["source"], "lot")
            self.assertEqual(json.loads(meta["source_rows_left_out"]), {"no-property-id": 1, "strata-or-stratum": 1})
            db = sqlite3.connect(out)
            rows = {r[0]: r[1:] for r in db.execute("SELECT pfi, propnum, parts, tenure, lot_area_ha, flag FROM properties")}
            db.close()
            self.assertEqual(rows, {"nsw-1__DP100": ("1//DP100", 2, "Lot", 12.5, ""), "nsw-2_3_DP758001": ("2/3/DP758001", 1, "Lot", 12.5, "")})


if __name__ == "__main__":
    unittest.main()
