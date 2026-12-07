"""Solar species set (tools/fauna_solar.py): the list, the download's filter and the build's filtering (invented records)."""
import re
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import fauna_concern  # noqa: E402
import fauna_solar  # noqa: E402
from build_fauna import DIM_BEFORE, GPKG_FIELDS_SOLAR, collect_solar, solar_tiles_entry  # noqa: E402
from download_vba_fauna import KEEP, species_filter  # noqa: E402


def rec(rid, sci, comm="X", lon=143.5, lat=-38.0, **extra):
    return {"type": "Feature", "geometry": {"type": "Point", "coordinates": [lon, lat]},
            "properties": {"record_id": rid, "taxon_id": 1, "sci_name": sci, "comm_name": comm, "startdate": "2019-03-01T00:00:00", **extra}}


class SolarListTest(unittest.TestCase):
    def test_list_shape(self):
        s = fauna_solar.species()
        self.assertEqual(len(s), len(fauna_solar.SPECIES))
        self.assertEqual(len({x["sci"] for x in s}), len(s))  # no repeats
        self.assertEqual({x["group"] for x in s}, {k for k, _, _ in fauna_solar.GROUPS})  # every group has species
        self.assertEqual([x["rank"] for x in s], sorted(x["rank"] for x in s))  # legend order: group by group
        for x in s:
            self.assertRegex(x["sci"], r"^[A-Z][a-z]+ [a-z]+( [a-z]+)?$")

    def test_owner_named_species_present(self):
        names = {x["sci"] for x in fauna_solar.species()}
        for sci in ("Delma impar", "Tympanocryptis pinguicolla", "Synemon plana", "Litoria raniformis", "Sminthopsis crassicaudata",
                    "Perameles gunnii", "Isoodon obesulus obesulus", "Burhinus grallarius", "Anthochaera phrygia", "Grantiella picta",
                    "Lathamus discolor", "Polytelis swainsonii", "Pomatostomus temporalis", "Melanodryas cucullata", "Stagonopleura guttata"):
            self.assertIn(sci, names)

    def test_names_not_in_vba_are_not_requested(self):
        absent = {s for s, _ in fauna_solar.NOT_IN_VBA_OPEN_DATA}
        self.assertIn("Pedionomus torquatus", absent)
        self.assertIn("Aprasia parapulchella", absent)
        self.assertFalse(absent & set(fauna_solar.request_names()))
        for s in absent:
            self.assertNotIn(s, fauna_solar.sql_filter())

    def test_no_bats_and_brolga(self):
        names = " ".join(fauna_solar.request_names())
        for bat in ("Miniopterus", "Nyctophilus", "Pteropus", "Saccolaimus", "Antigone"):
            self.assertNotIn(bat, names)

    def test_filter_is_names_only(self):
        f = fauna_solar.sql_filter()
        self.assertTrue(f.startswith("sci_name IN ('Delma impar',"))
        self.assertEqual(f, species_filter("solar"))
        self.assertEqual(len(re.findall(r"'[^']+'", f)), len(fauna_solar.SPECIES))
        self.assertNotIn("epbc", f)
        # the default set is unchanged: the 57 bird and bat names
        d = species_filter()
        self.assertEqual(len(re.findall(r"'[^']+'", d)), 57)
        self.assertNotIn("Delma impar", d)
        self.assertIn("Miniopterus orianae bassanii", d)
        for field in ("collector", "extra_info", "locn_desc", "site_id", "survey_id", "ref_etc"):
            self.assertNotIn(field, KEEP)

    def test_concern_list_untouched(self):
        self.assertEqual((len(fauna_concern.PROBABLE), len(fauna_concern.PRECAUTIONARY)), (46, 12))


class SolarBuildTest(unittest.TestCase):
    def test_collect_filters_and_merges(self):
        rows = [
            ("Fauna 25", rec(1, "Delma impar", "Striped Legless Lizard", start_year=2016)),
            ("Fauna 100", rec(1, "Delma impar", "Striped Legless Lizard", start_year=2016)),  # same record in both layers
            ("Fauna 25", rec(2, "Synemon plana", startdate="1975-01-01T00:00:00", start_year=1975)),  # old: kept (dimmed on the map)
            ("Fauna 25", rec(3, "Synemon plana", startdate=None)),  # no year: kept
            ("Fauna 25", rec(4, "Miniopterus orianae bassanii")),  # a wind-set bat: not solar
            ("Fauna 25", rec(5, "Delma impar", lon=10.0, lat=-38.0)),  # outside Victoria's box
            ("Fauna 25", rec(6, "delma  IMPAR", "x", start_year=2001)),  # spaces and case ignored
            ("Fauna 25", rec(7, "Isoodon obesulus", start_year=2001)),  # a different subspecies name is not matched by accident
            ("Fauna 25", rec(8, "Litoria raniformis", collector="A Person", extra_info="free text", start_year=2020)),
        ]
        out, st = collect_solar(rows)
        ids = {r["record_id"] for r in out}
        self.assertEqual(ids, {"1", "2", "3", "6", "8"})
        by = {r["record_id"]: r for r in out}
        self.assertEqual(by["1"]["source"], "Fauna 25 + 100")
        self.assertEqual(by["1"]["taxon_group"], "Reptiles")
        self.assertEqual(by["8"]["taxon_group"], "Frogs")
        self.assertEqual(by["2"]["start_year"], 1975)
        self.assertEqual(by["3"]["start_year"], None)
        self.assertEqual((st["other_species_left_out"], st["bad_point_left_out"], st["in_both_layers"]), (2, 1, 1))
        self.assertEqual((st["before_dim_year"], st["no_year"]), (1, 1))
        for r in out:  # nothing personal is carried
            self.assertFalse({"collector", "extra_info", "locn_desc"} & set(r))
        self.assertTrue({n for n, _ in GPKG_FIELDS_SOLAR} >= {"taxon_group", "start_year", "record_id"})

    def test_tiles_entry(self):
        e = solar_tiles_entry()
        c = e["catalog"]
        self.assertEqual(e["id"], "solar-species-vba")
        self.assertEqual(c["name"], "Solar species (VBA)")
        self.assertIn("CC BY 4.0", c["attribution"])
        self.assertFalse(c["defaultVisible"])
        cats = c["style"]["categories"]
        self.assertEqual(cats["field"], "taxon_group")
        self.assertEqual([v["value"] for v in cats["values"]], [label for _, label, _ in fauna_solar.GROUPS])
        self.assertEqual(sum(int(re.search(r"(\d+) species", v["label"]).group(1)) for v in cats["values"]), len(fauna_solar.SPECIES))
        self.assertEqual(c["style"]["dim"]["before"], DIM_BEFORE)
        self.assertIn("taxon_group", e["sql"])
        self.assertNotIn("collector", e["sql"])


if __name__ == "__main__":
    unittest.main()
