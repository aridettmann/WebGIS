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


if __name__ == "__main__":
    unittest.main()
