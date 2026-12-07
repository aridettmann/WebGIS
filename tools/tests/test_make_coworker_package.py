"""Unit tests for the coworker package tool's pure parts (no copying of real data).

    python -m unittest discover -s tools/tests
"""
import json
import sqlite3
import struct
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import make_coworker_package as pkg  # noqa: E402


class PlanTests(unittest.TestCase):
    def test_only_new_or_changed_files_and_files_no_longer_in_the_set(self):
        old = {"app.zip": {"source": "zip:1"}, "data/tiles/roads.pmtiles": {"source": "file:2"}, "data/tiles/old.pmtiles": {"source": "file:9"}}
        current = {"app.zip": "zip:1b", "data/tiles/roads.pmtiles": "file:2", "data/tiles/new.pmtiles": "file:4"}
        self.assertEqual(pkg.plan_changes(old, current), (["app.zip", "data/tiles/new.pmtiles"], ["data/tiles/old.pmtiles"]))

    def test_nothing_changed_means_nothing_to_do(self):
        old = {"app.zip": {"source": "zip:1"}}
        self.assertEqual(pkg.plan_changes(old, {"app.zip": "zip:1"}), ([], []))

    def test_zips_are_byte_for_byte_the_same_from_the_same_files(self):
        with tempfile.TemporaryDirectory() as d:
            items = [pkg.Item("b.txt", "text", content="b"), pkg.Item("a/x.js", "text", content="x")]
            one = pkg.make_zip(items, Path(d) / "1.zip")
            two = pkg.make_zip(list(reversed(items)), Path(d) / "2.zip")
            self.assertEqual(one, two)


class PrivacyTests(unittest.TestCase):
    def test_scrub_removes_the_home_folder_and_user_name(self):
        home = pkg.PERSONAL[0]
        text = f"source {home}\\Documents\\x.gpkg"
        self.assertNotIn(home, pkg.scrub(text))
        self.assertIn("(owner's computer)", pkg.scrub(text))

    def test_scrub_sqlite_changes_metadata_only(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "x.sqlite"
            db = sqlite3.connect(path)
            db.executescript("CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT); CREATE TABLE data(v TEXT);")
            db.execute("INSERT INTO meta VALUES ('source', ?)", (pkg.PERSONAL[0] + "\\file.gpkg",))
            db.execute("INSERT INTO data VALUES ('kept')")
            db.commit()
            db.close()
            self.assertEqual(pkg.scrub_sqlite(path), 1)
            db = sqlite3.connect(path)
            self.assertNotIn(pkg.PERSONAL[0], db.execute("SELECT value FROM meta").fetchone()[0])
            self.assertEqual(db.execute("SELECT v FROM data").fetchone()[0], "kept")
            db.close()


class ConfigTests(unittest.TestCase):
    def test_config_paths_are_relative_and_point_at_the_shared_folder_file(self):
        cfg = json.loads(pkg.config_json(["land.sqlite"]))
        self.assertEqual(cfg["sharedDataDirFile"], "../shared-folder.txt")
        self.assertEqual(cfg["installedPath"], "../installed.json")
        self.assertEqual(cfg["updateSourceFile"], "../install-source.txt")
        self.assertTrue(all(not str(v).startswith(("C:", "/")) for v in cfg.values() if isinstance(v, str)))
        self.assertNotIn("faunaIndexPath", cfg)
        self.assertEqual(cfg["activityPublicKeyPath"], "../activity-key.pem")


PUB = "\n".join(["-----BEGIN PUBLIC KEY-----", "AAAA", "-----END PUBLIC KEY-----", ""])
PRIV = "\n".join(["-----BEGIN PRIVATE KEY-----", "BBBB", "-----END PRIVATE KEY-----", ""])


class ActivityKeyTests(unittest.TestCase):
    """7 Dec 2026: the owner's public key travels in the set; without it nothing is added (and nothing private ever)."""

    def test_public_key_goes_in_the_set_when_made(self):
        with tempfile.TemporaryDirectory() as tmp:
            data = Path(tmp)
            self.assertNotIn(pkg.ACTIVITY_KEY, [i.rel for i in pkg.top_items(data)])
            (data / "keys").mkdir()
            (data / "keys" / "activity-public.pem").write_text(PUB)
            (data / "keys" / "activity-private.pem").write_text(PRIV)
            # Owner, 7 Dec 2026: only shared once the owner turns it on.
            self.assertNotIn(pkg.ACTIVITY_KEY, [i.rel for i in pkg.top_items(data)])
            (data / pkg.ACTIVITY_SHARE_SWITCH).write_text("on")
            items = pkg.top_items(data)
            key = next(i for i in items if i.rel == pkg.ACTIVITY_KEY)
            self.assertEqual(key.src.name, "activity-public.pem")
            self.assertFalse(any("private" in str(getattr(i, "src", "") or "").lower() for i in items))

    def test_a_file_that_is_not_a_public_key_is_left_out(self):
        with tempfile.TemporaryDirectory() as tmp:
            data = Path(tmp)
            (data / "keys").mkdir()
            (data / "keys" / "activity-public.pem").write_text(PRIV)
            (data / pkg.ACTIVITY_SHARE_SWITCH).write_text("on")
            self.assertNotIn(pkg.ACTIVITY_KEY, [i.rel for i in pkg.top_items(data)])

    def test_readme_says_what_is_recorded(self):
        readme = next(i for i in pkg.top_items() if i.rel == "READ ME FIRST.txt").content
        self.assertIn("records when it is used", readme)


class WhatsNewReminderTests(unittest.TestCase):
    def test_reads_the_newest_date_of_the_list(self):
        with tempfile.TemporaryDirectory() as d:
            f = Path(d) / "updates.ts"
            f.write_text("// { date: 'YYYY-MM-DD', title: '...' }\nexport const UPDATES = [\n"
                         "  { date: '2026-11-30', title: 'b' },\n  { date: \"2026-12-03\", title: 'a' },\n];\n", encoding="utf-8")
            self.assertEqual(pkg.newest_whats_new_date(f), "2026-12-03")
            f.write_text("export const UPDATES = [];\n", encoding="utf-8")
            self.assertIsNone(pkg.newest_whats_new_date(f))
            self.assertIsNone(pkg.newest_whats_new_date(Path(d) / "missing.ts"))

    def test_the_real_list_has_a_date(self):
        self.assertRegex(pkg.newest_whats_new_date() or "", r"^\d{4}-\d{2}-\d{2}$")

    def test_reminds_only_when_the_list_is_older_than_the_newest_commit(self):
        self.assertIsNone(pkg.whats_new_reminder("2026-12-03", "2026-12-03"))
        self.assertIsNone(pkg.whats_new_reminder("2026-12-04", "2026-12-03"))
        self.assertIsNone(pkg.whats_new_reminder("2026-11-30", None))
        note = pkg.whats_new_reminder("2026-11-30", "2026-12-03")
        self.assertIn("REMINDER", note)
        self.assertIn("2026-11-30", note)
        self.assertIn("updates.ts", note)
        self.assertIn("no dated lines", pkg.whats_new_reminder(None, "2026-12-03"))


class OtherStateTests(unittest.TestCase):
    """Queensland's catalogue goes in app.zip (catalog/qld); its tiles in their own folder data/tiles/qld."""

    def test_other_state_catalogue_and_tiles_have_their_own_folders(self):
        with tempfile.TemporaryDirectory() as d:
            repo, data = Path(d) / "repo", Path(d) / "data"
            (repo / "catalog" / "qld").mkdir(parents=True)
            (data / "tiles" / "qld").mkdir(parents=True)
            (repo / "catalog" / "states.json").write_text(json.dumps({"states": [
                {"id": "vic", "catalog": "layers.json", "tiles": ""},
                {"id": "qld", "catalog": "qld/layers.json", "glossary": "qld/glossary.json", "tiles": "qld"},
                {"id": "nsw", "catalog": "nsw/layers.json", "tiles": "nsw"},
                {"id": "bad", "catalog": "../x.json", "tiles": "../x"}]}), encoding="utf-8")
            (repo / "catalog" / "qld" / "layers.json").write_text(json.dumps({"tilesDir": "C:/owner/tiles/qld", "layers": [
                {"id": "transmission-lines", "source": {"file": "transmission-lines.pmtiles"}},
                {"id": "data-centres", "source": {"file": "data-centres.pmtiles"}}]}), encoding="utf-8")
            (repo / "catalog" / "qld" / "glossary.json").write_text("{}", encoding="utf-8")
            (data / "tiles" / "qld" / "transmission-lines.pmtiles").write_bytes(b"x")
            self.assertEqual([s["id"] for s, _ in pkg.other_states(repo)], ["qld"])
            items = {i.rel: i for i in pkg.state_catalog_items(repo)}
            self.assertEqual(sorted(items), ["catalog/qld/glossary.json", "catalog/qld/layers.json"])
            self.assertEqual(json.loads(items["catalog/qld/layers.json"].content)["tilesDir"], "data/tiles/qld")
            tiles, missing = pkg.state_tile_items(data, repo)
            self.assertEqual([i.rel for i in tiles], ["data/tiles/qld/transmission-lines.pmtiles"])
            self.assertEqual(missing, ["qld/data-centres.pmtiles"])

    def test_no_states_file_means_victoria_only(self):
        with tempfile.TemporaryDirectory() as d:
            self.assertEqual(pkg.other_states(Path(d)), [])


class SetupLinkTests(unittest.TestCase):
    """3 Dec 2026: one setup link, then one double-click; no black command window; the app's icon."""

    def test_the_set_has_the_setup_window_and_icon_and_no_cmd_file(self):
        names = [i.rel for i in pkg.top_items()]
        self.assertIn("Install or update Web GIS.vbs", names)
        self.assertIn("setup-window.ps1", names)
        self.assertIn("webgis.ico", names)
        self.assertFalse(any(n.endswith(".cmd") for n in names))
        for item in pkg.top_items():
            if item.kind == "file":
                self.assertTrue(item.src.is_file(), item.src)
        readme = next(i for i in pkg.top_items() if i.rel == "READ ME FIRST.txt").content
        self.assertIn("type webgis", readme)
        self.assertIn(r"C:\Users\<you>\WebGIS", readme)

    def test_the_icon_has_every_size(self):
        data = pkg.ICON.read_bytes()
        reserved, kind, count = struct.unpack_from("<HHH", data, 0)
        self.assertEqual((reserved, kind), (0, 1))
        sizes = sorted((struct.unpack_from("<B", data, 6 + 16 * n)[0] or 256) for n in range(count))
        self.assertEqual(sizes, [16, 24, 32, 48, 64, 128, 256])

    def test_set_up_web_gis_goes_one_folder_up_only_in_the_team_folder(self):
        with tempfile.TemporaryDirectory() as d:
            plain = Path(d) / "transfer" / "web-gis-install-2026-12-03"
            plain.mkdir(parents=True)
            self.assertIsNone(pkg.team_starter(plain))
            self.assertFalse((plain.parent / pkg.TEAM_STARTER).exists())
            team = Path(d).resolve() / "3 Web GIS"
            (team / "Shared store").mkdir(parents=True)
            (team / "Install").mkdir()
            self.assertEqual(pkg.team_starter(team / "Install", dry_run=True), team / pkg.TEAM_STARTER)
            self.assertFalse((team / pkg.TEAM_STARTER).exists())
            self.assertEqual(pkg.team_starter(team / "Install"), team / pkg.TEAM_STARTER)
            self.assertEqual((team / pkg.TEAM_STARTER).read_bytes(), (pkg.REPO / "tools" / "coworker" / "setup.vbs").read_bytes())
            self.assertIsNone(pkg.team_starter(team / "Install"))  # the same already: not written again
            old = team / pkg.OLD_TEAM_STARTERS[0]
            old.write_bytes(b"old")
            self.assertEqual(pkg.team_starter(team / "Install"), team / pkg.TEAM_STARTER)
            self.assertFalse(old.exists())  # the old name goes, so the folder shows one install file

    def test_the_starter_goes_above_the_other_folder(self):
        with tempfile.TemporaryDirectory() as d:
            team = Path(d).resolve() / "1 Web GIS"
            (team / "Other" / "Shared store").mkdir(parents=True)
            (team / "Other" / "Install").mkdir()
            self.assertEqual(pkg.team_starter(team / "Other" / "Install"), team / pkg.TEAM_STARTER)
            self.assertTrue((team / pkg.TEAM_STARTER).exists())

    def test_the_vbs_starter_runs_powershell_hidden(self):
        text = (pkg.REPO / "tools" / "coworker" / "setup.vbs").read_text(encoding="ascii")
        self.assertIn("-WindowStyle Hidden", text)
        self.assertRegex(text, r"sh\.Run\(cmd, 0, True\)")
        self.assertIn(b"\r\n", (pkg.REPO / "tools" / "coworker" / "setup.vbs").read_bytes())  # VBScript wants CRLF


if __name__ == "__main__":
    unittest.main()
