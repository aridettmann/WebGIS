"""Pure-Python parts of the old-AOI migration (no GDAL): grouping, ids, colours,
version splitting, settings, carried sections and safe store writing.

Used by tools/migrate_aois.py; unit-tested in tools/tests/test_aoi_migration.py.
Contract: docs/aoi-model.md. Nothing here logs payload contents (they hold personal data).
"""
import colorsys
import hashlib
import json
import os
import re
import shutil
from pathlib import Path

MIGRATED_BY = "migrated"
DERIVED_BY = "migrated-legacy"

# ---------------------------------------------------------------------------
# Old-app grouping (v6.12 web/aoi-navigation-model.js), reproduced exactly.
# ---------------------------------------------------------------------------
_NUMBER = re.compile(r"^\s*AOI[\s_-]*(\d+)(?=$|[\s._:()/-])", re.I)
_NUMBER_TAIL = re.compile(r"^\s*AOI[\s_-]*\d+(?=$|[\s._:()/-])", re.I)


def aoi_display_number(name):
    """aoiDisplayNumber(): 'AOI 10 V2' -> '10', 'AOI 1 Big' -> '1', 'Hilltop AOI' -> None."""
    m = _NUMBER.match(str(name or ""))
    if not m:
        return None
    return re.sub(r"^0+(?=\d)", "", m.group(1))


def variation_label(name):
    """variationLabel(): the part after 'AOI n', without a trailing 'Layout'; 'Base' if empty."""
    tail = _NUMBER_TAIL.sub("", str(name or ""), count=1)
    tail = re.sub(r"^[\s:_-]+", "", tail).strip()
    tail = re.sub(r"\s+Layout$", "", tail, flags=re.I).strip()
    return tail or "Base"


def entry_identity(project):
    """The old overview entry a saved project belongs to: its catalogue family, else itself."""
    family = (project.get("source") or {}).get("family")
    if family:
        return ("family", str(family))
    return ("project", project["id"])


def entry_name(project):
    """Name the old overview used for the entry: the family name for imported AOIs."""
    family = (project.get("source") or {}).get("family")
    if family:
        return (project.get("source") or {}).get("name") or project.get("name")
    return project.get("name")


def group_key(identity, name):
    """groupAOIVariations(): 'aoi:<n>' when the name has an AOI number, else the identity
    JSON exactly as JavaScript's JSON.stringify([kind,id]) writes it."""
    number = aoi_display_number(name)
    if number is not None:
        return "aoi:" + number
    return json.dumps([identity[0], identity[1]], separators=(",", ":"))


def _family_sort_key(entry):
    # Old order: catalogue families sorted by name (casefold), then the two standalone
    # catalogue families (catalogue:134/379), then saved projects without a family.
    kind, ident = entry["identity"]
    if kind == "family" and not ident.startswith("catalogue:"):
        return (0, entry["name"].casefold())
    if kind == "family":
        return (1, ident)
    return (2, entry["order"])


def group_projects(projects):
    """Group old projects the way the v6.12 overview did.

    Projects that share `source.family` are one entry; entries whose names carry the same
    AOI number ('AOI 1 Big', 'AOI 1 Land Titles…') form one AOI; everything else is its own
    AOI. AOI 1 never merges with AOI 10 (exact number match).
    Returns a list of groups: {key, number, label, entries:[{identity, name, label, projects}]}.
    """
    entries = {}
    for order, project in enumerate(projects):
        identity = entry_identity(project)
        entry = entries.setdefault(identity, dict(identity=identity, name=entry_name(project),
                                                  order=order, projects=[]))
        entry["projects"].append(project)
    groups = {}
    for entry in sorted(entries.values(), key=_family_sort_key):
        number = aoi_display_number(entry["name"])
        key = group_key(entry["identity"], entry["name"])
        group = groups.setdefault(key, dict(key=key, number=number,
                                            label=entry["name"] if number is None else "AOI " + number,
                                            entries=[]))
        entry["label"] = entry["name"] if number is None else variation_label(entry["name"])
        group["entries"].append(entry)

    def sort_key(g):
        n = g["number"]
        return (1, "", "") if n is None else (0, f"{len(n):04d}", n)
    return sorted(groups.values(), key=sort_key)


# ---------------------------------------------------------------------------
# Colour: aoiDisplayColour() = overviewColour(group.label, group.key) unless overridden.
# ---------------------------------------------------------------------------
def _fnv1a_utf16(text):
    index = 2166136261
    for unit in _utf16_units(text):
        index = ((index ^ unit) * 16777619) & 0xFFFFFFFF
    return index


def _utf16_units(text):
    data = str(text).encode("utf-16-le")
    return [int.from_bytes(data[i:i + 2], "little") for i in range(0, len(data), 2)]


def old_hue(label, key):
    number = aoi_display_number(label)
    index = int(number) if number is not None else _fnv1a_utf16(key if key is not None else label)
    return float("%.2f" % ((index * 137.50776405) % 360))


def hsl_to_hex(h, s, l):
    r, g, b = colorsys.hls_to_rgb(h / 360.0, l, s)
    return "#%02x%02x%02x" % tuple(int(round(v * 255)) for v in (r, g, b))


def old_colour(label, key, overrides=None):
    """Colour the v6.12 layer panel drew for an AOI group, as #rrggbb."""
    override = (overrides or {}).get("aoi:" + key) if key is not None else None
    if isinstance(override, str) and re.fullmatch(r"#[0-9a-fA-F]{6}", override.strip()):
        return override.strip().lower()
    if isinstance(override, str) and re.fullmatch(r"#[0-9a-fA-F]{3}", override.strip()):
        return "#" + "".join(c * 2 for c in override.strip()[1:]).lower()
    return hsl_to_hex(old_hue(label, key), 0.72, 0.55)


# ---------------------------------------------------------------------------
# Ids: stable for re-runs, never derived from names.
# ---------------------------------------------------------------------------
def _digest(*parts):
    return hashlib.sha256("\x1f".join(parts).encode("utf-8")).hexdigest()


def aoi_id(group_key_value):
    return "aoi-" + _digest("legacy-aoi", group_key_value)[:10]


def variation_id(project_id, layout_id):
    return "var-" + _digest("legacy-variation", project_id, layout_id)[:10]


def shape_id(*parts):
    return "shp-" + _digest("legacy-shape", *map(str, parts))[:12]


# ---------------------------------------------------------------------------
# Settings and carried sections.
# ---------------------------------------------------------------------------
def _num(value, default):
    try:
        v = float(value)
    except (TypeError, ValueError):
        return default
    return int(v) if v.is_integer() else v


def convert_settings(layout_settings):
    """Keep the layout's own gap and setbacks (no conversion to the new 30 m default). The old shed setback is
    retired (section rethink: a shed is "not a house", no setback)."""
    s = layout_settings or {}
    return {
        "gapJoinM": _num(s.get("property_gap_m"), 0),
        "setbacks": {
            "internalM": _num(s.get("inside_setback_m"), 1000),
            "externalM": _num(s.get("outside_setback_m"), 1500),
        },
    }


CONVERTED_LAYOUT_KEYS = {"id", "name", "layers", "aoi_inputs", "aoi_gap_join"}
SECTION_NAMES = {"turbine": "wind-and-turbine-settings", "constraints": "constraints"}


def carried_sections(layout):
    """Names of the parts of an old layout this slice does not convert (they stay in the
    legacy payload): non-empty map layers other than boundary/properties, the turbine/wind
    and constraint settings, the other settings, and every other non-empty layout key."""
    out = []
    for role, collection in (layout.get("layers") or {}).items():
        if role in ("boundary", "properties"):
            continue
        if isinstance(collection, dict) and collection.get("features"):
            out.append(role)
    settings = layout.get("settings") or {}
    for key, name in SECTION_NAMES.items():
        if settings.get(key):
            out.append(name)
    if any(k not in ("property_gap_m", "inside_setback_m", "outside_setback_m", "shed_setback_m", "turbine",
                     "constraints") for k in settings):
        out.append("other-settings")
    for key, value in layout.items():
        if key in CONVERTED_LAYOUT_KEYS or key == "settings":
            continue
        if value in (None, "", [], {}, False):
            continue
        out.append(key.replace("_", "-"))
    return out


# ---------------------------------------------------------------------------
# Version splitting: one version per change of a layout's land or settings.
# ---------------------------------------------------------------------------
def land_fingerprint(layout):
    """What defines a version's land and settings. Dwellings, turbines etc. are ignored."""
    def feature_key(f):
        props = f.get("properties") or {}
        return [str(f.get("id")), props.get("prop_pfi") or props.get("property_pfi"), props.get("parcel_pfi"),
                f.get("geometry"), f.get("layout_piece"), f.get("layout_parcels")]
    layers = layout.get("layers") or {}
    inputs = layout.get("aoi_inputs") or {}
    data = {
        "boundary": [f.get("geometry") for f in (layers.get("boundary") or {}).get("features", [])],
        "properties": sorted((feature_key(f) for f in (layers.get("properties") or {}).get("features", [])),
                             key=lambda k: json.dumps(k, sort_keys=True)),
        "inputs": [[e.get("kind"), e.get("source"), e.get("feature_id"), e.get("geometry")]
                   for e in inputs.get("entries", [])],
        "bridges": (layout.get("aoi_gap_join") or {}).get("added_geometry"),
        "settings": convert_settings(layout.get("settings")),
    }
    return hashlib.sha256(json.dumps(data, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def split_versions(revisions, layout_id):
    """revisions: [{revision, label, at, payload}] in order (payload = parsed old project).

    Returns the versions of one layout (variation):
    [{version, firstRevision, lastRevision, label, savedAt, layout}] where `layout` is the
    layout as it stood in `lastRevision` (land identical across the span) and `label`/`savedAt`
    come from the revision that made the change. Revisions without the layout are skipped.
    """
    versions = []
    last_fp = None
    for rev in revisions:
        layout = next((l for l in rev["payload"].get("layouts", []) if l.get("id") == layout_id), None)
        if layout is None:
            continue
        fp = land_fingerprint(layout)
        if fp != last_fp:
            versions.append(dict(version=len(versions) + 1, firstRevision=rev["revision"],
                                 lastRevision=rev["revision"], label=_label(rev["label"], len(versions) == 0),
                                 savedAt=rev["at"], layout=layout))
            last_fp = fp
        else:
            versions[-1]["lastRevision"] = rev["revision"]
            versions[-1]["layout"] = layout
    return versions


def _label(old_label, first):
    text = re.sub(r"\s+", " ", str(old_label or "")).strip()
    if not text:
        text = "Saved"
    if len(text) > 60:
        text = text[:57].rstrip() + "..."
    return ("Migrated: " + text) if first else text


def layout_presence(revisions, layout_id):
    """(first revision dict with the layout, whether the layout is in the latest revision)."""
    first = next((r for r in revisions if any(l.get("id") == layout_id for l in r["payload"].get("layouts", []))), None)
    latest = revisions[-1]
    present = any(l.get("id") == layout_id for l in latest["payload"].get("layouts", []))
    return first, present


def revision_sequence(history_rows, current):
    """history_rows: [(revision, label, payload_text, at)], current: (revision, payload_text, updated_at).
    Returns ordered revisions; the current saved state is appended when it is not already the
    last history row, so the latest version always equals the latest saved state."""
    revs = [dict(revision=r, label=lab, at=at, text=txt) for r, lab, txt, at in sorted(history_rows, key=lambda x: x[0])]
    cur_rev, cur_text, cur_at = current
    if not revs or revs[-1]["text"] != cur_text:
        revs.append(dict(revision=cur_rev if not revs or cur_rev > revs[-1]["revision"] else revs[-1]["revision"] + 1,
                         label="Saved state", at=cur_at, text=cur_text))
    for r in revs:
        r["payload"] = json.loads(r["text"])
    return revs


def variation_name(project, layout):
    """Old layout name, except a generic 'Layout n' in a one-layout project takes the project name."""
    name = str(layout.get("name") or "").strip()
    if len(project.get("layouts", [])) == 1 and (not name or re.fullmatch(r"Layout \d+", name)):
        return project.get("name") or name or "Layout"
    return name or "Layout"


# ---------------------------------------------------------------------------
# Store writing and re-run safety.
# ---------------------------------------------------------------------------
class StoreError(Exception):
    pass


def write_json_atomic(path, data):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    with open(tmp, "w", encoding="utf-8", newline="\n") as fh:
        json.dump(data, fh, ensure_ascii=False, indent=1)
        fh.write("\n")
    os.replace(tmp, path)


def write_json_exclusive(path, data):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "x", encoding="utf-8", newline="\n") as fh:
        json.dump(data, fh, ensure_ascii=False, separators=(",", ":"))
        fh.write("\n")


def replaceable(aoi_dir):
    """An existing AOI folder may be replaced by --force only if it is a migrated AOI
    (aoi.json carries `legacy`) and every version file is still a migrated one."""
    aoi_dir = Path(aoi_dir)
    try:
        identity = json.loads((aoi_dir / "aoi.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return False, "aoi.json missing or unreadable"
    if not identity.get("legacy"):
        return False, "not a migrated AOI (no legacy marker)"
    for vf in (aoi_dir / "variations").glob("*/versions/*.json"):
        try:
            data = json.loads(vf.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return False, f"unreadable version file {vf.relative_to(aoi_dir)}"
        if (data.get("derived") or {}).get("by") != DERIVED_BY:
            return False, f"version written by the new app: {vf.relative_to(aoi_dir)}"
    return True, ""


def plan_store(store_dir, aoi_ids, force):
    """Decide what may be written. Returns {aoi_id: 'new'|'replace'|'skip:<reason>'}.
    Without --force an existing non-empty store is refused outright."""
    store_dir = Path(store_dir)
    existing = [p for p in store_dir.iterdir() if p.is_dir() and not p.name.startswith(".")] \
        if store_dir.exists() else []
    if existing and not force:
        raise StoreError(f"{store_dir} already holds {len(existing)} AOI folder(s). "
                         "Re-run with --force to replace only migrated, untouched AOIs.")
    plan = {}
    for aid in aoi_ids:
        target = store_dir / aid
        if not target.exists():
            plan[aid] = "new"
            continue
        ok, why = replaceable(target)
        plan[aid] = "replace" if ok else "skip:" + why
    return plan


def install_aoi(store_dir, aid, staged_dir):
    """Move a fully written staging folder into place; an old migrated copy is removed only
    after the new one is complete."""
    store_dir = Path(store_dir)
    target = store_dir / aid
    if target.exists():
        backup = store_dir / (".replaced-" + aid)
        if backup.exists():
            shutil.rmtree(backup)
        _rename(target, backup)
        try:
            _rename(staged_dir, target)
        except OSError:
            _rename(backup, target)      # put the previous copy back
            raise
        shutil.rmtree(backup, ignore_errors=True)
    else:
        _rename(staged_dir, target)


def _rename(src, dst, attempts=20, delay=0.5):
    """os.replace with retries: on Windows a folder cannot be renamed while another program
    (virus scanner, indexer, a running app server) briefly holds a file inside it."""
    import time
    for i in range(attempts):
        try:
            os.replace(src, dst)
            return
        except PermissionError:
            if i == attempts - 1:
                raise
            time.sleep(delay)
