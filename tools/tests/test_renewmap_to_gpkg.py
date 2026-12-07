"""tools/renewmap_to_gpkg.py: the pure row building, on made-up records (no RenewMap data in the repo)."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import renewmap_to_gpkg as r  # noqa: E402

PROJECTS = [
    {"id": "p1", "project_name": "Alpha WF", "state": "VIC", "technology": "Onshore Wind", "project_status": "Operating",
     "da_status": "Approved", "project_size_mw": "100", "turbines": 20, "developer": "D", "owner": "O", "point": [143.0, -37.0]},
    {"id": "p1", "project_name": "Alpha WF", "state": "VIC", "technology": "Onshore Wind", "project_status": "Operating", "point": [143.0, -37.0]},
    {"id": "p2", "project_name": "Beta Solar", "state": "NSW", "technology": "Solar PV", "project_status": "Operating", "point": [147.0, -33.0]},
    {"id": "p3", "project_name": "Gamma Offshore", "state": "VIC", "technology": "Offshore Wind", "project_status": "Development",
     "project_size_mw": None, "turbines": None, "point": [147.5, -38.5]},
]
TURBINES = [
    {"project_id": "p1", "project_name": "Alpha WF", "mw": [3.2, 3.6], "oem": "X", "hub_height": [85], "rotor_diameter": [103.5],
     "rotor_tip_height": None, "model": "M", "point": [143.0000001, -37.0]},
    {"project_id": "p1", "project_name": "Alpha WF", "mw": None, "oem": None, "hub_height": [], "rotor_diameter": None,
     "rotor_tip_height": None, "model": None, "point": [143.0000001, -37.0]},
    {"project_id": "zz", "project_name": "NZ Farm", "mw": [2], "oem": "Y", "hub_height": None, "rotor_diameter": None,
     "rotor_tip_height": None, "model": None, "point": [168.4, -46.5]},
]


class Rows(unittest.TestCase):
    def setUp(self):
        self.t, self.p, self.stats, self.unmatched = r.build_rows(TURBINES, PROJECTS)

    def test_turbine_takes_first_list_value_and_joins_the_project(self):
        a = self.t[0]
        self.assertEqual((a["mw"], a["hub_height"], a["rotor_diam"], a["tip_height"]), (3.2, 85.0, 103.5, None))
        self.assertEqual((a["state"], a["project_status"], a["da_status"], a["developer"], a["owner"]), ("VIC", "Operating", "Approved", "D", "O"))

    def test_unmatched_turbine_has_blank_joined_fields(self):
        z = self.t[2]
        self.assertEqual((z["state"], z["project_status"], z["da_status"], z["technology"]), ("", "", "", ""))
        self.assertEqual(self.unmatched, {"zz": "NZ Farm"})
        self.assertEqual(self.stats["unmatched_turbines"], 1)

    def test_uid_is_stable_and_repeats_are_told_apart(self):
        self.assertEqual(self.t[0]["turbine_uid"], "p1:143.0000001:-37.0000000")
        self.assertEqual(self.t[1]["turbine_uid"], "p1:143.0000001:-37.0000000#2")
        self.assertEqual(self.stats["duplicate_uids"], 1)

    def test_projects_are_wind_only_and_deduplicated_by_id(self):
        self.assertEqual({x["id"] for x in self.p}, {"p1", "p3"})
        self.assertEqual((self.stats["project_rows_read"], self.stats["project_unique"], self.stats["project_overlap_rows_dropped"]), (4, 3, 1))
        self.assertEqual((self.stats["onshore"], self.stats["offshore"]), (1, 1))
        p1 = next(x for x in self.p if x["id"] == "p1")
        self.assertEqual((p1["size_mw"], p1["turbine_count"]), (100.0, 20))


if __name__ == "__main__":
    unittest.main()
