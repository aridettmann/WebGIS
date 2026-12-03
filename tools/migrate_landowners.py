"""Copy the old app's landowner work into the new shared folder (docs/aoi-model.md, "Landowners (as built)").

Reads (read only; work on COPIES of the old app's `User projects` folders):
  <old>/Titles/titles.sqlite + Titles/Original PDFs/<sha256>.pdf      title library
  <old>/Landowner research/research.sqlite + Attachments/<pfi>/<sha>  research, contacts, owner confirmations
  <old>/Document orders/orders.sqlite + Plan PDFs/<sha256>.pdf        order batches (history only) and plans
Writes into <shared> (sharedDataDir):
  titles/<sha>.pdf + .json, ownership/<pfi>.json, research/<key>.json (+ history/<key>/<n>.json, files/<sha>),
  orders/<aoiId>.json (old batches as history events), plans/<sha>.pdf + .json

    python tools/migrate_landowners.py --old <copy of User projects> --store <shared> --dry-run
    python tools/migrate_landowners.py --old <copy of User projects> --store <shared>          # first run
    python tools/migrate_landowners.py --old ... --store ... --force                           # replace untouched migrated records

Rules: copies only, never a change to the old files. Owner names corrected or reviewed in the old app win over the
names read from the PDF. Old order batches become history only: nothing is marked reserved or purchased. Research is
kept per owner (owner set from the migrated titles, else the old owner confirmation); records of several properties
with the same owner are combined into one, each note headed by its property. An existing record is never replaced
unless --force and it is a migrated record nobody has changed since (revision 1, or the migration's own revision).
Prints counts only: no names, notes, contacts or title numbers. No network access.
"""
import argparse
import hashlib
import json
import re
import shutil
import sqlite3
import sys
from datetime import datetime, timezone
from pathlib import Path

OLD_BY = "old app"
STATUSES = ("To research", "Contacted", "In discussion", "Not interested", "Done")
CONTACT_STATUSES = {"verified business", "unverified lead", "possibly outdated", "appointed representative"}
TYPES = {"individual", "company", "crown", "public_authority", "other", "mixed", "unknown"}
TENURES = {"freehold_fee_simple", "crown_land", "crown_lease", "leasehold", "other", "unknown"}
COOWN = {"sole", "joint_tenants", "tenants_in_common", "other", "unknown"}
REGS = {"torrens", "general_law", "crown_folio", "other", "unknown"}


def ro(path):
    return sqlite3.connect(Path(path).resolve().as_uri() + "?mode=ro", uri=True)


def rows(path, sql):
    """Every row of a query, the database closed again (read only)."""
    db = ro(path)
    try:
        return db.execute(sql).fetchall()
    finally:
        db.close()


def clean(v):
    return re.sub(r"\s+", " ", str(v or "").replace("�", " ")).strip()


def clean_owners(names):
    out, seen = [], set()
    for n in names or []:
        n = clean(n)[:250]
        if n and n.upper() not in seen:
            seen.add(n.upper())
            out.append(n)
    return out[:20]


def component(v):
    m = re.fullmatch(r"0*(\d+)([A-Z]?)", str(v or "").upper())
    return f"{int(m.group(1))}{m.group(2)}" if m else str(v or "").upper()


def spi_key(v):
    """Same as @webgis/geometry/titles spiKey."""
    v = re.sub(r"\s+", "", str(v or "").upper()).replace("/", "\\")
    c = re.fullmatch(r"([^\\~]+)(?:~([^\\]+))?\\PP(0*\d+)", v)
    if c:
        return component(c.group(1)) + (f"~{component(c.group(2))}" if c.group(2) else "") + f"\\PP{int(c.group(3))}"
    m = re.fullmatch(r"([^\\]+)\\(TP|LP|PS|RP)(0*\d+)([A-Z]?)", v)
    if not m:
        return v
    return f"{m.group(1)}\\{m.group(2)}{int(m.group(3))}{'' if m.group(2) == 'TP' else m.group(4)}"


def owner_set_key(names):
    return " | ".join(sorted({clean(n).upper() for n in names if clean(n)}))


def research_key(owners, pfi):
    if owners:
        return "own-" + hashlib.sha256(owner_set_key(owners).encode("utf-8")).hexdigest()[:16]
    return f"prop-{pfi}"


def pfi_of(v):
    s = str(v or "").strip().lstrip("0")
    return s if re.fullmatch(r"\d{1,12}", s) else None


def stamp(v):
    return str(v or "")[:40] or datetime.now(timezone.utc).isoformat(timespec="seconds")


# ---------------------------------------------------------------------------------------------
# Titles.
# ---------------------------------------------------------------------------------------------
def convert_title(row, pdf_bytes):
    """(new record, stats) for one old title payload."""
    e = row.get("extracted") or {}
    review = row.get("review") or None
    assignments = row.get("property_assignments") or []
    ev = e.get("classification_evidence") or {}
    extracted = {
        "readable": bool(clean(row.get("text")) or e.get("volume") or e.get("owners")),
        "volume": clean(e.get("volume")),
        "folio": clean(e.get("folio")),
        "produced": clean(e.get("produced")),
        "landDescription": clean(e.get("land_description")),
        "spis": [clean(s) for s in (e.get("spis") or []) if clean(s)],
        "owners": clean_owners(e.get("owners")),
        "address": clean(e.get("address")),
        "ownerType": e.get("owner_entity_type") if e.get("owner_entity_type") in TYPES else "unknown",
        "tenure": e.get("tenure") if e.get("tenure") in TENURES else "unknown",
        "coOwnership": e.get("co_ownership") if e.get("co_ownership") in COOWN else "unknown",
        "registration": e.get("registration_form") if e.get("registration_form") in REGS else "unknown",
        "evidence": {"ownerType": ev.get("owner_entity_type") or [], **({"tenure": ev["tenure"]} if ev.get("tenure") else {}),
                     **({"coOwnership": ev["co_ownership"]} if ev.get("co_ownership") else {}),
                     **({"registration": ev["registration_form"]} if ev.get("registration_form") else {})},
        "matchingNote": clean(e.get("matching_note")),
        "parcelReferenceComplete": e.get("parcel_reference_complete") is not False,
    }
    owners, owners_from = extracted["owners"], "title"
    if review and clean_owners(review.get("owners")):
        owners = clean_owners(review.get("owners"))
        if review.get("human_reviewed") or review.get("link_method") == "manual":
            owners_from = "typed" if owners != extracted["owners"] else "title"
    elif assignments:
        typed = [a for a in assignments if a.get("owners_source") == "user_entered" and clean_owners(a.get("owners"))]
        if typed:
            owners, owners_from = clean_owners(typed[0]["owners"]), "typed"
    method = (review or {}).get("link_method") or "none"
    bindings = (review or {}).get("bindings") or []
    if bindings:
        pfis = list(dict.fromkeys(p for p in (pfi_of(b.get("prop_pfi")) for b in bindings) if p))
        parcels = list(dict.fromkeys(spi_key(b.get("spi")) for b in bindings if clean(b.get("spi"))))
        link = {"pfis": pfis, "parcels": parcels, "method": "parcel", "confirmed": True, "reason": None}
    elif assignments:
        pfis = list(dict.fromkeys(p for p in (pfi_of(a.get("prop_pfi")) for a in assignments) if p))
        link = {"pfis": pfis, "parcels": [], "method": "chosen", "confirmed": False,
                "reason": "Owner from upload, parcel not confirmed: filed under this property in the old app."}
    else:
        link = {"pfis": [], "parcels": [], "method": "none", "confirmed": False,
                "reason": "Not filed under a property in the old app: choose its property."}
    binned = {"by": OLD_BY, "at": stamp(row.get("binned_at"))} if row.get("status") == "binned" or (row.get("binned_at") and not row.get("restored_at")) else None
    at = stamp(row.get("uploaded_at"))
    rec = {
        "id": row["id"], "kind": "title", "filename": clean(row.get("filename"))[:150] or "title.pdf",
        "bytes": len(pdf_bytes) if pdf_bytes is not None else 0, "pages": int(row.get("pages") or 0),
        "uploadedBy": OLD_BY, "uploadedAt": at, "extracted": extracted, "owners": owners, "ownersFrom": owners_from,
        "link": link, "binned": binned, "revision": 1, "updatedBy": OLD_BY, "updatedAt": at,
        "migratedFrom": {"app": "v6.12", "linkMethod": method, "oldRevision": row.get("revision")}, "history": [],
    }
    return rec, {"method": method, "linked": bool(link["pfis"]), "confirmed": link["confirmed"], "binned": bool(binned),
                 "multi_owner": len(owners) > 1, "typed": owners_from == "typed"}


# ---------------------------------------------------------------------------------------------
# Research.
# ---------------------------------------------------------------------------------------------
def convert_contact(c):
    note = clean(c.get("notes"))
    related = clean_owners(c.get("owner_names") if isinstance(c.get("owner_names"), list) else [c.get("owner_names")])
    if related:
        note = (f"Related owners: {'; '.join(related)}. " + note).strip()
    cid = str(c.get("id") or "")
    return {
        "id": cid if re.fullmatch(r"[a-z0-9-]{1,40}", cid) else "ct-" + hashlib.sha256(json.dumps(c, sort_keys=True).encode()).hexdigest()[:10],
        "name": clean(c.get("name"))[:200], "business": clean(c.get("business"))[:200], "phone": clean(c.get("phone"))[:60],
        "email": clean(c.get("email"))[:200], "status": c.get("status") if c.get("status") in CONTACT_STATUSES else "unverified lead",
        "source": clean(c.get("source_url"))[:500], "checked": str(c.get("checked") or "")[:10] if re.match(r"\d{4}-\d{2}-\d{2}", str(c.get("checked") or "")) else "",
        "note": note[:2000],
    }


def research_body(old, files):
    return {
        "status": old.get("status") if old.get("status") in STATUSES else "To research",
        "reportedOwner": clean(old.get("reported_owner"))[:500],
        "notes": str(old.get("notes") or "")[:50000],
        "links": [clean(l)[:1000] for l in (old.get("links") or []) if clean(l)][:100],
        "contacts": [convert_contact(c) for c in (old.get("contacts") or []) if isinstance(c, dict)][:100],
        "files": files,
    }


def combine(parts):
    """One owner's research from several properties' records: notes headed by property, the rest united."""
    if len(parts) == 1:
        return parts[0][1]
    notes, links, contacts, files, statuses, reported = [], [], [], [], set(), []
    for pfi, body in parts:
        if body["notes"].strip():
            notes.append(f"From property {pfi} (old app):\n{body['notes'].strip()}")
        links += [l for l in body["links"] if l not in links]
        contacts += [c for c in body["contacts"] if c["id"] not in {x["id"] for x in contacts}]
        files += [f for f in body["files"] if f["id"] not in {x["id"] for x in files}]
        statuses.add(body["status"])
        if body["reportedOwner"] and body["reportedOwner"] not in reported:
            reported.append(body["reportedOwner"])
    return {"status": statuses.pop() if len(statuses) == 1 else "To research", "reportedOwner": "; ".join(reported)[:500],
            "notes": "\n\n".join(notes)[:50000], "links": links[:100], "contacts": contacts[:100], "files": files}


# ---------------------------------------------------------------------------------------------
# The run.
# ---------------------------------------------------------------------------------------------
class Writer:
    def __init__(self, store, dry, force):
        self.store, self.dry, self.force = Path(store), dry, force
        self.counts = {"written": 0, "kept": 0, "replaced": 0}

    def _replaceable(self, path):
        try:
            rec = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return False
        return bool(rec.get("migratedFrom")) and rec.get("revision") == rec.get("migratedFrom", {}).get("revision", 1)

    def json(self, rel, value):
        path = self.store / rel
        if path.exists():
            if not (self.force and self._replaceable(path)):
                self.counts["kept"] += 1
                return False
            self.counts["replaced"] += 1
        else:
            self.counts["written"] += 1
        if not self.dry:
            path.parent.mkdir(parents=True, exist_ok=True)
            tmp = path.with_suffix(path.suffix + ".tmp")
            tmp.write_text(json.dumps(value, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
            tmp.replace(path)
        return True

    def blob(self, rel, src):
        path = self.store / rel
        if path.exists():
            return False
        if not self.dry:
            path.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(src, path)
        return True


def aoi_ids_by_project(store):
    out = {}
    for f in (Path(store) / "aois").glob("*/aoi.json"):
        try:
            a = json.loads(f.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        pid = (a.get("legacy") or {}).get("projectId")
        if pid:
            out[str(pid)] = a["id"]
    return out


def run(old, store, dry=False, force=False):
    old, store = Path(old), Path(store)
    w = Writer(store, dry, force)
    report = {"titles": 0, "title_pdfs": 0, "titles_missing_pdf": 0, "link_methods": {}, "titles_linked": 0, "titles_confirmed": 0,
              "titles_unfiled": 0, "titles_binned": 0, "titles_multi_owner": 0, "titles_names_typed": 0,
              "research_records": 0, "research_keys_owner": 0, "research_keys_property": 0, "research_combined": 0,
              "research_history": 0, "attachments": 0, "attachments_missing": 0, "contacts": 0,
              "research_unfiled": 0, "research_history_kept_apart": 0, "confirmations": 0, "order_batches": 0, "order_batches_unmatched_aoi": 0, "plan_pdfs": 0}
    # Titles.
    pfi_owners = {}
    tdb = old / "Titles" / "titles.sqlite"
    if tdb.exists():
        for tid, payload in rows(tdb, "SELECT id, payload FROM titles"):
            row = json.loads(payload)
            row["id"] = tid
            if not re.fullmatch(r"[a-f0-9]{64}", tid):
                continue
            pdf = old / "Titles" / "Original PDFs" / f"{tid}.pdf"
            data = pdf.read_bytes() if pdf.exists() else None
            rec, st = convert_title(row, data)
            report["titles"] += 1
            report["link_methods"][st["method"]] = report["link_methods"].get(st["method"], 0) + 1
            report["titles_linked"] += st["linked"]
            report["titles_confirmed"] += st["confirmed"]
            report["titles_unfiled"] += not st["linked"]
            report["titles_binned"] += st["binned"]
            report["titles_multi_owner"] += st["multi_owner"]
            report["titles_names_typed"] += st["typed"]
            if data is None:
                report["titles_missing_pdf"] += 1
                continue
            report["title_pdfs"] += w.blob(f"titles/{tid}.pdf", pdf) or 0
            w.json(f"titles/{tid}.json", rec)
            if not rec["binned"]:
                for p in rec["link"]["pfis"]:
                    pfi_owners.setdefault(p, set()).add(tuple(rec["owners"]))
    # Research, confirmations and attachments.
    rdb = old / "Landowner research" / "research.sqlite"
    groups = {}
    if rdb.exists():
        files = {}
        for pfi, fid, payload in rows(rdb, "SELECT prop_pfi, id, payload FROM files"):
            f = json.loads(payload)
            sha = str(f.get("sha256") or "")
            src = old / "Landowner research" / "Attachments" / str(pfi) / sha
            if not re.fullmatch(r"[a-f0-9]{64}", sha) or not src.exists():
                report["attachments_missing"] += 1
                continue
            w.blob(f"research/files/{sha}", src)
            report["attachments"] += 1
            files.setdefault(pfi_of(pfi), []).append({"id": sha, "filename": clean(f.get("filename"))[:150] or "file", "bytes": int(f.get("bytes") or src.stat().st_size),
                                                     "uploadedBy": OLD_BY, "uploadedAt": stamp(f.get("uploaded_at")), "binned": False})
        history = {}
        for pfi, rev, payload in rows(rdb, "SELECT prop_pfi, revision, payload FROM history ORDER BY revision"):
            history.setdefault(pfi_of(pfi), []).append(json.loads(payload))
        for pfi_raw, payload in rows(rdb, "SELECT prop_pfi, payload FROM records"):
            pfi = pfi_of(pfi_raw)
            if not pfi:
                # A record not tied to a real property (e.g. PFI "0"): kept under prop-0 so nothing is lost.
                if str(pfi_raw or "").strip().strip("0") == "":
                    pfi = "0"
                    report["research_unfiled"] += 1
                else:
                    continue
            old_rec = json.loads(payload)
            report["research_records"] += 1
            report["contacts"] += len(old_rec.get("contacts") or [])
            conf = old_rec.get("ownership_confirmation") or None
            if conf and clean_owners(conf.get("owners")):
                report["confirmations"] += 1
                w.json(f"ownership/{pfi}.json", {"pfi": pfi, "entries": [{
                    "id": "oc-" + hashlib.sha256(f"{pfi}{conf.get('confirmed_at')}".encode()).hexdigest()[:10],
                    "owners": clean_owners(conf.get("owners")), "parcels": [clean(s) for s in (conf.get("parcel_spis") or [])][:200],
                    "by": OLD_BY, "at": stamp(conf.get("confirmed_at")), "note": clean(conf.get("source_note"))[:1000]}],
                    "revision": 1, "history": [], "migratedFrom": {"app": "v6.12", "revision": 1}})
            sets = pfi_owners.get(pfi, set())
            owners = list(next(iter(sets))) if len(sets) == 1 else (clean_owners(conf.get("owners")) if conf and not sets else [])
            key = research_key(owners, pfi)
            groups.setdefault(key, {"owners": owners, "parts": [], "history": []})
            groups[key]["parts"].append((pfi, research_body(old_rec, files.get(pfi, []))))
            groups[key]["history"].append((pfi, history.get(pfi, [])))
            groups[key]["updated"] = max(groups[key].get("updated", ""), str(old_rec.get("updated_at") or ""))
    for key, g in groups.items():
        report["research_keys_owner" if key.startswith("own-") else "research_keys_property"] += 1
        merged = len(g["parts"]) > 1
        report["research_combined"] += merged
        revisions = []
        if not merged:
            for h in g["history"][0][1]:
                revisions.append(h)
        else:
            # Several properties' records combined: their old revisions are kept beside the record (not restorable as
            # a whole, since each held one property's notes only).
            for pfi, hs in g["history"]:
                for i, h in enumerate(hs, 1):
                    w.json(f"research/history/{key}/legacy-{pfi}-{i}.json", {"key": key, "pfis": [pfi], **research_body(h, []), "revision": i, "updatedBy": OLD_BY, "updatedAt": stamp(h.get("updated_at"))})
                    report["research_history_kept_apart"] += 1
        n = 0
        for h in revisions:
            n += 1
            pfi = g["parts"][0][0]
            hist = {"key": key, "owners": g["owners"], "pfis": [pfi], **research_body(h, []), "revision": n, "updatedBy": OLD_BY, "updatedAt": stamp(h.get("updated_at"))}
            w.json(f"research/history/{key}/{n}.json", hist)
            report["research_history"] += 1
        body = combine(g["parts"])
        rec = {"key": key, "owners": g["owners"], "pfis": [p for p, _ in g["parts"]], **body, "revision": n + 1, "updatedBy": OLD_BY,
               "updatedAt": stamp(g.get("updated")), "migratedFrom": {"app": "v6.12", "properties": len(g["parts"]), "revision": n + 1}}
        w.json(f"research/{key}.json", rec)
    # Orders (history only) and plan PDFs.
    odb = old / "Document orders" / "orders.sqlite"
    if odb.exists():
        by_project = aoi_ids_by_project(store)
        events = {}
        for bid, _sig, project_id, _layout, payload in rows(odb, "SELECT id, signature, project_id, layout_id, payload FROM terrain_batches"):
            b = json.loads(payload)
            report["order_batches"] += 1
            aoi = by_project.get(str(project_id))
            if not aoi:
                report["order_batches_unmatched_aoi"] += 1
                aoi = "legacy-unmatched"
            events.setdefault(aoi, []).append({
                "at": stamp(b.get("created_at") or b.get("updated_at")), "by": OLD_BY, "kind": "legacy-batch",
                "properties": int(b.get("property_count") or 0), "parcels": int(b.get("parcel_count") or b.get("selected_parcel_count") or 0),
                "titleRows": len(b.get("documents") or []), "notIncluded": len(b.get("issues") or []),
                "note": f"{b.get('product') or 'documents'}: old status '{b.get('status')}' (history only; nothing marked bought here)"})
            for r in b.get("results") or []:
                sha = str(r.get("sha256") or "")
                src = old / "Document orders" / "Plan PDFs" / f"{sha}.pdf"
                if r.get("plan_id") is not None and re.fullmatch(r"[a-f0-9]{64}", sha) and src.exists():
                    if w.blob(f"plans/{sha}.pdf", src):
                        report["plan_pdfs"] += 1
                    w.json(f"plans/{sha}.json", {"id": sha, "kind": "plan", "filename": clean(r.get("filename"))[:150] or "plan.pdf",
                                                  "pfis": [p for p in (pfi_of(x) for x in (r.get("property_ids") or [])) if p],
                                                  "uploadedBy": OLD_BY, "uploadedAt": stamp(b.get("updated_at")), "revision": 1,
                                                  "migratedFrom": {"app": "v6.12", "revision": 1}})
        for aoi, evs in events.items():
            path = store / "orders" / f"{aoi}.json"
            existing = json.loads(path.read_text(encoding="utf-8")).get("events", []) if path.exists() else []
            keep = [e for e in existing if e.get("kind") != "legacy-batch"]
            value = {"aoiId": aoi, "events": sorted(keep + evs, key=lambda e: e["at"], reverse=True)}
            if not dry:
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(json.dumps(value, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
            w.counts["written"] += 1
    report["files"] = w.counts
    return report


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--old", required=True, help="a COPY of the old app's User projects folder")
    p.add_argument("--store", required=True, help="the shared data folder (sharedDataDir)")
    p.add_argument("--dry-run", action="store_true")
    p.add_argument("--force", action="store_true", help="replace migrated records nobody has changed since")
    a = p.parse_args(argv)
    if not (Path(a.store) / "aois").exists():
        sys.exit("The store has no aois folder: point --store at the shared data folder.")
    report = run(a.old, a.store, a.dry_run, a.force)
    print(json.dumps({"dryRun": a.dry_run, **report}, indent=1))


if __name__ == "__main__":
    main()
