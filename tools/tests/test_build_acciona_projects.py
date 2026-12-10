"""tools/build_acciona_projects.py: the pure part, on made-up records (no RenewMap data in the repo)."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import build_acciona_projects as b  # noqa: E402

PROJECTS = [
    {"id": "p1", "project_name": "Zeta WF", "state": "VIC", "technology": "Onshore Wind", "project_status": "Operating", "da_status": "Approved",
     "project_size_mw": "10", "turbines": 3, "developer": "Acciona", "owner": "Acciona, Other Co", "point": [143.0, -37.0]},
    {"id": "p1", "project_name": "Zeta WF (repeat)", "developer": "Acciona", "owner": None},
    {"id": "p2", "project_name": "Alpha Solar", "state": "QLD", "technology": "Solar PV", "project_status": "Development", "developer": "Acciona", "owner": None,
     "project_size_mw": None, "turbines": None, "point": None},
    {"id": "p3", "project_name": "Someone else", "technology": "Onshore Wind", "developer": "Other Co", "owner": "Other Co", "point": [144.0, -37.0]},
]
MACHINE = {"mw": [3], "oem": "X", "model": "M1", "hub_height": [80], "rotor_diameter": [82, 77], "rotor_tip_height": [121]}
TURBINES = [
    {"project_id": "p1", "point": [143.00000001, -37.0], **MACHINE},
    {"project_id": "p1", "point": [143.01, -37.0], **MACHINE},
    {"project_id": "p1", "point": None, **MACHINE},
    {"project_id": "p3", "point": [144.0, -37.0], **MACHINE},
]


class Build(unittest.TestCase):
    def test_only_acciona_once_each_by_name(self):
        made = b.build(TURBINES, PROJECTS, "2026-01-02")
        self.assertEqual((made["date"], made["source"]), ("2026-01-02", "RenewMap"))
        self.assertEqual([p["name"] for p in made["projects"]], ["Alpha Solar", "Zeta WF"])
        solar, wind = made["projects"]
        self.assertEqual((solar["sizeMw"], solar["turbinesListed"], solar["point"], solar["turbines"]), (None, None, None, []))
        self.assertEqual((wind["status"], wind["sizeMw"], wind["turbinesListed"]), ("Operating", 10.0, 3))
        self.assertEqual(wind["turbines"], [[143.0, -37.0, 0], [143.01, -37.0, 0]])
        self.assertEqual(wind["machines"], [{"mw": [3.0], "oem": "X", "model": "M1", "hubM": [80.0], "rotorM": [82.0, 77.0], "tipM": [121.0]}])


if __name__ == "__main__":
    unittest.main()
