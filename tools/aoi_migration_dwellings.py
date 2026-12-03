"""Old app dwellings -> `dwellings[]` records of a version file (docs/aoi-model.md, "Dwellings contract").

Pure Python (no GDAL), so it is unit-tested with made-up payloads. Old dwelling `notes` may hold personal
details: this module never prints or logs them, and reports only counts and ids.

Records are written in the current form (house / shed / nothing / other / unverified with an optional exception; see
`normalise_record`). Only *touched* old records become records: a status other than `unverified`, `manually_added`, a custom
setback, an own setback, a `reviewed_at`, or (for points from the building cluster centres, old layer 382) a
position that differs from its candidate in the dwelling index. Everything else is a plain candidate that
the new app reads from the dwelling index.

Notes rule (from the old app's code): the old app always created dwellings with `notes=''` and only a person
editing a point could change it, so a note is kept only on records the old app created or imported from
layer 382; notes on points imported from other per-AOI dwelling layers came with that layer (generated).
"""
import hashlib
import math
import sqlite3

STATUS = {
    "unverified": "unverified",
    "residential_dwelling": "residential",
    "does_not_exist": "not-exist",
    "shed_storage": "shed",
    "other": "other",
}
#: A position this close to its candidate counts as "not moved" (rounding in the old payloads).
SAME_PLACE_M = 0.5
#: A point from another old dwelling layer is matched to the index candidate with the same id only this close.
MATCH_OTHER_LAYER_M = 50.0
CLUSTER_LAYER = "s382"
#: The new app's largest setback (docs/aoi-model.md: 0 to 20,000 m).
MAX_SETBACK_M = 20_000.0


def _truthy(value):
    if isinstance(value, str):
        return value.strip().lower() in ("1", "true", "yes", "y")
    return bool(value)


def _num(value):
    try:
        v = float(value)
    except (TypeError, ValueError):
        return None
    return v if math.isfinite(v) else None


def approx_distance_m(a, b):
    """Metres between two lon/lat points (local flat approximation; enough for 0.5 m / 50 m tests)."""
    lat = math.radians((a[1] + b[1]) / 2)
    dx = (a[0] - b[0]) * 111_320.0 * math.cos(lat)
    dy = (a[1] - b[1]) * 110_574.0
    return math.hypot(dx, dy)


class DwellingLookup:
    """Candidate positions from `dwellings.sqlite` (read only)."""

    def __init__(self, path):
        self.db = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
        row = self.db.execute("SELECT value FROM meta WHERE key='dwellings_version'").fetchone()
        self.version = row[0] if row else None

    def get(self, candidate_id):
        row = self.db.execute("SELECT lon, lat FROM candidates WHERE id=?", (str(candidate_id),)).fetchone()
        return (row[0], row[1]) if row else None


def record_id(variation_id, old_id):
    """Stable across the versions of one variation (the same old point keeps its record id)."""
    return "dw-" + hashlib.sha256(f"{variation_id}|{old_id}".encode()).hexdigest()[:12]


def _source_layer(feature):
    return str(feature.get("id") or "").split(":", 1)[0]


def convert_feature(feature, variation_id, lookup, saved_at):
    """(record or None, reason) for one old dwelling feature. `reason` names why it was (not) converted."""
    props = feature.get("properties") or {}
    geom = feature.get("geometry") or {}
    coords = geom.get("coordinates") if geom.get("type") == "Point" else None
    if not coords or len(coords) < 2 or _num(coords[0]) is None or _num(coords[1]) is None:
        return None, "no-position"
    lon, lat = float(coords[0]), float(coords[1])
    status = str(props.get("verification_status") or "unverified")
    cls = STATUS.get(status)
    if cls is None:
        return None, "unknown-status"
    from_clusters = _source_layer(feature) == CLUSTER_LAYER
    manual = _truthy(props.get("manually_added"))
    custom_flag = _truthy(props.get("custom_setback"))
    override = _num(props.get("buffer_override_m")) or 0.0
    other_setback = _num(props.get("other_setback_m"))
    reviewed_at = props.get("reviewed_at")

    # Which index candidate this point stands for.
    candidate_id = None
    moved = False
    if not manual:
        wanted = props.get("cluster_id") if from_clusters else props.get("candidate_id")
        known = lookup.get(wanted) if wanted not in (None, "") else None
        if known is not None:
            gap = approx_distance_m((lon, lat), known)
            if from_clusters:
                candidate_id = str(wanted)
                moved = gap > SAME_PLACE_M
            elif gap <= MATCH_OTHER_LAYER_M:
                candidate_id = str(wanted)

    touched = (cls != "unverified" or manual or custom_flag or override > 0 or other_setback is not None
               or bool(reviewed_at) or moved)
    if not touched:
        return None, "untouched"

    custom = False
    setback = None
    if cls == "residential" and (custom_flag or override > 0):
        custom, setback = True, override
    elif cls == "other":
        # The old app: its own "other" setback, else the override, else 0 m.
        setback = other_setback if other_setback is not None else override
    if setback is not None and setback > MAX_SETBACK_M:
        setback = MAX_SETBACK_M  # the new app's limit; counted in the stats as "setback-at-limit"
    record = {
        "id": record_id(variation_id, feature.get("id") or props.get("candidate_id")),
        "candidateId": candidate_id,
        "lon": round(lon, 7),
        "lat": round(lat, 7),
        "class": cls,
        "custom": custom,
        "setbackM": setback,
    }
    note = props.get("notes")
    if isinstance(note, str) and note.strip() and (from_clusters or manual):
        record["note"] = note.strip()[:1000]
    record["by"] = "migrated"
    record["at"] = str(reviewed_at) if reviewed_at else saved_at
    reason = "manual" if manual else "moved" if moved and cls == "unverified" else cls
    return normalise_record(record), reason


def normalise_record(r):
    """The record in the current form (20 Nov 2026 types): house / shed / nothing / other / unverified, with an
    optional exception. Same mapping as `normaliseRecord` in app/geometry/src/dwellings.ts:
    residential -> house (custom with an own setback -> exception own/other); shed -> shed; not-exist -> nothing;
    other with an own setback above 0 -> other + exception own/other; other with 0 m or none -> other (no setback)."""
    cls = r["class"]
    own = r.get("setbackM")
    note = r.get("note") or ""
    out = {k: r[k] for k in ("id", "candidateId", "lon", "lat")}
    exception = None
    if cls == "unverified":
        out["class"] = "unverified"
    elif cls == "residential":
        out["class"] = "house"
        if r.get("custom") and own is not None:
            exception = {"use": "own", "m": own, "reason": "other", "note": ""}
    elif cls == "shed":
        out["class"] = "shed"
    elif cls == "not-exist":
        out["class"] = "nothing"
    elif cls == "other":
        out["class"] = "other"
        if own is not None and own > 0:
            exception = {"use": "own", "m": own, "reason": "other", "note": ""}
    else:
        raise ValueError("unknown class")
    if exception:
        out["exception"] = exception
    if note:
        out["note"] = note
    for k in ("by", "at"):
        if k in r:
            out[k] = r[k]
    return out


def convert_layout(layout, variation_id, lookup, saved_at, normalise_time=lambda t: t):
    """(records, stats) for one old layout. stats: counts only (never notes)."""
    feats = ((layout.get("layers") or {}).get("dwellings") or {}).get("features") or []
    records, stats, seen_ids, by_candidate = [], {}, set(), {}
    for f in feats:
        record, reason = convert_feature(f, variation_id, lookup, saved_at)
        stats[reason] = stats.get(reason, 0) + 1
        if record is None:
            continue
        if (record.get("exception") or {}).get("m") == MAX_SETBACK_M:
            stats["setback-at-limit"] = stats.get("setback-at-limit", 0) + 1
        record["at"] = normalise_time(record["at"]) or saved_at
        if record["id"] in seen_ids:
            stats["duplicate-skipped"] = stats.get("duplicate-skipped", 0) + 1
            continue
        # The same candidate touched twice (it was imported from two old layers): the later decision wins.
        earlier = by_candidate.get(record["candidateId"]) if record["candidateId"] else None
        if earlier is not None:
            stats["duplicate-skipped"] = stats.get("duplicate-skipped", 0) + 1
            if str(record["at"]) > str(earlier["at"]):
                records[records.index(earlier)] = record
                seen_ids.add(record["id"])
                by_candidate[record["candidateId"]] = record
            continue
        seen_ids.add(record["id"])
        if record["candidateId"]:
            by_candidate[record["candidateId"]] = record
        records.append(record)
    stats["converted"] = len(records)
    stats["old-records"] = len(feats)
    return records, stats
