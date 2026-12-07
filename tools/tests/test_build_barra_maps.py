"""A state's BARRA-R2 speed maps (tools/build_barra_maps.py): run end to end on an invented 3 x 2 grid in a temporary
folder (under QGIS's Python, as the script re-starts itself there); values read back at square centres."""
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

TOOLS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(TOOLS))
import wind_rasters as wr  # noqa: E402


def product():
    # Rows from the south: row 0 at -42.0, row 1 at -41.89; columns 147.0, 147.11, 147.22.
    return {
        "source": "bom", "state": "tas", "stateName": "Tasmania", "heightM": 150, "period": "2008–2017", "months": 120,
        "hours": 87672, "builtAt": "2026-12-07T00:00:00Z", "sectorsDeg": [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330],
        "grid": {"cols": 3, "rows": 2, "lons": [147.0, 147.11, 147.22], "lats": [-42.0, -41.89]},
        "dayNight": {"day": "07:00 to 18:59 local standard time (UTC+10, no daylight saving)", "night": "19:00 to 06:59 local standard time"},
        "freq": [[100] + [0] * 11] * 5 + [[0] * 12],
        "meanSpeed": [6.0, 7.0, 8.0, 9.0, 10.5, 0],
        "daySpeed": [5.0, 6.0, 7.0, 8.0, 9.5, None],
        "nightSpeed": [7.0, 8.0, 9.0, 10.0, 11.5, None],
    }


class BuildBarraMaps(unittest.TestCase):
    def test_end_to_end(self):
        with tempfile.TemporaryDirectory() as tmp:
            index = Path(tmp) / "wind-roses-tas.json"
            index.write_text(json.dumps(product()), encoding="utf-8")
            out = Path(tmp) / "tiles-tas"
            cmd = [sys.executable, str(TOOLS / "build_barra_maps.py"), "--state", "tas", "--index", str(index), "--out", str(out)]
            r = subprocess.run(cmd, capture_output=True, text=True)
            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
            for m in ("barra-wind-mean-150m", "barra-wind-day-150m", "barra-wind-night-150m"):
                for ext in (".pmtiles", ".values", ".build.json"):
                    self.assertTrue((out / f"{m}{ext}").exists(), f"{m}{ext}")
            mean = str(out / "barra-wind-mean-150m.values")
            self.assertAlmostEqual(wr.read_value(mean, 147.0, -42.0), 6.0, places=5)
            self.assertAlmostEqual(wr.read_value(mean, 147.22, -42.0), 8.0, places=5)
            self.assertAlmostEqual(wr.read_value(mean, 147.11, -41.89), 10.5, places=5)
            self.assertIsNone(wr.read_value(mean, 147.22, -41.89))  # no data: mean 0 with no hours
            self.assertAlmostEqual(wr.read_value(str(out / "barra-wind-night-150m.values"), 147.0, -41.89), 10.0, places=5)
            self.assertAlmostEqual(wr.read_value(str(out / "barra-wind-day-150m.values"), 147.11, -42.0), 6.0, places=5)
            cat = json.loads((out / "barra-wind-maps.catalog.json").read_text(encoding="utf-8"))
            self.assertEqual([e["id"] for e in cat["layers"]], ["barra-wind-mean-150m-tas", "barra-wind-day-150m-tas", "barra-wind-night-150m-tas"])
            self.assertTrue(all(e["group"] == "wind-maps" and "Bureau of Meteorology" in e["attribution"] and "12 km" in e["name"] for e in cat["layers"]))
            build = json.loads((out / "barra-wind-mean-150m.build.json").read_text(encoding="utf-8"))
            self.assertEqual(build["stats"]["valueRange"], [6.0, 10.5])
            # Never replaces: a second run stops and names the files.
            again = subprocess.run(cmd, capture_output=True, text=True)
            self.assertNotEqual(again.returncode, 0)
            self.assertIn("already exist", again.stdout + again.stderr)


if __name__ == "__main__":
    unittest.main()
