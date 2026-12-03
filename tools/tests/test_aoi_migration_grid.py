"""Old routes and substations -> Grid records."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import aoi_migration_grid as g  # noqa: E402


def layout(routes=(), subs=()):
    return {"layers": {"routes": {"features": list(routes)}, "substations": {"features": list(subs)}}}


class Grid(unittest.TestCase):
    def test_routes_keep_name_and_corners_and_the_distance(self):
        r = {"id": "r1", "geometry": {"type": "LineString", "coordinates": [[142.1, -38.1], [142.2, -38.15]]},
             "properties": {"route_name": "To Moorabool", "buffer_m": 150, "dwelling_count": 3}}
        routes, subs, grid, stats = g.convert_layout(layout([r]), "var-1")
        self.assertEqual([(x["name"], x["coordinates"]) for x in routes], [("To Moorabool", [[142.1, -38.1], [142.2, -38.15]])])
        self.assertTrue(routes[0]["id"].startswith("rt-"))
        self.assertEqual(grid, {"routeM": 150.0})
        self.assertEqual(stats["routes"], 1)
        self.assertEqual(subs, [])

    def test_unnamed_or_broken_and_substations(self):
        bad = {"id": "r2", "geometry": {"type": "LineString", "coordinates": [[142.1, -38.1]]}, "properties": {}}
        ok = {"id": "r3", "geometry": {"type": "MultiLineString", "coordinates": [[[142, -38], [142.1, -38]], [[142.2, -38], [142.3, -38]]]}, "properties": {}}
        s = {"id": "s1", "geometry": {"type": "Point", "coordinates": [142.5, -38.2]}, "properties": {"name": "New Terminal"}}
        routes, subs, grid, stats = g.convert_layout(layout([bad, ok], [s]), "var-1")
        self.assertEqual([x["name"] for x in routes], ["Connection route 1 (1)", "Connection route 1 (2)"])
        self.assertEqual(stats["skipped"], 1)
        self.assertEqual([(x["name"], x["lon"]) for x in subs], [("New Terminal", 142.5)])
        self.assertIsNone(grid)
        self.assertEqual(g.convert_layout({}, "v")[3]["old-routes"], 0)


if __name__ == "__main__":
    unittest.main()
