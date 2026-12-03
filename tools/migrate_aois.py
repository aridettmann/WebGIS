"""Migrate the old v6.12 app's saved AOIs into the new AOI store, as copies.

Contract: docs/aoi-model.md. Spec: docs/spec/02-aoi-layout-dwellings.md.

    python tools/migrate_aois.py                       # first run: refuses if the store is not empty
    python tools/migrate_aois.py --force               # replace only migrated, untouched AOIs
    python tools/migrate_aois.py --dry-run --report <file>

Inputs (read only; work on COPIES, never on the live OneDrive files):
  --old-db       copy of v6.12 `User projects/projects.sqlite` (default web-gis-data/work/migration/projects.sqlite)
  --archive-db   copy of `User projects/AOI archive/archive.sqlite` (default …/work/migration/archive/archive.sqlite)
  --land-index   web-gis-data/index/land.sqlite (build it first with build_land_index.py)
  --dwelling-index web-gis-data/index/dwellings.sqlite (build it first with build_dwelling_index.py)
Output:
  --store        <sharedDataDir>/aois (from webgis.config.json)
  --report       docs/data/aoi-migration-report.md (no personal details)

Runs under QGIS's Python (GDAL `osgeo`); started with ordinary `python` it re-starts itself
there. No network access. Prints only names, ids and areas (payloads hold personal data).
"""
import argparse
import hashlib
import json
import sqlite3
import sys
import tempfile
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from qgis_python import ensure_osgeo  # noqa: E402
import aoi_migration_core as core  # noqa: E402
import aoi_migration_dwellings as dwell  # noqa: E402
import aoi_migration_turbines as turb  # noqa: E402
import aoi_migration_wetlands as wetl  # noqa: E402
import aoi_migration_grid as grid_mig  # noqa: E402
import aoi_migration_nextsteps as next_mig  # noqa: E402

REPO = Path(__file__).resolve().parent.parent


def config():
    try:
        return json.loads((REPO / "webgis.config.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def parse_args(argv):
    cfg = config()
    data = Path(cfg.get("sharedDataDir", r"C:\Users\ari.dettmann_bec\code\web-gis-data\shared")).parent
    work = data / "work" / "migration"
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--old-db", default=str(work / "projects.sqlite"))
    p.add_argument("--archive-db", default=str(work / "archive" / "archive.sqlite"))
    p.add_argument("--land-index", default=cfg.get("landIndexPath", str(data / "index" / "land.sqlite")))
    p.add_argument("--dwelling-index", default=cfg.get("dwellingIndexPath", str(data / "index" / "dwellings.sqlite")),
                   help="dwelling candidate index (touched old dwellings are compared with their candidates)")
    p.add_argument("--land-rules-index", default=cfg.get("landRulesIndexPath", str(data / "index" / "land-rules.sqlite")),
                   help="land rules index (checked old wetlands are matched to its wetlands by shape)")
    p.add_argument("--store", default=str(Path(cfg.get("sharedDataDir", str(data / "shared"))) / "aois"))
    p.add_argument("--report", default=str(REPO / "docs" / "data" / "aoi-migration-report.md"))
    p.add_argument("--force", action="store_true", help="replace AOIs that are still untouched migrated copies")
    p.add_argument("--dry-run", action="store_true", help="convert and report, write nothing to the store")
    return p.parse_args(argv)


def now_iso():
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def iso(value):
    """Old timestamps ('2026-11-12T04:17:53+00:00', with or without microseconds) -> '…Z'."""
    if not value:
        return None
    try:
        dt = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return str(value)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def pfi_of(props):
    value = (props or {}).get("prop_pfi") or (props or {}).get("property_pfi")
    return str(value).strip() if value not in (None, "") else None


# ---------------------------------------------------------------------------
# Layout -> pieces + derived
# ---------------------------------------------------------------------------
class Converter:
    def __init__(self, index):
        from aoi_migration_geom import LandIndex  # noqa: F401
        import aoi_migration_geom as geom
        self.geom = geom
        self.index = index
        self._cache = {}

    def _shape(self, geometry):
        """(lon/lat geometry dict to store, metric geometry, was_invalid)."""
        key = hashlib.sha256(json.dumps(geometry, sort_keys=True).encode()).hexdigest()
        if key not in self._cache:
            g = self.geom.from_geojson(geometry)
            fixed, invalid = self.geom.make_valid(g)
            stored = self.geom.export_valid(fixed) if invalid else geometry
            self._cache[key] = (stored, self.geom.to_mga(fixed), invalid)
        return self._cache[key]

    def property_piece(self, feature_geometry, pfi, used, origin_note=None):
        """Return (piece, metric geometry, issue or None)."""
        stored, metric, invalid = self._shape(feature_geometry)
        if pfi and pfi not in used:
            index_m = self.index.get_mga(pfi)
            if index_m is not None:
                ok, diff, overlap = self.geom.shapes_match(metric, index_m)
                if ok:
                    used.add(pfi)
                    return {"kind": "property", "pfi": pfi}, index_m, None
                reason = f"saved shape differs from the land index (area {diff * 100:.2f}% off, overlap {overlap * 100:.1f}%)"
                issue = ("shape-differs", pfi, diff, overlap)
            else:
                reason = "PFI not in the land index"
                issue = ("missing", pfi)
        elif pfi:
            reason = "PFI listed twice in the old layout"
            issue = ("duplicate", pfi)
        else:
            reason = origin_note or "old record without a property PFI"
            issue = ("no-pfi", None)
        if pfi:
            used.add(pfi)
        piece = {"kind": "shape", "id": None, "geometry": stored, "origin": "legacy-property"}
        if pfi:
            piece["pfi"] = pfi
        piece["note"] = "Old saved property shape kept: " + reason + (" (shape repaired: was invalid)" if invalid else "") + "."
        return piece, metric, issue

    def convert(self, layout, variation_id):
        g = self.geom
        stats = Counter()
        issues = []
        layers = layout.get("layers") or {}

        # Boundary: the old saved one, made valid only if invalid.
        bfeats = [f for f in (layers.get("boundary") or {}).get("features", []) if f.get("geometry")]
        repair = None
        if not bfeats:
            boundary_geojson = {"type": "MultiPolygon", "coordinates": []}
            boundary_m = g.polygonal(None)
            old_area = 0.0
        else:
            if len(bfeats) == 1:
                raw = bfeats[0]["geometry"]
                rg = g.from_geojson(raw)
            else:
                raw = None
                rg = g.union_all([g.from_geojson(f["geometry"]) for f in bfeats])
                repair = {"note": f"{len(bfeats)} boundary features merged"}
            old_area = g.to_mga(rg).GetArea() / 10000.0
            fixed, invalid = g.make_valid(rg)
            if invalid or raw is None:
                boundary_geojson = g.export_valid(fixed)
                new_area = g.to_mga(fixed).GetArea() / 10000.0
                if invalid:
                    repair = {"note": "invalid boundary repaired (MakeValid, polygon parts kept)",
                              "oldAreaHa": old_area, "newAreaHa": new_area,
                              "reason": _invalid_reason(rg)}
            else:
                boundary_geojson = raw
            boundary_m = g.to_mga(g.from_geojson(boundary_geojson))
            if not boundary_m.IsValid():
                issues.append("boundary is valid in lon/lat but not after projection to EPSG:7855")
                boundary_m = g.make_valid(boundary_m)[0]
        area_ha = boundary_m.GetArea() / 10000.0

        pieces, metrics = [], []
        used = set()
        missing, differs = [], []
        feats = (layers.get("properties") or {}).get("features", [])
        listed_pfis = {pfi_of(f.get("properties")) for f in feats} - {None}
        for f in feats:
            if not f.get("geometry"):
                stats["property-without-geometry"] += 1
                continue
            props = f.get("properties") or {}
            pfi = pfi_of(props)
            note = None
            if not pfi and props.get("parcel_pfi"):
                note = f"old parcel record (parcel PFI {props.get('parcel_pfi')}); parent property not recorded"
            piece, m, issue = self.property_piece(f["geometry"], pfi, used, note)
            _record(issue, missing, differs, stats)
            pieces.append(piece); metrics.append(m)

        inputs = layout.get("aoi_inputs") or {}
        seen_inputs = set()
        for e in inputs.get("entries", []):
            if not e.get("geometry"):
                stats["input-without-geometry"] += 1
                continue
            kind = e.get("kind")
            fid = str(e.get("feature_id") or "")
            if kind == "drawing":
                stored, m, invalid = self._shape(e["geometry"])
                when = (iso(e.get("added_at")) or "")[:10]
                piece = {"kind": "shape", "id": None, "geometry": stored, "origin": "drawn",
                         "note": "Drawn in the old app" + (f" on {when}" if when else "") +
                                 (" (shape repaired: was invalid)" if invalid else "") + "."}
                pieces.append(piece); metrics.append(m)
                stats["drawn"] += 1
                continue
            sf_props = (e.get("source_feature") or {}).get("properties") or {}
            pfi = pfi_of(sf_props)
            if pfi:
                if pfi in listed_pfis:
                    stats["input-already-listed"] += 1  # same land is in the property list
                    continue
                piece, m, issue = self.property_piece(e["geometry"], pfi, used)
                _record(issue, missing, differs, stats)
                pieces.append(piece); metrics.append(m)
                continue
            ghash = hashlib.sha256(json.dumps(e["geometry"], sort_keys=True).encode()).hexdigest()
            if ghash in seen_inputs:
                stats["duplicate-input-skipped"] += 1  # same old input recorded twice
                continue
            seen_inputs.add(ghash)
            stored, m, invalid = self._shape(e["geometry"])
            if m.IsEmpty() or m.GetArea() < g.SLIVER_M2:
                stats["empty-input-dropped"] += 1
                issues.append(f"old input {fid or kind} has no area ({m.GetArea():.3f} m2); not kept as a piece")
                continue
            if fid.startswith("parcel-parent-residual:"):
                note = ("Old app 'Other AOI land' (parcel/property boundary difference) beside property "
                        + fid.split(":", 1)[1])
            else:
                note = f"Old app land input from layer {e.get('source')} ({e.get('source_name') or 'unnamed'})"
            piece = {"kind": "shape", "id": None, "geometry": stored, "origin": "legacy-residual",
                     "note": note + (" (shape repaired: was invalid)" if invalid else "") + "."}
            pieces.append(piece); metrics.append(m)
            stats["old-other-land-input"] += 1

        # Recorded gap-join bridges are derived land (re-made by the gap setting), not residual.
        bridges_m = g.polygonal(None)
        bridge_ha = 0.0
        gap = layout.get("aoi_gap_join") or {}
        if gap.get("added_geometry"):
            bridges_m = g.make_valid(g.to_mga(g.from_geojson(gap["added_geometry"])))[0]
            bridge_ha = bridges_m.Intersection(boundary_m).GetArea() / 10000.0 if not boundary_m.IsEmpty() else 0.0

        covered = g.union_all(metrics)
        explained = g.union_all([covered, bridges_m]) if not bridges_m.IsEmpty() else covered
        residual_ha = sliver_m2 = outside_ha = 0.0
        if not boundary_m.IsEmpty():
            residual, sliver_m2 = g.split_slivers(boundary_m.Difference(explained))
            residual_ha = residual.GetArea() / 10000.0
            outside, _ = g.split_slivers(covered.Difference(boundary_m))
            outside_ha = outside.GetArea() / 10000.0
            if not residual.IsEmpty():
                pieces.append({"kind": "shape", "id": None, "geometry": g.export_valid(g.to_lonlat(residual)),
                               "origin": "legacy-residual",
                               "note": f"Land inside the old saved boundary not explained by the listed properties or "
                                       f"inputs ({residual_ha:.2f} ha). Kept for review."})

        for i, piece in enumerate(pieces):
            if piece["kind"] == "shape":
                piece["id"] = core.shape_id(variation_id, i, piece["origin"], piece.get("pfi", ""),
                                            hashlib.sha256(json.dumps(piece["geometry"], sort_keys=True).encode()).hexdigest())
        real = {p["pfi"] for p in pieces if p.get("pfi")}
        other = any(p["kind"] == "shape" and not p.get("pfi") for p in pieces)
        derived = {"by": core.DERIVED_BY, "boundary": boundary_geojson, "areaHa": round(area_ha, 4),
                   "propertyCount": len(real), "hasOtherLand": other}
        info = dict(oldAreaHa=old_area, areaHa=area_ha, repair=repair, residualHa=residual_ha,
                    sliverM2=sliver_m2, bridgeHa=bridge_ha, outsideHa=outside_ha, missing=missing,
                    differs=differs, stats=stats, issues=issues,
                    kinds=Counter((p["kind"] if p["kind"] != "shape" else "shape:" + p["origin"]) for p in pieces))
        return pieces, derived, info


def _record(issue, missing, differs, stats):
    if issue is None:
        stats["property"] += 1
    elif issue[0] == "missing":
        missing.append(issue[1]); stats["legacy-property:missing"] += 1
    elif issue[0] == "shape-differs":
        differs.append(issue[1:]); stats["legacy-property:differs"] += 1
    else:
        stats["legacy-property:" + issue[0]] += 1


def _invalid_reason(g):
    try:
        from osgeo import ogr  # noqa: F401
        return g.IsValidReason() if hasattr(g, "IsValidReason") else "invalid"
    except Exception:  # noqa: BLE001
        return "invalid"


# ---------------------------------------------------------------------------
# Old store reading
# ---------------------------------------------------------------------------
def load_old(old_db, archive_db):
    db = sqlite3.connect(f"file:{old_db}?mode=ro", uri=True)
    projects = []
    for pid, name, revision, payload, updated in db.execute(
            "SELECT id, name, revision, payload, updated_at FROM projects"):
        p = json.loads(payload)
        p["_row"] = dict(revision=revision, text=payload, updated_at=updated)
        projects.append(p)
    projects.sort(key=lambda p: (p.get("created_at") or "", p["id"]))
    history = {}
    for pid, rev, label, payload, at in db.execute("SELECT project_id, revision, label, payload, at FROM history"):
        history.setdefault(pid, []).append((rev, label, payload, at))
    ws = db.execute("SELECT payload FROM workspace").fetchone()
    colours = (json.loads(ws[0]).get("layerColours") or {}) if ws else {}
    archived = {}
    if archive_db and Path(archive_db).exists():
        adb = sqlite3.connect(f"file:{archive_db}?mode=ro", uri=True)
        for aid, label, entries, created, restored in adb.execute(
                "SELECT id, label, entries, created_at, restored_at FROM archives"):
            if restored and restored != "None":
                continue
            for e in json.loads(entries):
                archived[(e["kind"], str(e["id"]))] = dict(at=iso(created), archiveId=aid, label=label)
    return projects, history, colours, archived


def is_empty_layout(layout):
    layers = layout.get("layers") or {}
    return not (layers.get("properties") or {}).get("features") and not (layout.get("aoi_inputs") or {}).get("entries")


# ---------------------------------------------------------------------------
# Build one AOI (in memory)
# ---------------------------------------------------------------------------
def build_aoi(group, history, colours, archived, conv, index_version, migrated_at, dwellings=None, wetland_matcher=None):
    aid = core.aoi_id(group["key"])
    variations, legacy_files, legacy_index = [], {}, {"aoiGroupKey": group["key"], "projects": []}
    project_list = [p for entry in group["entries"] for p in entry["projects"]]
    archived_projects = {}
    for entry in group["entries"]:
        for p in entry["projects"]:
            hit = archived.get(("project", p["id"])) or archived.get(entry["identity"])
            if hit:
                archived_projects[p["id"]] = hit

    for entry in group["entries"]:
        for project in entry["projects"]:
            row = project["_row"]
            revs = core.revision_sequence(history.get(project["id"], []), (row["revision"], row["text"], row["updated_at"]))
            latest = revs[-1]["payload"]
            # Every layout ever seen, in latest order first, then any that disappeared.
            seen, layout_ids = set(), []
            for r in [revs[-1]] + revs[:-1]:
                for l in r["payload"].get("layouts", []):
                    if l["id"] not in seen:
                        seen.add(l["id"]); layout_ids.append(l["id"])
            pid8 = project["id"][:8]
            legacy_index["projects"].append({
                "projectId": project["id"], "name": project.get("name"), "family": (project.get("source") or {}).get("family"),
                "activeLayout": latest.get("active_layout"), "archived": archived_projects.get(project["id"]),
                "revisions": [{"revision": r["revision"], "label": r["label"], "at": r["at"]} for r in revs],
                "variations": []})
            for layout_id in layout_ids:
                vid = core.variation_id(project["id"], layout_id)
                first, present = core.layout_presence(revs, layout_id)
                versions = core.split_versions(revs, layout_id)
                last_layout = versions[-1]["layout"]
                name = core.variation_name(latest if present else first["payload"], last_layout)
                binned = None
                why_binned = None
                if not present:
                    binned = {"at": migrated_at, "by": core.MIGRATED_BY}; why_binned = "layout deleted in the old app"
                out_versions = []
                for v in versions:
                    pieces, derived, info = conv.convert(v["layout"], vid)
                    lf = f"legacy/{pid8}/r{v['lastRevision']:04d}.json"
                    legacy_files[lf] = next(r["text"] for r in revs if r["revision"] == v["lastRevision"])
                    data_versions = {"properties": index_version}
                    sections = core.carried_sections(v["layout"])
                    records = []
                    if dwellings is not None:
                        # Touched old dwellings become records; the rest come from the dwelling index.
                        records, info["dwellings"] = dwell.convert_layout(v["layout"], vid, dwellings, iso(v["savedAt"]), iso)
                        if dwellings.version:
                            data_versions["dwellings"] = dwellings.version
                        sections = [x for x in sections if x != "dwellings"]
                    # Turbines, keep-outs, turbine/wind settings and land rules (counts only are reported).
                    turbines, keep_outs, patch, _carried, info["turbines"] = turb.convert_layout(
                        v["layout"], vid, iso(v["savedAt"]), iso)
                    sections = turb.remaining_sections(sections, v["layout"], info["turbines"])
                    settings = core.convert_settings(v["layout"].get("settings"))
                    settings.update(patch)
                    # Wetlands with a decision (counts only are reported; old reviewer names are never copied).
                    # Connection routes and proposed substations (names and positions; counts only reported).
                    routes, substations, grid, info["grid"] = grid_mig.convert_layout(v["layout"], vid)
                    if grid:
                        settings["grid"] = grid
                    if info["grid"]["skipped"] == 0:
                        sections = [x for x in sections if x not in ("routes", "active-route", "route-analysis")]
                    # Next steps and layout notes (counts only reported; old guidance items are not migrated).
                    notes, next_steps, info["next-steps"] = next_mig.convert_layout(v["layout"], vid)
                    sections = [x for x in sections if x not in ("next-steps", "notes")]
                    wetlands = []
                    if wetland_matcher is not None:
                        wetlands, info["wetlands"] = wetl.convert_layout(v["layout"], vid, wetland_matcher, iso(v["savedAt"]), iso)
                        if info["wetlands"]["no-outline"] == 0:
                            sections = [x for x in sections if x != "wetlands"]
                        if info["wetlands"]["old-wetlands"]:
                            # The old app's plain distance for reviewed wetlands, not the constraint row's buffer.
                            plain_m, wetland_only = wetl.plain_setback(v["layout"].get("settings"))
                            rule = settings.setdefault("rules", {}).setdefault("wetlands", {"on": True})
                            rule["m"] = plain_m
                            info["wetlands"]["plain-m"] = plain_m
                            info["wetlands"]["wetland-only-mode"] = wetland_only
                        if getattr(wetland_matcher, "version", None):
                            data_versions["landRules"] = wetland_matcher.version
                    out_versions.append(dict(
                        file={"schema": 1, "aoiId": aid, "variationId": vid, "version": v["version"],
                              "basedOn": v["version"] - 1 if v["version"] > 1 else None,
                              "savedAt": iso(v["savedAt"]), "savedBy": core.MIGRATED_BY, "label": v["label"],
                              "dataVersions": data_versions,
                              "settings": settings,
                              "pieces": pieces, "dwellings": records, "turbines": turbines, "keepOuts": keep_outs,
                              "wetlands": wetlands, "substations": substations, "routes": routes,
                              "notes": notes, "nextSteps": next_steps,
                              "constraints": [],
                              "derived": derived,
                              "carried": {"legacyFile": lf, "sections": sections}},
                        info=info, revs=(v["firstRevision"], v["lastRevision"])))
                variations.append(dict(
                    id=vid, name=name, createdAt=iso(first["at"]), project=project, layoutId=layout_id,
                    binned=binned, whyBinned=why_binned, empty=is_empty_layout(last_layout),
                    versions=out_versions, oldSummary=(last_layout.get("summary") or {})))
                legacy_index["projects"][-1]["variations"].append({
                    "variationId": vid, "layoutId": layout_id, "layoutName": last_layout.get("name"),
                    "versions": [{"version": v["file"]["version"], "revisions": list(v["revs"]),
                                  "legacyFile": v["file"]["carried"]["legacyFile"]} for v in out_versions]})

    # Abandoned / binned. Archived old projects; empty layouts (no properties, no inputs).
    all_archived = all(p["id"] in archived_projects for p in project_list)
    all_empty = all(v["empty"] for v in variations)
    abandoned = None
    abandon_reason = None
    if all_archived:
        at = max(archived_projects[p["id"]]["at"] for p in project_list)
        abandoned = {"at": at, "by": core.MIGRATED_BY}; abandon_reason = "in the old AOI archive"
    elif all_empty:
        abandoned = {"at": migrated_at, "by": core.MIGRATED_BY}; abandon_reason = "empty (no properties or inputs)"
    else:
        for v in variations:
            if v["binned"]:
                continue
            hit = archived_projects.get(v["project"]["id"])
            if hit:
                v["binned"] = {"at": hit["at"], "by": core.MIGRATED_BY}; v["whyBinned"] = "in the old AOI archive"
            elif v["empty"]:
                v["binned"] = {"at": migrated_at, "by": core.MIGRATED_BY}; v["whyBinned"] = "empty (no properties or inputs)"

    primary = next((v for v in variations if not v["binned"] and v["layoutId"] == v["project"].get("active_layout")), None) \
        or next((v for v in variations if not v["binned"]), None) or variations[0]
    single = len(project_list) == 1
    name = project_list[0].get("name") if single else group["label"]
    family = (primary["project"].get("source") or {}).get("family")
    legacy = {"projectId": primary["project"]["id"], "family": family}
    if not single:
        legacy["projectIds"] = [p["id"] for p in project_list]
    identity = {"schema": 1, "id": aid, "name": name,
                "number": int(group["number"]) if group["number"] is not None else None,
                "color": core.old_colour(group["label"], group["key"], colours),
                "createdAt": iso(min(p.get("created_at") or "9999" for p in project_list)),
                "createdBy": core.MIGRATED_BY, "abandoned": abandoned,
                "activeVariationId": primary["id"], "variationOrder": [v["id"] for v in variations],
                "legacy": legacy}
    return dict(id=aid, identity=identity, variations=variations, legacy_files=legacy_files,
                legacy_index=legacy_index, group=group, abandonReason=abandon_reason)


def write_aoi(stage_root, aoi):
    root = Path(stage_root)
    core.write_json_atomic(root / "aoi.json", aoi["identity"])
    for v in aoi["variations"]:
        vdir = root / "variations" / v["id"]
        core.write_json_atomic(vdir / "variation.json", {"id": v["id"], "name": v["name"], "createdAt": v["createdAt"],
                                                         "createdBy": core.MIGRATED_BY, "binned": v["binned"]})
        for ver in v["versions"]:
            core.write_json_exclusive(vdir / "versions" / f"{ver['file']['version']:04d}.json", ver["file"])
    for rel, text in aoi["legacy_files"].items():
        path = root / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    core.write_json_atomic(root / "legacy" / "index.json", aoi["legacy_index"])


# ---------------------------------------------------------------------------
# Verification (re-reads the written store)
# ---------------------------------------------------------------------------
def verify_store(store, aois, geom):
    problems = []
    ids = set()
    for aoi in aois:
        d = Path(store) / aoi["id"]
        if not d.exists():
            continue
        ident = json.loads((d / "aoi.json").read_text(encoding="utf-8"))
        for i in [ident["id"], *ident["variationOrder"]]:
            if i in ids:
                problems.append(f"duplicate id {i}")
            ids.add(i)
            if not all(c.islower() or c.isdigit() or c == "-" for c in i):
                problems.append(f"bad id {i}")
        for v in aoi["variations"]:
            vdir = d / "variations" / v["id"]
            json.loads((vdir / "variation.json").read_text(encoding="utf-8"))
            files = sorted((vdir / "versions").glob("*.json"))
            if len(files) != len(v["versions"]):
                problems.append(f"{aoi['id']}/{v['id']}: {len(files)} version files, expected {len(v['versions'])}")
            for f in files:
                data = json.loads(f.read_text(encoding="utf-8"))
                b = data["derived"]["boundary"]
                if b.get("coordinates"):
                    g = geom.from_geojson(b)
                    if not g.IsValid():
                        problems.append(f"{f}: boundary not valid")
                    if not geom.to_mga(g).IsValid():
                        problems.append(f"{f}: boundary not valid in EPSG:7855")
                piece_ids = set()   # unique within a version; an unchanged piece keeps its id across versions
                for p in data["pieces"]:
                    if p["kind"] == "shape":
                        if p["id"] in piece_ids or p["id"] in ids:
                            problems.append(f"duplicate piece id {p['id']} in {f.name}")
                        piece_ids.add(p["id"])
                        if not geom.from_geojson(p["geometry"]).IsValid():
                            problems.append(f"{f}: piece {p['id']} geometry not valid")
                if not (d / data["carried"]["legacyFile"]).exists():
                    problems.append(f"{f}: legacy file missing")
            # Latest version reproduces the old saved area.
            last = json.loads(files[-1].read_text(encoding="utf-8")) if files else None
            info = v["versions"][-1]["info"]
            if last is not None:
                b = last["derived"]["boundary"]
                area = geom.to_mga(geom.from_geojson(b)).GetArea() / 10000.0 if b.get("coordinates") else 0.0
                if info["repair"] is None and abs(area - info["oldAreaHa"]) > 0.0001:
                    problems.append(f"{aoi['id']}/{v['id']}: latest area {area:.4f} ha != old {info['oldAreaHa']:.4f} ha")
                latest_text = v["project"]["_row"]["text"]
                legacy_text = (d / last["carried"]["legacyFile"]).read_text(encoding="utf-8")
                if v["binned"] is None or v["whyBinned"] != "layout deleted in the old app":
                    if legacy_text != latest_text:
                        problems.append(f"{aoi['id']}/{v['id']}: latest version's legacy payload is not the latest saved state")
    return problems


# ---------------------------------------------------------------------------
# Report (no personal details: names of AOIs/layouts, ids, areas and PFIs only)
# ---------------------------------------------------------------------------
def write_report(path, aois, plan, index_meta, args, problems, migrated_at, dry_run):
    L = []
    w = L.append
    w("# AOI migration report (old v6.12 app → new AOI store)")
    w("")
    w(f"Generated {migrated_at} by `tools/migrate_aois.py`{' (dry run: nothing written)' if dry_run else ''}. "
      "All results are preliminary prospecting information. No owner names, title details or addresses.")
    w("")
    w(f"- Old store: a read-only copy of v6.12 `User projects/projects.sqlite` (+ `AOI archive/archive.sqlite`).")
    w(f"- Land index: `{index_meta.get('properties_version')}` ({index_meta.get('properties_count')} properties). "
      "Areas in EPSG:7855.")
    w(f"- Store: `{args.store}`.")
    w("- Matching: a saved property becomes a `property` piece when its PFI is in the land index and the shapes agree "
      "(area within 0.5 % and overlap ≥ 99 %); otherwise a `shape` piece (origin `legacy-property`) keeps the saved shape.")
    w("- Residual: land in the old saved boundary not covered by any piece or recorded gap-join bridge becomes one "
      "`legacy-residual` piece. Parts under 1 m² or narrower than 10 cm are treated as numerical slivers (total shown).")
    w("- `derived.boundary` is the old saved boundary, unchanged unless invalid (then MakeValid, polygon parts kept).")
    w("")
    n_aoi = len(aois); n_var = sum(len(a["variations"]) for a in aois)
    n_ver = sum(len(v["versions"]) for a in aois for v in a["variations"])
    w(f"**Totals:** {n_aoi} AOIs, {n_var} variations, {n_ver} versions; "
      f"{sum(1 for a in aois if a['identity']['abandoned'])} AOIs abandoned, "
      f"{sum(1 for a in aois for v in a['variations'] if v['binned'])} variations binned.")
    w("")
    if problems:
        w("**Verification problems:**")
        for p in problems:
            w(f"- {p}")
    else:
        w("**Verification:** store re-read; every version file parses; every boundary and shape is valid (lon/lat and "
          "EPSG:7855); ids unique; each latest version's area equals the old saved area (to 0.0001 ha, unless repaired) "
          "and its legacy payload is the latest saved state." if not dry_run else "**Verification:** not run (dry run).")
    w("")
    w("## Decisions and open points")
    w("")
    repaired = sum(1 for a in aois for v in a["variations"] for x in v["versions"] if x["info"]["repair"])
    w(f"- Old saved boundaries needing repair: {repaired} (of {n_ver} versions). Invalid geometry reported in the old "
      "audit for the old gap-join *base* geometry is not migrated.")
    w("- Grouping follows the old overview: projects sharing `source.family` are one entry, and entries whose names "
      "carry the same AOI number form one AOI (for example “AOI 7 Big” and “AOI 7 Small” under one AOI “AOI 7”); "
      "`aoi.json` `legacy` then also lists `projectIds`. Everything without an AOI number stays its own AOI.")
    w("- An empty old project (no properties or inputs, only an old catalogue boundary) that shares an AOI number is a "
      "**binned variation** of that AOI, not a separate abandoned AOI. Its boundary is kept as a residual piece.")
    w("- AOIs without an AOI number in their saved name get `number` null; two such AOIs that may be the same site "
      "stay separate (owner to decide).")
    w("- Old parcel-only records have no property PFI. They are `shape` pieces with origin `legacy-property` and "
      "**no `pfi`** (the parcel PFI is in the note), so `propertyCount` is 0 where the old app counted parcels. The "
      "contract has no parcel field on `shape`; a `parcel` piece needs the parcel slice.")
    w("- Recorded gap-join bridges (old `aoi_gap_join.added_geometry`) are not turned into residual pieces: they are "
      "re-made by the gap setting (spec rule 7). They remain inside `derived.boundary` (areas per variation below).")
    w("- Old “Other AOI land – parcel/property boundary difference” inputs become `legacy-residual` pieces with a note "
      "naming the neighbouring property PFI; exact duplicate inputs are skipped.")
    w("- Versions: `savedAt` and `label` come from the old revision that changed the land/settings; the version's "
      "`carried.legacyFile` is the last old revision before the next change (the latest version's is the latest saved "
      "state). Old revisions that changed nothing in the land are listed in `legacy/index.json`, not copied.")
    w("- A saved property whose PFI is not in the land index, or whose saved shape differs from it, stays a "
      "`legacy-property` shape. Re-run with `--force` after rebuilding the land index (only untouched migrated "
      "AOIs are replaced).")
    w("- Not migrated: AOIs the old app showed only from catalogue GIS layers with no saved project, including archived "
      "catalogue entries. They need an import from their source layers if wanted.")
    w("")
    w("## Summary")
    w("")
    w("| AOI | id | colour | status | variation → latest version | old area ha | migrated ha | diff ha | pieces (latest) |")
    w("|---|---|---|---|---|---:|---:|---:|---|")
    for a in aois:
        ident = a["identity"]
        status = "abandoned" if ident["abandoned"] else "active"
        if plan and plan.get(a["id"], "new").startswith("skip"):
            status += " (not written: " + plan[a["id"]][5:] + ")"
        for i, v in enumerate(a["variations"]):
            info = v["versions"][-1]["info"]
            kinds = ", ".join(f"{k} {n}" for k, n in sorted(info["kinds"].items()))
            vs = f"{v['name']} → v{len(v['versions'])}" + (" (binned)" if v["binned"] else "")
            w(f"| {ident['name'] if i == 0 else ''} | {('`' + a['id'] + '`') if i == 0 else ''} | "
              f"{ident['color'] if i == 0 else ''} | {status if i == 0 else ''} | {vs} | {info['oldAreaHa']:.2f} | "
              f"{info['areaHa']:.2f} | {info['areaHa'] - info['oldAreaHa']:+.4f} | {kinds} |")
    w("")
    w("## Per AOI")
    for a in aois:
        ident = a["identity"]
        w("")
        w(f"### {ident['name']}")
        w("")
        w(f"- AOI id `{a['id']}`, number {ident['number']}, colour {ident['color']} (old app's computed colour), "
          f"created {ident['createdAt']}.")
        olds = [f"{p['name']} (`{p['projectId'][:8]}`)" for p in a["legacy_index"]["projects"]]
        w(f"- Old project(s): {', '.join(olds)}. Old grouping key `{a['group']['key']}`.")
        if ident["abandoned"]:
            w(f"- **Abandoned** ({a['abandonReason']}), restorable.")
        for v in a["variations"]:
            w("")
            w(f"**Variation “{v['name']}”** — `{v['id']}` (old layout `{v['layoutId'][:8]}` in project "
              f"`{v['project']['id'][:8]}`)" + (f" — **binned** ({v['whyBinned']})" if v["binned"] else "")
              + (" — active" if v["id"] == ident["activeVariationId"] else ""))
            w("")
            s = v["versions"][-1]["file"]["settings"]
            w(f"- Settings kept: gap join {s['gapJoinM']} m; setbacks internal {s['setbacks']['internalM']} m, "
              f"external {s['setbacks']['externalM']} m.")
            w("- Versions: " + "; ".join(
                f"v{x['file']['version']} “{x['file']['label']}” {x['file']['savedAt']} (old r{x['revs'][0]}"
                + (f"–r{x['revs'][1]}" if x['revs'][1] != x['revs'][0] else "") + ")" for x in v["versions"]))
            info = v["versions"][-1]["info"]
            w(f"- Latest: old saved boundary {info['oldAreaHa']:.4f} ha, migrated {info['areaHa']:.4f} ha "
              f"(diff {info['areaHa'] - info['oldAreaHa']:+.4f} ha); propertyCount "
              f"{v['versions'][-1]['file']['derived']['propertyCount']}; hasOtherLand "
              f"{v['versions'][-1]['file']['derived']['hasOtherLand']}; old summary property count "
              f"{v['oldSummary'].get('properties', 'n/a')}.")
            w(f"- Pieces: " + (", ".join(f"{k} {n}" for k, n in sorted(info["kinds"].items())) or "none")
              + f". Residual {info['residualHa']:.4f} ha; recorded gap-join bridges {info['bridgeHa']:.4f} ha; "
              f"slivers ignored {info['sliverM2']:.2f} m²; piece land outside the old boundary {info['outsideHa']:.4f} ha.")
            for x in v["versions"]:
                r = x["info"]["repair"]
                if r:
                    extra = (f": {r.get('reason')}; area {r.get('oldAreaHa', 0):.4f} → {r.get('newAreaHa', 0):.4f} ha"
                             if "newAreaHa" in r else "")
                    w(f"- v{x['file']['version']}: {r['note']}{extra}.")
            if info["missing"]:
                w(f"- PFIs not in the land index ({len(info['missing'])}): " + ", ".join(info["missing"]) + ".")
            if info["differs"]:
                w(f"- PFIs whose saved shape differs from the index ({len(info['differs'])}): " + ", ".join(
                    f"{p} ({d * 100:.1f}% area, {o * 100:.1f}% overlap)" for p, d, o in info["differs"]) + ".")
            other = {k: n for k, n in info["stats"].items() if not k.startswith(("property", "legacy-property"))}
            if other:
                w("- Inputs: " + ", ".join(f"{k} {n}" for k, n in sorted(other.items())) + ".")
            for msg in sorted({m for x in v["versions"] for m in x["info"]["issues"]}):
                w(f"- Note: {msg}.")
            d = info.get("dwellings")
            if d is not None:
                recs = v["versions"][-1]["file"]["dwellings"]
                classes = Counter(r["class"] for r in recs)
                w(f"- Dwellings (latest version): {d.get('converted', 0)} of {d.get('old-records', 0)} old records "
                  f"converted ({', '.join(f'{k} {n}' for k, n in sorted(classes.items())) or 'none'}); "
                  f"{d.get('untouched', 0)} untouched points left to the dwelling index"
                  + (f"; {d['duplicate-skipped']} duplicates skipped" if d.get("duplicate-skipped") else "") + ".")
            wl = info.get("wetlands")
            if wl and wl["old-wetlands"]:
                w(f"- Wetlands (latest version): {wl['converted']} records from {wl['old-wetlands']} old wetlands "
                  f"({wl['matched']} matched to the index by shape, {wl['own-outline']} kept with their own outline, "
                  f"{wl['untouched']} unchecked left to the index); plain wetland setback {wl.get('plain-m')} m"
                  f"{' (the old wetland-only mode has no equivalent and was not converted)' if wl.get('wetland-only-mode') else ''}.")
            t = info.get("turbines")
            if t is not None:
                rules = v["versions"][-1]["file"]["settings"]["rules"]
                w(f"- Turbines (latest version): {t['converted']} of {t['old-turbines']} converted ({t['kept']} kept"
                  + (f", {t['renamed']} given new ids" if t["renamed"] else "") + (f", {t['skipped']} without a point skipped" if t["skipped"] else "")
                  + f"); keep-out areas {t['keep-outs']} of {t['old-no-go']} no-go shapes; rules: "
                  + ", ".join(f"{k} {'on' if r['on'] else 'off'}" + (f" {r['m']:g} m" if 'm' in r else "") for k, r in rules.items())
                  + (f"; old constraints left carried: {', '.join(t['carried-constraints'])}" if t["carried-constraints"] else "") + ".")
            w(f"- Not converted (kept in legacy payload): {', '.join(v['versions'][-1]['file']['carried']['sections']) or 'nothing'}.")
    w("")
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    Path(path).write_text("\n".join(L) + "\n", encoding="utf-8")


def main(argv=None):
    ensure_osgeo()
    args = parse_args(sys.argv[1:] if argv is None else argv)
    import aoi_migration_geom as geom
    index = geom.LandIndex(args.land_index)
    if not Path(args.dwelling_index).exists():
        raise SystemExit(f"Dwelling index not found: {args.dwelling_index}. Build it first with "
                         "tools/build_dwelling_index.py (or pass --dwelling-index).")
    dwellings = dwell.DwellingLookup(args.dwelling_index)
    if not Path(args.land_rules_index).exists():
        raise SystemExit(f"Land rules index not found: {args.land_rules_index}. Build it first with "
                         "tools/build_land_rules_index.py (or pass --land-rules-index).")
    wetland_matcher = wetl.IndexMatcher(args.land_rules_index)
    migrated_at = now_iso()
    projects, history, colours, archived = load_old(args.old_db, args.archive_db)
    groups = core.group_projects(projects)
    conv = Converter(index)
    aois = []
    for group in groups:
        aoi = build_aoi(group, history, colours, archived, conv, index.version, migrated_at, dwellings, wetland_matcher)
        aois.append(aoi)
        print(f"  {aoi['identity']['name']}: {len(aoi['variations'])} variation(s), "
              f"{sum(len(v['versions']) for v in aoi['variations'])} version(s)", flush=True)
        for v in aoi["variations"]:
            # Ids and counts only (old dwelling notes may hold personal details).
            for x in v["versions"]:
                recs = x["file"]["dwellings"]
                sb = x["file"]["settings"]["setbacks"]
                classes = Counter(r["class"] for r in recs)
                gr = x["info"].get("grid")
                if gr and (gr["old-routes"] or gr["old-substations"]):
                    print(f"    {aoi['id']}/{v['id']} v{x['file']['version']}: grid {gr['routes']} of {gr['old-routes']} routes, "
                          f"{gr['substations']} of {gr['old-substations']} substations", flush=True)
                ns = x["info"].get("next-steps")
                if ns and (ns["old"] or ns["notes"]):
                    print(f"    {aoi['id']}/{v['id']} v{x['file']['version']}: next steps {ns['steps']} of {ns['old']} "
                          f"({ns['done']} done, {ns['skipped-guidance']} guidance items left out); notes {'yes' if ns['notes'] else 'no'}", flush=True)
                wl = x["info"].get("wetlands")
                if wl and wl["old-wetlands"]:
                    print(f"    {aoi['id']}/{v['id']} v{x['file']['version']}: wetlands {wl['converted']} records of "
                          f"{wl['old-wetlands']} old ({wl['matched']} matched to the index, {wl['own-outline']} with their own "
                          f"outline, {wl['untouched']} unchecked left to the index); plain setback {wl.get('plain-m')} m"
                          f"{' (old wetland-only mode not converted)' if wl.get('wetland-only-mode') else ''}", flush=True)
                tb = x["info"]["turbines"]
                print(f"    {aoi['id']}/{v['id']} v{x['file']['version']}: turbines {tb['converted']}/{tb['old-turbines']} "
                      f"(kept {tb['kept']}, renamed {tb['renamed']}); keep-outs {tb['keep-outs']}/{tb['old-no-go']}; "
                      f"rules {', '.join(k + ('' if r['on'] else ' off') for k, r in x['file']['settings']['rules'].items())}; "
                      f"carried constraints {tb['carried-constraints'] or 'none'}; carried {x['file']['carried']['sections']}", flush=True)
                wd = x["file"]["settings"].get("wind") or {}
                if wd.get("rose"):
                    print(f"    {aoi['id']}/{v['id']} v{x['file']['version']}: wind rose {len(wd['rose']['sectors'])} sectors "
                          f"({wd['rose']['sourceName']}, {wd['rose'].get('heightM')} m), direction {wd['fromDeg']} ({wd['source']})", flush=True)
                print(f"    {aoi['id']}/{v['id']} v{x['file']['version']}: dwellings {len(recs)} records"
                      + (f" ({', '.join(f'{k} {n}' for k, n in sorted(classes.items()))})" if recs else "")
                      + f"; setbacks {sb['internalM']:g}/{sb['externalM']:g} m", flush=True)
    store = Path(args.store)
    plan = {}
    problems = []
    if not args.dry_run:
        try:
            plan = core.plan_store(store, [a["id"] for a in aois], args.force)
        except core.StoreError as e:
            raise SystemExit(str(e))
        store.mkdir(parents=True, exist_ok=True)
        for aoi in aois:
            action = plan[aoi["id"]]
            if action.startswith("skip"):
                print(f"  SKIP {aoi['id']} ({aoi['identity']['name']}): {action[5:]}")
                continue
            stage = Path(tempfile.mkdtemp(prefix=".staging-", dir=store))
            try:
                write_aoi(stage, aoi)
                core.install_aoi(store, aoi["id"], stage)
            except BaseException:
                import shutil
                shutil.rmtree(stage, ignore_errors=True)
                raise
        problems = verify_store(store, [a for a in aois if not plan[a["id"]].startswith("skip")], geom)
    write_report(args.report, aois, plan, index.meta, args, problems, migrated_at, args.dry_run)
    print(f"{len(aois)} AOIs, {sum(len(a['variations']) for a in aois)} variations, "
          f"{sum(len(v['versions']) for a in aois for v in a['variations'])} versions. "
          f"Report: {args.report}. Verification problems: {len(problems)}")
    for p in problems:
        print("  PROBLEM", p)
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
