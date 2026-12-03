"""Unit tests for converting old turbines, no-go areas, turbine settings and constraints (made-up payloads only).

    python -m unittest discover -s tools/tests
"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import aoi_migration_turbines as turb  # noqa: E402

SQUARE = [[[142.0, -38.0], [142.01, -38.0], [142.01, -37.99], [142.0, -37.99], [142.0, -38.0]]]


def turbine(tid, lon, lat, **props):
    base = {"turbine_id": tid, "model": "Generic 6.8 MW", "rating_mw": 6.8, "locked": False, "manual_move": False,
            "created_at": "2026-11-01T00:00:00+00:00", "valid_status": "valid", "validation_msg": "a note"}
    base.update(props)
    return {"type": "Feature", "id": f"f-{tid}", "geometry": {"type": "Point", "coordinates": [lon, lat]}, "properties": base}


def layout(turbines=(), no_go=(), constraints=None, **turbine_settings):
    t = {"model": "Generic 6.8 MW", "rating_mw": 6.8, "rotor_m": 175.0, "hub_m": 150.0, "a_m": 1400.0, "b_m": 525.0,
         "angle_deg": 45.0, "wind_from_deg": 225.0, "spacing_linked": True, "absolute_min_m": 300.0, "wind_rose": []}
    t.update(turbine_settings)
    if constraints is None:
        constraints = [dict(key="dwellings", enabled=True, buffer_m=0), dict(key="wetlands", enabled=True, buffer_m=50),
                       dict(key="watercourses", enabled=True, buffer_m=100), dict(key="transmission", enabled=True, buffer_m=300),
                       dict(key="roads", enabled=True, buffer_m=200), dict(key="airports", enabled=True, buffer_m=5000)]
    return {"layers": {"turbines": {"features": list(turbines)}, "no_go": {"features": list(no_go)}},
            "settings": {"turbine": t, "constraints": constraints}}


def convert(lay):
    return turb.convert_layout(lay, "var-1", "2026-11-02T00:00:00Z", lambda t: t and t.replace("+00:00", "Z"))


class TurbineTests(unittest.TestCase):
    def test_turbines_keep_their_ids_positions_and_kept_flag_never_notes(self):
        turbines, _, _, _, stats = convert(layout([turbine("T001", 142.0001, -38.0001), turbine("T002", 142.02, -38.0, manual_move=True),
                                                   turbine("T003", 142.03, -38.0, locked="true")]))
        self.assertEqual([(t["id"], t["kept"]) for t in turbines], [("T001", False), ("T002", True), ("T003", True)])
        self.assertEqual(turbines[0], {"id": "T001", "lon": 142.0001, "lat": -38.0001, "kept": False, "by": "migrated", "at": "2026-11-01T00:00:00Z"})
        self.assertEqual(stats["kept"], 2)
        self.assertNotIn("a note", repr(turbines))

    def test_blank_or_repeated_ids_get_the_next_free_id(self):
        turbines, _, _, _, stats = convert(layout([turbine("T001", 142, -38), turbine("T001", 142.1, -38), turbine("", 142.2, -38),
                                                   turbine("T002", 142.3, -38)]))
        self.assertEqual([t["id"] for t in turbines], ["T001", "T003", "T004", "T002"])
        self.assertEqual(stats["renamed"], 2)

    def test_keep_outs_from_enabled_no_go_shapes_only(self):
        pivot = {"id": "p1", "geometry": {"type": "Polygon", "coordinates": SQUARE}, "properties": {"kind": "centre_pivot", "enabled": True, "notes": "x"}}
        off = {"id": "p2", "geometry": {"type": "Polygon", "coordinates": SQUARE}, "properties": {"kind": "centre_pivot", "enabled": False}}
        multi = {"id": "n1", "geometry": {"type": "MultiPolygon", "coordinates": [SQUARE, SQUARE]}, "properties": {}}
        _, keep_outs, _, _, stats = convert(layout(no_go=[pivot, off, multi]))
        self.assertEqual(len(keep_outs), 3)
        self.assertEqual(keep_outs[0]["note"], "Centre pivot")
        self.assertEqual(keep_outs[1]["note"], "")
        self.assertEqual(len({k["id"] for k in keep_outs}), 3)
        self.assertTrue(all(k["id"].startswith("ko-") for k in keep_outs))
        self.assertEqual(stats["no-go-skipped"], 1)

    def test_settings_spacing_only_when_not_linked_and_wind_is_legacy(self):
        _, _, patch, _, _ = convert(layout())
        self.assertEqual(patch["turbine"], {"model": "Generic 6.8 MW", "ratingMw": 6.8, "rotorM": 175, "hubM": 150, "spacing": None, "minM": 300})
        self.assertEqual(patch["wind"], {"fromDeg": 225, "source": "legacy"})
        _, _, patch, _, _ = convert(layout(spacing_linked=False, a_m=1300.0, b_m=490.0, wind_from_deg=30.0))
        self.assertEqual(patch["turbine"]["spacing"], {"alongM": 1300, "acrossM": 490})
        self.assertEqual(patch["wind"]["fromDeg"], 30)

    def test_rules_from_old_constraints_with_unknown_ones_carried(self):
        constraints = [dict(key="dwellings", enabled=True, buffer_m=0), dict(key="wetlands", enabled=True, buffer_m=0),
                       dict(key="roads", enabled=False, buffer_m=200), dict(key="airports", enabled=True, buffer_m=550),
                       dict(key="transmission", enabled=True, buffer_m=300),
                       dict(key="willatook_published_brolga_2026", enabled=False, buffer_m=0),
                       dict(key="section_abc", enabled=False, buffer_m=0)]
        _, _, patch, carried, _ = convert(layout(constraints=constraints))
        r = patch["rules"]
        self.assertEqual(r["wetlands"], {"on": True, "m": 0})
        self.assertEqual(r["roads"], {"on": False, "m": 200})
        self.assertEqual(r["airports"], {"on": True, "m": 550})
        self.assertEqual(r["watercourses"], {"on": False, "m": 100})  # missing from the old list: off
        self.assertEqual(r["brolgaWillatook"], {"on": False})
        self.assertNotIn("brolgaGoldenPlains", r)  # not in the old list: the app's default applies (on since 30 Nov 2026)
        self.assertEqual(r["keepOuts"], {"on": True})
        self.assertEqual(carried, ["section_abc"])

    def test_carried_sections_leave_when_fully_converted(self):
        lay = layout([turbine("T001", 142, -38)])
        *_, stats = convert(lay)
        sections = ["turbines", "no_go", "routes", "wind-and-turbine-settings", "constraints", "other-settings"]
        self.assertEqual(turb.remaining_sections(sections, lay, stats), ["routes", "other-settings"])
        wind = layout(constraints=[dict(key="section_x", enabled=False, buffer_m=0)], wind_rose=[1, 2], gwa_wind={"a": 1})
        *_, stats = convert(wind)
        self.assertEqual(turb.remaining_sections(sections, wind, stats), ["routes", "wind-and-turbine-settings", "constraints", "other-settings"])


if __name__ == "__main__":
    unittest.main()


class WindRose(unittest.TestCase):
    GWA = {"height_m": 150, "period": "2008–2017", "request": {"point": [142.092838, -38.138985]},
           "source_retrieved_utc": "2026-11-12T04:51:22+00:00",
           "sectors": [{"centre_deg": i * 30, "frequency_pct": p} for i, p in enumerate([11, 5, 5, 5, 7.000000000000001, 10, 8, 8, 8, 10, 12, 11])]}

    def test_gwa_rose_becomes_the_active_rose(self):
        _, wind = turb.convert_settings({"wind_from_deg": 300.0, "gwa_wind": self.GWA, "nasa_wind": {"sectors": []}})
        self.assertEqual(wind["source"], "gwa")
        self.assertEqual(wind["fromDeg"], 300)
        r = wind["rose"]
        self.assertEqual((r["kind"], r["source"], r["heightM"], r["period"]), ("frequency", "gwa", 150, "2008–2017"))
        self.assertEqual(r["samplePoint"], [142.092838, -38.138985])
        self.assertEqual(r["capturedAt"], "2026-11-12T04:51:22+00:00")
        self.assertEqual(len(r["sectors"]), 12)
        self.assertEqual(r["sectors"][4], {"deg": 120, "pct": 7})

    def test_direction_not_from_the_rose_is_by_hand_and_bad_roses_are_skipped(self):
        _, wind = turb.convert_settings({"wind_from_deg": 90.0, "gwa_wind": self.GWA})
        self.assertEqual(wind["source"], "manual")
        _, wind = turb.convert_settings({"wind_from_deg": 90.0, "gwa_wind": {"sectors": [{"centre_deg": 0, "frequency_pct": -1}]}})
        self.assertEqual(wind, {"fromDeg": 90, "source": "legacy"})
        _, wind = turb.convert_settings({"wind_from_deg": 90.0, "nasa_wind": {"sectors": [{"centre_deg": 0, "frequency_pct": 9}]}})
        self.assertNotIn("rose", wind)

