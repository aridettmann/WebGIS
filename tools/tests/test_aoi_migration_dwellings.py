"""Unit tests for converting old dwellings into version-file records (made-up payloads only).

    python -m unittest discover -s tools/tests
"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import aoi_migration_dwellings as dwell  # noqa: E402


class FakeLookup:
    version = "building-clusters-test"

    def __init__(self, positions):
        self.positions = positions

    def get(self, candidate_id):
        return self.positions.get(str(candidate_id))


LOOKUP = FakeLookup({"C000001": (145.0, -37.0), "C000002": (145.01, -37.0), "C000500": (145.1, -37.1)})


def cluster(fid, cluster_id, lon, lat, **props):
    base = {"candidate_id": f"s382:{fid}", "cluster_id": cluster_id, "verification_status": "unverified",
            "buffer_override_m": 0, "notes": "", "include": True}
    base.update(props)
    return {"type": "Feature", "id": f"s382:{fid}", "geometry": {"type": "Point", "coordinates": [lon, lat]},
            "properties": base}


def other_layer(layer, cid, lon, lat, **props):
    base = {"candidate_id": cid, "verification_status": "unverified", "buffer_override_m": 0, "notes": ""}
    base.update(props)
    return {"type": "Feature", "id": f"{layer}:7", "geometry": {"type": "Point", "coordinates": [lon, lat]},
            "properties": base}


def layout(*features):
    return {"layers": {"dwellings": {"type": "FeatureCollection", "features": list(features)}}}


class ConvertTests(unittest.TestCase):
    def convert(self, *features):
        return dwell.convert_layout(layout(*features), "var-1", LOOKUP, "2026-11-01T00:00:00Z")

    def test_untouched_candidates_are_not_copied(self):
        records, stats = self.convert(cluster(1, "C000001", 145.0, -37.0),
                                      other_layer("s170", "C000500", 145.1, -37.1),
                                      other_layer("s328", "manual_ab12", 145.2, -37.2, notes="generated text"))
        self.assertEqual(records, [])
        self.assertEqual(stats["untouched"], 3)

    def test_statuses_map_to_the_four_types(self):
        records, _ = self.convert(
            cluster(1, "C000001", 145.0, -37.0, verification_status="residential_dwelling", reviewed_at="2026-11-10T01:02:03+00:00"),
            cluster(2, "C000002", 145.01, -37.0, verification_status="does_not_exist"),
        )
        self.assertEqual([(r["candidateId"], r["class"], r.get("note")) for r in records],
                         [("C000001", "house", None), ("C000002", "nothing", None)])
        self.assertEqual(records[0]["at"], "2026-11-10T01:02:03+00:00")
        self.assertEqual(records[0]["by"], "migrated")
        self.assertEqual(records[1]["at"], "2026-11-01T00:00:00Z")
        (r,), _ = self.convert(cluster(3, "C000001", 145.0, -37.0, verification_status="shed_storage"))
        self.assertEqual((r["class"], r.get("note")), ("shed", None))
        # an old "other" with nothing set had 0 m in the old app: other, no setback
        (r,), _ = self.convert(cluster(3, "C000001", 145.0, -37.0, verification_status="other"))
        self.assertEqual((r["class"], r.get("exception")), ("other", None))

    def test_custom_and_other_setbacks_become_exceptions(self):
        records, _ = self.convert(
            cluster(1, "C000001", 145.0, -37.0, verification_status="residential_dwelling", custom_setback=True, buffer_override_m=750),
            cluster(2, "C000002", 145.01, -37.0, verification_status="other", other_setback_m=300),
        )
        self.assertEqual(records[0]["class"], "house")
        self.assertEqual(records[0]["exception"], {"use": "own", "m": 750, "reason": "other", "note": ""})
        self.assertEqual(records[1]["exception"], {"use": "own", "m": 300, "reason": "other", "note": ""})
        (r,), stats = self.convert(cluster(4, "C000001", 145.0, -37.0, verification_status="residential_dwelling",
                                           custom_setback=True, buffer_override_m=99999))
        self.assertEqual(r["exception"]["m"], dwell.MAX_SETBACK_M)
        self.assertEqual(stats["setback-at-limit"], 1)

    def test_manually_added_has_no_candidate(self):
        f = {"type": "Feature", "id": "0123456789abcdef", "geometry": {"type": "Point", "coordinates": [145.3, -37.3]},
             "properties": {"candidate_id": "0123456789abcdef", "verification_status": "unverified", "manually_added": True,
                            "buffer_override_m": 0, "notes": ""}}
        (r,), stats = self.convert(f)
        self.assertIsNone(r["candidateId"])
        self.assertEqual(r["class"], "unverified")
        self.assertEqual(stats["manual"], 1)

    def test_moved_cluster_point_is_touched(self):
        (r,), stats = self.convert(cluster(1, "C000001", 145.0005, -37.0))  # about 44 m east
        self.assertEqual((r["candidateId"], r["class"], r["lon"]), ("C000001", "unverified", 145.0005))
        self.assertEqual(stats["moved"], 1)
        records, _ = self.convert(cluster(1, "C000001", 145.000001, -37.0))  # 0.09 m: rounding, not a move
        self.assertEqual(records, [])

    def test_points_from_other_layers_match_by_id_only_when_close(self):
        (near,), _ = self.convert(other_layer("s170", "C000500", 145.1001, -37.1, verification_status="residential_dwelling"))
        self.assertEqual(near["candidateId"], "C000500")
        (far,), _ = self.convert(other_layer("s170", "C000500", 145.2, -37.1, verification_status="residential_dwelling"))
        self.assertIsNone(far["candidateId"])  # a different point that happens to share the id: shown as its own record

    def test_notes_kept_only_where_a_person_could_have_written_them(self):
        (r,), _ = self.convert(cluster(1, "C000001", 145.0, -37.0, verification_status="other", notes="typed by a person"))
        self.assertEqual(r["note"], "typed by a person")
        (r,), _ = self.convert(other_layer("s328", "manual_ab12", 145.2, -37.2, verification_status="residential_dwelling",
                                           notes="came with the layer"))
        self.assertNotIn("note", r)

    def test_record_ids_are_stable_and_unique(self):
        a, _ = self.convert(cluster(1, "C000001", 145.0, -37.0, verification_status="other"))
        b, _ = self.convert(cluster(1, "C000001", 145.0, -37.0, verification_status="other"))
        self.assertEqual(a[0]["id"], b[0]["id"])
        self.assertRegex(a[0]["id"], r"^dw-[0-9a-f]{12}$")
        records, stats = self.convert(cluster(1, "C000001", 145.0, -37.0, verification_status="other"),
                                      cluster(9, "C000001", 145.0, -37.0, verification_status="residential_dwelling"))
        self.assertEqual(len(records), 1)
        self.assertEqual(stats["duplicate-skipped"], 1)

    def test_same_candidate_touched_twice_keeps_the_later_decision(self):
        records, stats = self.convert(
            other_layer("s170", "C000001", 145.0, -37.0, verification_status="other", reviewed_at="2026-11-02T00:00:00Z"),
            cluster(5, "C000001", 145.0, -37.0, verification_status="residential_dwelling", reviewed_at="2026-11-05T00:00:00Z"),
        )
        self.assertEqual([r["class"] for r in records], ["house"])
        self.assertEqual(stats["duplicate-skipped"], 1)

    def test_derived_fields_are_not_stored(self):
        (r,), _ = self.convert(cluster(1, "C000001", 145.0, -37.0, verification_status="other", other_setback_m=300, location_class="inside"))
        self.assertEqual(set(r), {"id", "candidateId", "lon", "lat", "class", "exception", "by", "at"})
        (r,), _ = self.convert(cluster(1, "C000001", 145.0, -37.0, verification_status="residential_dwelling"))
        self.assertEqual(set(r), {"id", "candidateId", "lon", "lat", "class", "by", "at"})


if __name__ == "__main__":
    unittest.main()
