"""Queensland house candidates from G-NAF beside the building points (tools/qld_gnaf.py): which addresses may be
houses, the gap fill on a small fixture, and the "possible shed/other" mark. The distance checks need numpy and
scipy (QGIS's Python: python tools/qgis_python.py -m unittest tools.tests.test_qld_gnaf)."""
import importlib.util
import math
import sys
import unittest
from pathlib import Path

TOOLS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(TOOLS))

import qld_gnaf as q  # noqa: E402

HAVE_SCIPY = importlib.util.find_spec("scipy") is not None and importlib.util.find_spec("numpy") is not None


def row(**kw):
    base = {"DATE_RETIRED": "", "ALIAS_PRINCIPAL": "P", "PRIMARY_SECONDARY": "", "FLAT_TYPE_CODE": "",
            "BUILDING_NAME": "", "GEOCODE_TYPE_CODE": "PC", "CONFIDENCE": "2"}
    base.update(kw)
    return base


def east(lon, lat, metres):
    """The longitude `metres` east of a point."""
    return lon + math.degrees(metres / (q.R * math.cos(math.radians(lat))))


class RulesTest(unittest.TestCase):
    def test_a_plain_principal_address_may_be_a_house(self):
        self.assertIsNone(q.why_not_house(row()))
        self.assertIsNone(q.why_not_house(row(PRIMARY_SECONDARY="P", GEOCODE_TYPE_CODE="BC")))
        self.assertIsNone(q.why_not_house(row(BUILDING_NAME="KOOMOOLOO STATION")))  # a cattle station is a home

    def test_obvious_non_dwellings_are_left_out(self):
        self.assertEqual(q.why_not_house(row(DATE_RETIRED="2020-01-01")), q.WHY_RETIRED)
        self.assertEqual(q.why_not_house(row(ALIAS_PRINCIPAL="A")), q.WHY_ALIAS)
        self.assertEqual(q.why_not_house(row(PRIMARY_SECONDARY="S", FLAT_TYPE_CODE="UNIT")), q.WHY_SECONDARY)
        self.assertEqual(q.why_not_house(row(FLAT_TYPE_CODE="SHOP")), q.WHY_FLAT)
        self.assertEqual(q.why_not_house(row(FLAT_TYPE_CODE="SHED")), q.WHY_FLAT)
        self.assertEqual(q.why_not_house(row(BUILDING_NAME="KINGAROY STATE SCHOOL")), q.WHY_NAME)
        self.assertEqual(q.why_not_house(row(BUILDING_NAME="TAABINGA PUMP STATION")), q.WHY_NAME)
        self.assertEqual(q.why_not_house(row(GEOCODE_TYPE_CODE="STL")), q.WHY_STREET)
        self.assertEqual(q.why_not_house(row(CONFIDENCE="-1")), q.WHY_CONFIDENCE)
        self.assertEqual(q.why_not_house(row(), tenure="Reserve"), q.WHY_TENURE)
        self.assertEqual(q.why_not_house(row(), tenure="National Park"), q.WHY_TENURE)
        self.assertIsNone(q.why_not_house(row(), tenure="Lands Lease"))
        self.assertIsNone(q.why_not_house(row(), tenure="Freehold"))

    def test_legal_parcel_ids_match_lots_on_plan(self):
        self.assertEqual(q.lotplan_of("7/RP208460"), "7RP208460")
        self.assertEqual(q.lotplan_of(""), "")
        self.assertEqual(q.key64(""), 0)
        self.assertEqual(q.key64("7RP208460"), q.key64(q.lotplan_of("7/RP208460")))
        self.assertNotEqual(q.key64("7RP208460"), q.key64("8RP208460"))

    def test_presence_needs_a_point_on_or_near_the_lot(self):
        self.assertTrue(q.marks_presence(row(FLAT_TYPE_CODE="SHOP")))
        self.assertFalse(q.marks_presence(row(GEOCODE_TYPE_CODE="LOC")))
        self.assertFalse(q.marks_presence(row(ALIAS_PRINCIPAL="A")))

    def test_class_words(self):
        self.assertEqual(q.class_words("address", "BC", "R"), "address point (rural, on a building)")
        self.assertEqual(q.class_words("address", "PC", "UN", 2), "address point (unknown type, location approximate: lot point, 2 addresses)")
        self.assertIn("possible shed/other", q.class_words("possible-other"))


@unittest.skipUnless(HAVE_SCIPY, "numpy and scipy are in QGIS's Python")
class MergeTest(unittest.TestCase):
    """A small rural fixture near Kingaroy (151.8 E, 26.5 S)."""

    lat = -26.5

    def pts(self, *offsets):
        return q.to_xy([east(151.8, self.lat, m) for m in offsets], [self.lat] * len(offsets))

    def test_gap_fill(self):
        # Buildings at 0 m and 5,000 m.
        buildings = self.pts(0, 5000)
        # Addresses: 0 at 60 m from a building (on a building) -> not added; 1 at 2,000 m on a building -> added;
        # 2 at 2,100 m (with 1: one candidate); 3 at 3,000 m approximate, lot with no building -> added;
        # 4 at 3,500 m approximate, lot has a building elsewhere -> not added; 5 at 4,000 m approximate, lot unknown
        # -> not added.
        addr = self.pts(60, 2000, 2100, 3000, 3500, 4000)
        precise = [True, True, False, False, False, False]
        lot_has_building = [None, None, False, False, True, None]
        picked = q.gap_addresses(addr, precise, lot_has_building, buildings)
        self.assertEqual(sorted(picked.tolist()), [1, 2, 3])
        cands = q.address_candidates(addr, precise, picked)
        # 1 and 2 are 100 m apart: one candidate at the on-building address 1, two addresses; 3 alone.
        self.assertEqual(cands, [(1, 2), (3, 1)])

    def test_no_buildings_at_all(self):
        addr = self.pts(0)
        self.assertEqual(q.gap_addresses(addr, [True], [None], self.pts()).tolist(), [0])

    def test_possible_sheds(self):
        # Groups at 0, 1,000 (span 400 m) and 3,000 m; addresses at 100 m and 1,300 m.
        groups = self.pts(0, 1000, 3000)
        addr = self.pts(100, 1300)
        lone = q.addressless(groups, [0, 400, 0], addr)
        # 0: address 100 m away; 1: 300 m away but the group spreads 400 m; 2: nothing within 150 m.
        self.assertEqual(lone.tolist(), [False, False, True])
        self.assertEqual(q.addressless(groups, [0, 0, 0], self.pts()).tolist(), [True, True, True])


if __name__ == "__main__":
    unittest.main()
