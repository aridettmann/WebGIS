"""Unit tests for the pure helpers of the land rules index builder (no GDAL, no source files).

    python -m unittest discover -s tools/tests
"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import build_land_rules_index as lr  # noqa: E402


class HelperTests(unittest.TestCase):
    def test_lines_are_rounded_and_repeats_dropped(self):
        self.assertEqual(lr.clean_line([(142.0000001, -38.0), (142.0000004, -38.0), (142.1, -38.0)]),
                         [[142.0, -38.0], [142.1, -38.0]])
        self.assertIsNone(lr.clean_line([(142.0, -38.0), (142.0000001, -38.0)]))

    def test_rings_stay_closed_and_need_area(self):
        ring = lr.clean_ring([(142, -38), (142.1, -38), (142.1, -37.9), (142, -38)])
        self.assertEqual(ring[0], ring[-1])
        self.assertEqual(len(ring), 4)
        self.assertIsNone(lr.clean_ring([(142, -38), (142.1, -38), (142, -38)]))

    def test_only_shapes_larger_than_a_cell_are_cut(self):
        self.assertIsNone(lr.cells_needed(142.01, -38.04, 142.05, -38.0))
        boxes = lr.cells_needed(142.01, -38.04, 142.12, -38.0)
        self.assertEqual(len(boxes), 3 * 2)  # columns 2840-2842, rows -761 and -760 (the top edge sits on a cell line)
        self.assertTrue(all(abs((b[2] - b[0]) - lr.CELL) < 1e-12 for b in boxes))

    def test_cell_of_lower_left_corner(self):
        self.assertEqual(lr.cell_of(142.01, -38.04), (2840, -761))

    def test_runway_centre_is_the_middle_vertex_like_the_display_layer(self):
        self.assertEqual(lr.middle_vertex([(0, 0), (1, 1), (2, 2)]), (1, 1))
        self.assertEqual(lr.middle_vertex([(0, 0), (1, 1), (2, 2), (3, 3)]), (1, 1))  # (4 + 1) // 2 = 2nd point
        self.assertEqual(lr.middle_vertex([(5, 5)]), (5, 5))

    def test_split_line_is_the_cell_line_nearest_the_middle(self):
        self.assertIsNone(lr.split_line(142.01, 142.04))
        self.assertAlmostEqual(lr.split_line(142.01, 142.12), 142.05)  # 142.05 and 142.10 inside; 142.05 nearer 142.065
        self.assertAlmostEqual(lr.split_line(142.01, 142.19), 142.10)

    def test_queensland_status_takes_the_most_threatened_part(self):
        self.assertEqual(lr.re_status("NC/OC/E"), "Endangered")
        self.assertEqual(lr.re_status("NC/OC"), "Of concern")
        self.assertEqual(lr.re_status("NC"), "No concern at present")
        self.assertEqual(lr.re_status("-"), "Not stated")
        self.assertEqual(lr.re_status(None), "Not stated")

    def test_queensland_output_sits_beside_victorias(self):
        args = lr.parse_args(["--state", "qld"])
        self.assertTrue(args.out.endswith("land-rules-qld.sqlite"))
        self.assertTrue(lr.parse_args([]).out.endswith("land-rules.sqlite"))

    def test_queensland_sources_never_reuse_victorian_ids(self):
        prefixes = {s[1] for s in lr.qld_sources("D:/nowhere")}
        self.assertTrue(all(str(p).startswith(("qld-", "ga-")) for p in prefixes))
        keys = {s[0] for s in lr.qld_sources("D:/nowhere")}
        self.assertEqual(keys, {"wetlands", "watercourses", "transmission", "roads", "airports", "vegetation", "heritage"})


if __name__ == "__main__":
    unittest.main()
