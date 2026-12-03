"""Unit tests for the pure-Python AOI migration logic (made-up payloads only).

    python -m unittest discover -s tools/tests
"""
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import aoi_migration_core as core  # noqa: E402


def square(x, y, d=0.01):
    return {"type": "Polygon", "coordinates": [[[x, y], [x + d, y], [x + d, y + d], [x, y + d], [x, y]]]}


def layout(lid="L1", name="Layout 1", pfis=(1,), gap=30, inside=1000, dwellings=0, boundary=None):
    feats = [{"type": "Feature", "id": f"p{p}", "geometry": square(144 + p * 0.01, -37),
              "properties": {"prop_pfi": str(p)}} for p in pfis]
    return {"id": lid, "name": name,
            "settings": {"property_gap_m": gap, "inside_setback_m": inside, "outside_setback_m": 1500,
                         "shed_setback_m": None, "turbine": {"hub_m": 150}, "constraints": []},
            "layers": {"boundary": {"type": "FeatureCollection", "features": [
                {"type": "Feature", "id": "b", "geometry": boundary or square(144, -37, 0.05), "properties": {}}]},
                "properties": {"type": "FeatureCollection", "features": feats},
                "dwellings": {"type": "FeatureCollection",
                              "features": [{"type": "Feature", "id": f"d{i}", "geometry": None, "properties": {}}
                                           for i in range(dwellings)]}}}


def project(pid, name, family=None, layouts=None, created="2026-10-01T00:00:00+00:00"):
    return {"id": pid, "name": name, "created_at": created,
            "source": {"family": family, "name": name} if family else None,
            "layouts": layouts or [layout()], "active_layout": (layouts or [layout()])[0]["id"]}


class GroupingTests(unittest.TestCase):
    def test_display_number_is_exact(self):
        self.assertEqual(core.aoi_display_number("AOI 1 Big"), "1")
        self.assertEqual(core.aoi_display_number("AOI 10 V2"), "10")
        self.assertEqual(core.aoi_display_number("AOI_007.1"), "7")
        self.assertIsNone(core.aoi_display_number("AOI 1Big"))       # digits must end at a separator
        self.assertIsNone(core.aoi_display_number("Hilltop AOI"))
        self.assertIsNone(core.aoi_display_number("AOI Hill View"))

    def test_aoi_1_never_merges_with_aoi_10(self):
        groups = core.group_projects([
            project("a" * 32, "AOI 1 Big", family="f1"),
            project("b" * 32, "AOI 10 V2", family="f10"),
            project("c" * 32, "AOI 1 Land Titles", family="f1b"),
            project("d" * 32, "AOI 1"),
        ])
        by_key = {g["key"]: g for g in groups}
        self.assertEqual(set(by_key), {"aoi:1", "aoi:10"})
        self.assertEqual(len(by_key["aoi:1"]["entries"]), 3)
        self.assertEqual(len(by_key["aoi:10"]["entries"]), 1)
        self.assertEqual([g["key"] for g in groups], ["aoi:1", "aoi:10"])  # numeric order
        labels = [e["label"] for e in by_key["aoi:1"]["entries"]]
        self.assertEqual(labels, ["Big", "Land Titles", "Base"])          # families by name, then projects

    def test_shared_family_is_one_entry_and_unnumbered_stay_separate(self):
        groups = core.group_projects([
            project("a" * 32, "Ridge Top WF", family="fam"),
            project("b" * 32, "Ridge Top WF copy", family="fam"),
            project("c" * 32, "New AOI"),
            project("d" * 32, "New AOI"),
        ])
        self.assertEqual(len(groups), 3)
        fam = next(g for g in groups if g["key"] == '["family","fam"]')
        self.assertEqual(len(fam["entries"]), 1)
        self.assertEqual(len(fam["entries"][0]["projects"]), 2)
        self.assertEqual(sorted(g["key"] for g in groups if g["key"].startswith('["project"')),
                         ['["project","' + "c" * 32 + '"]', '["project","' + "d" * 32 + '"]'])

    def test_ids_are_stable_and_not_from_names(self):
        self.assertEqual(core.aoi_id("aoi:1"), core.aoi_id("aoi:1"))
        self.assertNotEqual(core.aoi_id("aoi:1"), core.aoi_id("aoi:10"))
        self.assertRegex(core.aoi_id("aoi:1"), r"^aoi-[0-9a-f]{10}$")
        self.assertRegex(core.variation_id("x", "y"), r"^var-[0-9a-f]{10}$")


class ColourTests(unittest.TestCase):
    def test_reproduces_old_overview_colour(self):
        # Values computed with the old JavaScript overviewColour().
        self.assertEqual(core.old_hue("AOI 1", "aoi:1"), 137.51)
        self.assertEqual(core.old_hue("AOI 10", "aoi:10"), 295.08)
        self.assertEqual(core.old_hue("Ridge Top WF", '["family","e2f9bb79caff1c58"]'), 211.07)
        self.assertEqual(core.old_colour("AOI 1", "aoi:1"), "#3adf6a")

    def test_saved_override_wins(self):
        self.assertEqual(core.old_colour("AOI 1", "aoi:1", {"aoi:aoi:1": "#ABC"}), "#aabbcc")


class SettingsTests(unittest.TestCase):
    def test_keeps_own_gap_and_setbacks(self):
        s = core.convert_settings({"property_gap_m": 60.0, "inside_setback_m": 600.0, "outside_setback_m": 2000.0,
                                   "shed_setback_m": None})
        self.assertEqual(s, {"gapJoinM": 60, "setbacks": {"internalM": 600, "externalM": 2000}})
        self.assertEqual(core.convert_settings({"property_gap_m": 0})["gapJoinM"], 0)

    def test_carried_sections_name_unconverted_parts(self):
        sections = core.carried_sections(dict(layout(dwellings=2), next_steps=[{"a": 1}], notes=""))
        self.assertIn("dwellings", sections)
        self.assertIn("wind-and-turbine-settings", sections)
        self.assertIn("next-steps", sections)
        self.assertNotIn("notes", sections)
        self.assertNotIn("properties", sections)


class VersionSplitTests(unittest.TestCase):
    def revs(self, layouts_per_rev):
        return [{"revision": i + 1, "label": f"Step {i + 1}", "at": f"2026-11-0{i + 1}T00:00:00+00:00",
                 "payload": {"layouts": ls}} for i, ls in enumerate(layouts_per_rev)]

    def test_new_version_only_when_land_or_settings_change(self):
        revs = self.revs([
            [layout(pfis=(1,))],
            [layout(pfis=(1,), dwellings=3)],          # dwellings only: same version
            [layout(pfis=(1, 2))],                     # land changed
            [layout(pfis=(1, 2), inside=600)],         # setback changed
            [layout(pfis=(1, 2), inside=600, dwellings=1)],
        ])
        vs = core.split_versions(revs, "L1")
        self.assertEqual([(v["version"], v["firstRevision"], v["lastRevision"]) for v in vs],
                         [(1, 1, 2), (2, 3, 3), (3, 4, 5)])
        self.assertEqual(vs[0]["label"], "Migrated: Step 1")
        self.assertEqual(vs[1]["label"], "Step 3")
        self.assertEqual(vs[1]["savedAt"], "2026-11-03T00:00:00+00:00")
        # The latest version carries the latest saved layout (dwellings from r5).
        self.assertEqual(len(vs[-1]["layout"]["layers"]["dwellings"]["features"]), 1)

    def test_variation_starts_when_layout_appears(self):
        revs = self.revs([[layout()], [layout(), layout(lid="L2", name="Copy")], [layout(), layout(lid="L2", pfis=(3,))]])
        vs = core.split_versions(revs, "L2")
        self.assertEqual([(v["firstRevision"], v["lastRevision"]) for v in vs], [(2, 2), (3, 3)])
        first, present = core.layout_presence(revs, "L2")
        self.assertEqual(first["revision"], 2)
        self.assertTrue(present)

    def test_current_state_appended_if_not_in_history(self):
        a = json.dumps({"layouts": [layout()]})
        b = json.dumps({"layouts": [layout(pfis=(1, 2))]})
        seq = core.revision_sequence([(1, "Create", a, "t1")], (2, b, "t2"))
        self.assertEqual([r["revision"] for r in seq], [1, 2])
        seq = core.revision_sequence([(1, "Create", a, "t1"), (2, "Edit", b, "t2")], (2, b, "t2"))
        self.assertEqual([r["revision"] for r in seq], [1, 2])

    def test_variation_name(self):
        p = {"name": "Valley View WF", "layouts": [layout()]}
        self.assertEqual(core.variation_name(p, layout()), "Valley View WF")
        p2 = {"name": "Valley View WF", "layouts": [layout(), layout(lid="L2", name="V2")]}
        self.assertEqual(core.variation_name(p2, layout()), "Layout 1")


class StoreSafetyTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.store = Path(self.tmp.name) / "aois"

    def tearDown(self):
        self.tmp.cleanup()

    def make_aoi(self, aid, legacy=True, by=core.DERIVED_BY):
        d = self.store / aid
        core.write_json_atomic(d / "aoi.json", {"id": aid, "legacy": {"projectId": "x"} if legacy else None})
        core.write_json_exclusive(d / "variations" / "v1" / "versions" / "0001.json", {"derived": {"by": core.DERIVED_BY}})
        if by != core.DERIVED_BY:
            core.write_json_exclusive(d / "variations" / "v1" / "versions" / "0002.json", {"derived": {"by": by}})
        return d

    def test_empty_store_is_written(self):
        self.assertEqual(core.plan_store(self.store, ["aoi-a"], force=False), {"aoi-a": "new"})

    def test_refuses_existing_store_without_force(self):
        self.make_aoi("aoi-a")
        with self.assertRaises(core.StoreError):
            core.plan_store(self.store, ["aoi-a"], force=False)

    def test_force_replaces_only_untouched_migrated_aois(self):
        self.make_aoi("aoi-a")                                 # untouched migrated copy
        self.make_aoi("aoi-b", by="geometry@1")                # edited in the new app
        self.make_aoi("aoi-c", legacy=False)                   # created in the new app
        plan = core.plan_store(self.store, ["aoi-a", "aoi-b", "aoi-c", "aoi-d"], force=True)
        self.assertEqual(plan["aoi-a"], "replace")
        self.assertTrue(plan["aoi-b"].startswith("skip:"))
        self.assertTrue(plan["aoi-c"].startswith("skip:"))
        self.assertEqual(plan["aoi-d"], "new")

    def test_version_files_are_never_overwritten(self):
        d = self.make_aoi("aoi-a")
        with self.assertRaises(FileExistsError):
            core.write_json_exclusive(d / "variations" / "v1" / "versions" / "0001.json", {})

    def test_install_replaces_atomically(self):
        old = self.make_aoi("aoi-a")
        stage = self.store / ".staging-x"
        core.write_json_atomic(stage / "aoi.json", {"id": "aoi-a", "legacy": {"projectId": "y"}})
        core.install_aoi(self.store, "aoi-a", stage)
        self.assertEqual(json.loads((old / "aoi.json").read_text())["legacy"]["projectId"], "y")
        self.assertFalse(stage.exists())
        self.assertFalse((old / "variations").exists())
        self.assertEqual([p.name for p in self.store.iterdir()], ["aoi-a"])


if __name__ == "__main__":
    unittest.main()
