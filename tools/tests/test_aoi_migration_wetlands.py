"""Unit tests for converting old wetlands into version-file records (made-up payloads only).

    python -m unittest discover -s tools/tests
"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import aoi_migration_wetlands as wetl  # noqa: E402


def poly(x, size=0.001):
    return {"type": "Polygon", "coordinates": [[[x, -37], [x + size, -37], [x + size, -37 + size], [x, -37 + size], [x, -37]]]}


def feat(fid, status, habitat, x, **props):
    base = {"status": status, "habitat": habitat, "evidence": "", "reviewer": "", **props}
    return {"type": "Feature", "id": fid, "geometry": poly(x), "properties": base}


def layout(*features):
    return {"layers": {"wetlands": {"type": "FeatureCollection", "features": list(features)}}}


MATCH = {143.0: "408:17", 143.1: "411:5"}


def matcher(geometry):
    return MATCH.get(round(geometry["coordinates"][0][0][0], 4))


class ConvertTests(unittest.TestCase):
    def convert(self, *features):
        return wetl.convert_layout(layout(*features), "var-1", matcher, "2026-11-01T00:00:00Z")

    def test_only_decided_wetlands_become_records(self):
        records, stats = self.convert(feat("s160:1", "unchecked", "potential", 143.0), feat("s160:2", "unchecked", "unresolved", 143.1))
        self.assertEqual(records, [])
        self.assertEqual(stats["untouched"], 2)

    def test_answers(self):
        self.assertEqual(wetl.answer_of("not_wetland", "not_applicable"), "not-wetland")
        self.assertEqual(wetl.answer_of("wetland", "breeding"), "breeding")
        self.assertEqual(wetl.answer_of("wetland", "potential"), "possible-breeding")
        self.assertEqual(wetl.answer_of("wetland", "unresolved"), "wetland")
        self.assertIsNone(wetl.answer_of("unchecked", "breeding"))

    def test_matched_and_own_outline(self):
        records, stats = self.convert(
            feat("s160:1", "not_wetland", "not_applicable", 143.0, reviewed_at="2026-11-02T00:00:00Z", reviewer="someone"),
            feat("s160:9", "wetland", "breeding", 144.0, evidence="seen in spring"),
        )
        self.assertEqual(records[0]["sourceId"], "408:17")
        self.assertEqual(records[0]["answer"], "not-wetland")
        self.assertEqual(records[0]["at"], "2026-11-02T00:00:00Z")
        self.assertNotIn("reviewer", records[0])
        self.assertIsNone(records[1]["sourceId"])
        self.assertEqual(records[1]["geometry"]["type"], "Polygon")
        self.assertEqual(records[1]["note"], "seen in spring")
        self.assertEqual((stats["matched"], stats["own-outline"], stats["converted"]), (1, 1, 2))

    def test_same_wetland_twice_keeps_the_later_decision(self):
        records, stats = self.convert(
            feat("s160:1", "wetland", "potential", 143.0, reviewed_at="2026-11-02T00:00:00Z"),
            feat("s172:1", "wetland", "breeding", 143.0, reviewed_at="2026-11-05T00:00:00Z"),
        )
        self.assertEqual([r["answer"] for r in records], ["breeding"])
        self.assertEqual(stats["duplicates-skipped"], 1)

    def test_ids_are_stable(self):
        a, _ = self.convert(feat("s160:1", "not_wetland", "not_applicable", 143.0))
        b, _ = self.convert(feat("s160:1", "not_wetland", "not_applicable", 143.0))
        self.assertEqual(a[0]["id"], b[0]["id"])
        self.assertRegex(a[0]["id"], r"^wl-[0-9a-f]{12}$")


if __name__ == "__main__":
    unittest.main()


class PlainSetback(unittest.TestCase):
    def test_old_plain_distance(self):
        self.assertEqual(wetl.plain_setback({"wetland_setback_m": 50, "wetland_mode": "brolga"}), (50, False))
        self.assertEqual(wetl.plain_setback({"wetland_setback_m": "120"}), (120, False))
        self.assertEqual(wetl.plain_setback({}), (50, False))
        self.assertEqual(wetl.plain_setback(None), (50, False))
        self.assertEqual(wetl.plain_setback({"wetland_setback_m": 99999, "wetland_mode": "wetland"}), (5000, True))
        self.assertEqual(wetl.plain_setback({"wetland_setback_m": "x"}), (50, False))

