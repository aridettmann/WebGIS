"""Old next steps and layout notes -> nextSteps / notes (made-up payloads)."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import aoi_migration_nextsteps as m  # noqa: E402


class NextSteps(unittest.TestCase):
    def test_converts_recorded_items(self):
        layout = {"notes": {"text": "Remember the gate"}, "next_steps": [
            {"id": "a", "title": "Visit  site", "detail": "Morning", "outcome": "Photos", "status": "complete", "origin": "recorded"},
            {"id": "b", "title": "Call council", "status": "in_progress", "origin": "recorded"},
            {"id": "c", "title": "Generic guidance", "status": "not_started", "origin": "guidance"},
            {"id": "d", "title": "  ", "status": "not_started", "origin": "recorded"},
        ]}
        notes, steps, stats = m.convert_layout(layout, "var-1")
        self.assertEqual(notes, "Remember the gate")
        self.assertEqual([(s["text"], s["done"]) for s in steps], [("Visit site", True), ("Call council", False)])
        self.assertEqual(steps[0]["detail"], "Morning\n\nDesired outcome: Photos")
        self.assertTrue(all(s["id"].startswith("ns-") and len(s["id"]) == 15 for s in steps))
        self.assertEqual((stats["old"], stats["steps"], stats["done"], stats["skipped-guidance"], stats["skipped-empty"]), (4, 2, 1, 1, 1))
        self.assertEqual(m.convert_layout(layout, "var-1")[1], steps)  # same ids on a re-run

    def test_nothing(self):
        self.assertEqual(m.convert_layout({}, "v"), ("", [], {"old": 0, "steps": 0, "done": 0, "skipped-guidance": 0, "skipped-empty": 0, "notes": False}))


if __name__ == "__main__":
    unittest.main()
