"""Landowner migration: titles, research per owner, confirmations, attachments, orders as history only.
Every name and number here is invented."""
import hashlib
import json
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import migrate_landowners as m  # noqa: E402


def sha(b):
    return hashlib.sha256(b).hexdigest()


class Fixture:
    def __init__(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        self.old = root / "old"
        self.store = root / "shared"
        (self.store / "aois" / "aoi-x").mkdir(parents=True)
        (self.store / "aois" / "aoi-x" / "aoi.json").write_text(json.dumps({"id": "aoi-x", "legacy": {"projectId": "p1"}}))
        t = self.old / "Titles"
        (t / "Original PDFs").mkdir(parents=True)
        db = sqlite3.connect(t / "titles.sqlite")
        db.execute("CREATE TABLE titles (id TEXT PRIMARY KEY, payload TEXT)")
        self.pdf1, self.pdf2, self.pdf3 = b"%PDF-1 one", b"%PDF-1 two", b"%PDF-1 three"
        for pdf in (self.pdf1, self.pdf2, self.pdf3):
            (t / "Original PDFs" / f"{sha(pdf)}.pdf").write_bytes(pdf)
        ext = {"volume": "123", "folio": "45", "owners": ["ALICE EXAMPLE", "BOB SAMPLE"], "spis": ["1\\PS111111"], "owner_entity_type": "unknown", "tenure": "freehold_fee_simple"}
        rows = [
            (sha(self.pdf1), {"filename": "a.pdf", "uploaded_at": "2026-11-01T00:00:00+00:00", "text": "x", "extracted": ext, "status": "active",
                              "review": {"owners": ["ALICE EXAMPLE", "BOB SAMPLE"], "link_method": "automatic", "bindings": [{"prop_pfi": "100", "spi": "1\\PS111111"}]}}),
            (sha(self.pdf2), {"filename": "b.pdf", "uploaded_at": "2026-11-02T00:00:00+00:00", "text": "x", "extracted": {**ext, "owners": ["ALICE EXAMPLE"]}, "status": "active",
                              "review": {"owners": ["BOB SAMPLE", "ALICE EXAMPLE"], "link_method": "manual", "human_reviewed": True, "bindings": [{"prop_pfi": "200", "spi": "2\\PS111111"}]}}),
            (sha(self.pdf3), {"filename": "c.pdf", "uploaded_at": "2026-11-03T00:00:00+00:00", "text": "", "extracted": {}, "status": "active",
                              "property_assignments": [{"prop_pfi": "300", "owners": ["CAROL INVENTED PTY LTD"], "owners_source": "user_entered"}]}),
        ]
        for i, p in rows:
            db.execute("INSERT INTO titles VALUES (?, ?)", (i, json.dumps(p)))
        db.commit()
        db.close()
        r = self.old / "Landowner research"
        (r / "Attachments" / "100").mkdir(parents=True)
        self.att = b"letter"
        (r / "Attachments" / "100" / sha(self.att)).write_bytes(self.att)
        db = sqlite3.connect(r / "research.sqlite")
        db.execute("CREATE TABLE records (prop_pfi TEXT, payload TEXT)")
        db.execute("CREATE TABLE history (prop_pfi TEXT, revision INTEGER, payload TEXT)")
        db.execute("CREATE TABLE files (prop_pfi TEXT, id TEXT, payload TEXT)")
        db.execute("INSERT INTO records VALUES ('100', ?)", (json.dumps({"status": "To research", "notes": "note one", "links": ["https://example.invalid/a"],
                    "contacts": [{"id": "c1", "name": "D. Fictional", "phone": "0400 000 000", "status": "verified business", "checked": "2026-11-10", "owner_names": ["ALICE EXAMPLE"]}]}),))
        db.execute("INSERT INTO records VALUES ('200', ?)", (json.dumps({"status": "To research", "notes": "note two", "links": ["https://example.invalid/a"]}),))
        db.execute("INSERT INTO records VALUES ('400', ?)", (json.dumps({"status": "To research", "notes": "lonely", "ownership_confirmation": {"owners": ["EVE MADEUP"], "parcel_spis": ["9\\LP1"], "confirmed_at": "2026-11-05"}}),))
        db.execute("INSERT INTO history VALUES ('400', 1, ?)", (json.dumps({"notes": "older", "updated_at": "2026-11-04"}),))
        db.execute("INSERT INTO files VALUES ('100', 'f1', ?)", (json.dumps({"sha256": sha(self.att), "filename": "letter.txt", "bytes": 6, "uploaded_at": "2026-11-06"}),))
        db.commit()
        db.close()
        o = self.old / "Document orders"
        (o / "Plan PDFs").mkdir(parents=True)
        self.plan = b"%PDF-1 plan"
        (o / "Plan PDFs" / f"{sha(self.plan)}.pdf").write_bytes(self.plan)
        db = sqlite3.connect(o / "orders.sqlite")
        db.execute("CREATE TABLE terrain_batches (id TEXT, signature TEXT, project_id TEXT, layout_id TEXT, payload TEXT)")
        db.execute("INSERT INTO terrain_batches VALUES ('b1', 's', 'p1', 'l', ?)", (json.dumps({"product": "plans", "status": "results_imported", "created_at": "2026-11-07", "documents": [{}, {}],
                    "results": [{"plan_id": "x", "sha256": sha(self.plan), "filename": "plan.pdf", "property_ids": ["100"]}]}),))
        db.execute("INSERT INTO terrain_batches VALUES ('b2', 's', 'p9', 'l', ?)", (json.dumps({"product": "titles", "status": "cancelled", "created_at": "2026-11-08"}),))
        db.commit()
        db.close()


class MigrateLandowners(unittest.TestCase):
    def setUp(self):
        self.f = Fixture()

    def tearDown(self):
        self.f.tmp.cleanup()

    def test_dry_run_writes_nothing(self):
        report = m.run(self.f.old, self.f.store, dry=True)
        self.assertEqual(report["titles"], 3)
        self.assertFalse((self.f.store / "titles").exists())
        self.assertFalse((self.f.store / "research").exists())

    def test_copies(self):
        report = m.run(self.f.old, self.f.store)
        self.assertEqual((report["titles"], report["titles_confirmed"], report["titles_names_typed"]), (3, 2, 2))
        t1 = json.loads((self.f.store / "titles" / f"{sha(self.f.pdf1)}.json").read_text())
        self.assertEqual(t1["link"], {"pfis": ["100"], "parcels": ["1\\PS111111"], "method": "parcel", "confirmed": True, "reason": None})
        self.assertEqual((self.f.store / "titles" / f"{sha(self.f.pdf1)}.pdf").read_bytes(), self.f.pdf1)
        t3 = json.loads((self.f.store / "titles" / f"{sha(self.f.pdf3)}.json").read_text())
        self.assertEqual((t3["link"]["pfis"], t3["link"]["confirmed"], t3["owners"], t3["ownersFrom"]), (["300"], False, ["CAROL INVENTED PTY LTD"], "typed"))
        # 100 and 200 have the same owner set (order and wording aside): one research record, both notes kept.
        key = m.research_key(["ALICE EXAMPLE", "BOB SAMPLE"], "100")
        rec = json.loads((self.f.store / "research" / f"{key}.json").read_text())
        self.assertEqual(sorted(rec["pfis"]), ["100", "200"])
        self.assertIn("note one", rec["notes"])
        self.assertIn("note two", rec["notes"])
        self.assertEqual(rec["links"], ["https://example.invalid/a"])
        self.assertEqual(rec["contacts"][0]["status"], "verified business")
        self.assertIn("Related owners", rec["contacts"][0]["note"])
        self.assertEqual(rec["files"][0]["id"], sha(self.f.att))
        self.assertTrue((self.f.store / "research" / "files" / sha(self.f.att)).exists())
        # 400: no title, owner confirmed by other means -> ownership record and research under that owner, old history kept.
        own = json.loads((self.f.store / "ownership" / "400.json").read_text())
        self.assertEqual(own["entries"][0]["owners"], ["EVE MADEUP"])
        key400 = m.research_key(["EVE MADEUP"], "400")
        self.assertEqual(json.loads((self.f.store / "research" / f"{key400}.json").read_text())["revision"], 2)
        self.assertTrue((self.f.store / "research" / "history" / key400 / "1.json").exists())
        # Orders: history only; the unmatched AOI's batch is kept apart; the plan PDF copied.
        ev = json.loads((self.f.store / "orders" / "aoi-x.json").read_text())["events"]
        self.assertEqual([e["kind"] for e in ev], ["legacy-batch"])
        self.assertNotIn("purchased", json.dumps(ev).replace("nothing marked bought", ""))
        self.assertEqual(report["order_batches_unmatched_aoi"], 1)
        self.assertTrue((self.f.store / "plans" / f"{sha(self.f.plan)}.pdf").exists())

    def test_never_replaces_without_force_and_keeps_changed_records(self):
        m.run(self.f.old, self.f.store)
        path = self.f.store / "titles" / f"{sha(self.f.pdf1)}.json"
        changed = json.loads(path.read_text())
        changed["revision"] = 2
        path.write_text(json.dumps(changed))
        again = m.run(self.f.old, self.f.store, force=True)
        self.assertEqual(json.loads(path.read_text())["revision"], 2)
        self.assertGreater(again["files"]["kept"], 0)
        self.assertGreater(again["files"]["replaced"], 0)

    def test_same_keys_as_the_app(self):
        self.assertEqual(m.spi_key(" 04/ps0542843a "), "04\\PS542843A")
        self.assertEqual(m.spi_key("2\\TP7777B"), "2\\TP7777")
        self.assertEqual(m.owner_set_key(["b  b", "A A"]), "A A | B B")


if __name__ == "__main__":
    unittest.main()
