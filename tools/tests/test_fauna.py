"""Birds & bats data: the concern list, the download's species filter and the build's filtering (invented records)."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import fauna_concern  # noqa: E402
from build_fauna import collect, tiles_entry  # noqa: E402
from download_vba_fauna import KEEP, species_filter  # noqa: E402


def rec(rid, sci, comm="X", taxon=1, lon=143.5, lat=-38.0, **extra):
    return {"type": "Feature", "geometry": {"type": "Point", "coordinates": [lon, lat]},
            "properties": {"record_id": rid, "taxon_id": taxon, "sci_name": sci, "comm_name": comm, "startdate": "2019-03-01T00:00:00", **extra}}


class FaunaTest(unittest.TestCase):
    def test_concern_list(self):
        s = fauna_concern.species()
        self.assertEqual(len(fauna_concern.PROBABLE), 46)
        self.assertEqual(len(fauna_concern.PRECAUTIONARY), 12)
        self.assertEqual((sum(x["rank"] == 0 for x in s), sum(x["rank"] == 1 for x in s)), (45, 12))  # Brolga removed
        self.assertNotIn("Antigone rubicunda", [x["sci"] for x in s])
        self.assertEqual([x["rank"] for x in s], sorted(x["rank"] for x in s))  # Probable first
        self.assertEqual(len({x["color"] for x in s}), len(s))
        self.assertNotIn("Antigone rubicunda", species_filter())
        self.assertTrue(species_filter().startswith("sci_name IN ('Miniopterus orianae bassanii',"))
        self.assertNotIn("collector", KEEP)
        cats = tiles_entry()["catalog"]["style"]["categories"]["values"]
        self.assertEqual((cats[0]["value"], cats[-1]["value"]), ("Probable concern", "Precautionary concern"))

    def test_collect(self):
        rows = [
            ("Fauna 25", rec(1, "Hieraaetus morphnoides", collector="A. Person", extra_info="notes")),
            ("Fauna 100", rec(1, "Hieraaetus morphnoides")),                   # same record in both layers
            ("Fauna 25", rec(2, "Antigone rubicunda", "Brolga", 10177)),         # Brolga
            ("Fauna 25", rec(3, "Grus rubicunda", "Native Companion", 99)),      # Brolga by its old name
            ("Fauna 25", rec(4, "Corvus coronoides", "Australian Raven")),       # not a concern species
            ("Fauna 100", rec(5, "  limosa   LIMOSA ", "Black-tailed Godwit")),  # spaces and case ignored
            ("Fauna 100", rec(6, "Falco subniger", lon=0, lat=0)),               # outside Victoria
            ("Fauna 25", rec(7, "Falco subniger", start_year=1979)),               # before 1980
            ("Fauna 25", rec(8, "Falco subniger", startdate="1979-12-31T00:00:00")),  # before 1980 by its date
            ("Fauna 25", rec(9, "Falco subniger", start_year=1980)),               # first year kept
            ("Fauna 25", rec(10, "Falco subniger", startdate=None)),               # no year: kept
            ("Fauna 100", rec(5, "Limosa limosa")),                              # repeated (overlapping extents)
        ]
        kept, stats = collect(rows)
        self.assertEqual(sorted(r["record_id"] for r in kept), ["1", "10", "5", "9"])
        self.assertEqual(stats, {"records_read": 12, "brolga_removed": 2, "other_species_left_out": 1, "before_first_year_left_out": 2, "bad_point_left_out": 1, "repeated_left_out": 1, "in_both_layers": 1})
        eagle = next(r for r in kept if r["record_id"] == "1")
        self.assertEqual((eagle["source"], eagle["rank"], eagle["record_date"]), ("Fauna 25 + 100", 0, "2019-03-01"))
        self.assertNotIn("collector", eagle)
        self.assertNotIn("extra_info", eagle)
        godwit = next(r for r in kept if r["record_id"] == "5")
        self.assertEqual((godwit["species"], godwit["concern"]), ("Limosa limosa", "Precautionary concern"))


if __name__ == "__main__":
    unittest.main()
