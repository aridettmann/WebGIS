"""Old app turbines, no-go areas, turbine settings and constraints -> the version file's `turbines`, `keepOuts`
and `settings.turbine / wind / rules` (docs/aoi-model.md, "Turbines and available land contract", Migration).

Pure Python (no GDAL), so it is unit-tested with made-up payloads. Old turbine and no-go properties can hold notes;
this module never copies, prints or logs notes: only ids, positions, flags and settings are converted.

- Turbines: every point turbine; `kept` = old `locked` or `manual_move` (or `manually_moved`). The old id is kept
  when it is a valid, unused id; otherwise the next free T### is used (counted as "renamed").
- Keep-outs: enabled no-go shapes and centre pivots (polygons; a multipolygon gives one keep-out per part).
  A disabled one stays in the legacy payload (the `no_go` section stays carried).
- Settings: model, rating, rotor, hub, minimum spacing; spacing only when it was not linked to the rotor;
  `wind_from_deg` -> `wind.fromDeg` with source `legacy`.
- Rules: old constraint rows `dwellings`, `wetlands`, `watercourses`, `transmission`, `roads`, `airports` -> on/off and
  distance (a row missing from the old list -> off); `golden_plains_brolga_2023` -> `brolgaGoldenPlains`,
  `willatook_published_brolga_2026` -> `brolgaWillatook` (on/off); keep-outs on. Anything else stays carried.
"""
import hashlib
import math
import re

DISTANCE_RULES = ("wetlands", "watercourses", "transmission", "roads", "airports")
DEFAULT_M = {"wetlands": 50, "watercourses": 100, "transmission": 300, "roads": 200, "airports": 5000}
BROLGA_RULES = {"golden_plains_brolga_2023": "brolgaGoldenPlains", "willatook_published_brolga_2026": "brolgaWillatook"}
KNOWN_CONSTRAINTS = {"dwellings", *DISTANCE_RULES, *BROLGA_RULES}
TURBINE_ID = re.compile(r"^[A-Za-z0-9_-]{1,20}$")
#: Old turbine settings that belong to the later Wind section (kept carried while present).
WIND_KEYS = ("gwa_wind", "nasa_wind", "wind_input_provenance")


def _truthy(value):
    if isinstance(value, str):
        return value.strip().lower() in ("1", "true", "yes", "on", "y")
    return bool(value)


def _num(value, fallback=None):
    try:
        v = float(value)
    except (TypeError, ValueError):
        return fallback
    return v if math.isfinite(v) else fallback


def _clean(v):
    """Whole numbers as int (so 175.0 is written 175)."""
    return int(v) if isinstance(v, float) and v.is_integer() else v


def keep_out_id(variation_id, old_id, part):
    return "ko-" + hashlib.sha256(f"{variation_id}|{old_id}|{part}".encode()).hexdigest()[:10]


def convert_settings(turbine):
    t = turbine or {}
    model = {
        "model": str(t.get("model") or "Generic 6.8 MW").strip()[:80] or "Generic 6.8 MW",
        "ratingMw": _clean(_num(t.get("rating_mw"), 6.8)),
        "rotorM": _clean(_num(t.get("rotor_m"), 175.0)),
        "hubM": _clean(_num(t.get("hub_m"), 150.0)),
        "spacing": None,
        "minM": _clean(_num(t.get("absolute_min_m"), 300.0)),
    }
    if not _truthy(t.get("spacing_linked", True)):
        a, b = _num(t.get("a_m")), _num(t.get("b_m"))
        if a is not None and b is not None:
            along, across = max(a, b), min(a, b)
            model["spacing"] = {"alongM": _clean(along), "acrossM": _clean(across)}
    wind = {"fromDeg": _clean(_num(t.get("wind_from_deg"), 225.0) % 360), "source": "legacy"}
    rose = gwa_rose(t.get("gwa_wind"))
    if rose:
        wind["rose"] = rose
        top = dominant(rose["sectors"])
        # The old direction came from this rose when it is its dominant direction; otherwise it was set by hand.
        wind["source"] = "gwa" if top is not None and abs(top - wind["fromDeg"]) < 0.5 else "manual"
    return model, wind


def gwa_rose(g):
    """The old saved Global Wind Atlas frequency rose (`gwa_wind`) in the new form, or None. Saved NASA roses are
    not converted (they stay in `carried` as history)."""
    if not isinstance(g, dict) or not isinstance(g.get("sectors"), list):
        return None
    sums = {}
    for sec in g["sectors"]:
        if not isinstance(sec, dict):
            return None
        deg, pct = _num(sec.get("centre_deg")), _num(sec.get("frequency_pct"))
        if deg is None or pct is None or pct < 0:
            return None
        d = round(deg % 360, 3)
        sums[d] = sums.get(d, 0) + pct
    if not sums or all(v == 0 for v in sums.values()):
        return None
    req = g.get("request") if isinstance(g.get("request"), dict) else {}
    pt = req.get("point") or g.get("requested_coordinates")
    point = [float(pt[0]), float(pt[1])] if isinstance(pt, list) and len(pt) == 2 and all(_num(v) is not None for v in pt) else None
    height = _num(g.get("height_m"))
    return {
        "kind": "frequency", "source": "gwa", "sourceName": "Global Wind Atlas",
        "heightM": _clean(height) if height else None,
        "period": str(g["period"])[:40] if g.get("period") else None,
        "samplePoint": point,
        "capturedAt": str(g["source_retrieved_utc"])[:40] if g.get("source_retrieved_utc") else None,
        "sectors": [{"deg": _clean(d), "pct": _clean(round(v, 4))} for d, v in sorted(sums.items())],
    }


def dominant(sectors):
    """The single most frequent direction, or None on a tie."""
    best = max(s["pct"] for s in sectors)
    top = [s["deg"] for s in sectors if abs(s["pct"] - best) <= 1e-9]
    return top[0] if len(top) == 1 else None


def convert_rules(constraints):
    """(rules, carried constraint keys)."""
    rows = {str(c.get("key")): c for c in (constraints or []) if isinstance(c, dict)}
    rules = {}
    dw = rows.get("dwellings")
    rules["dwellings"] = {"on": _truthy(dw.get("enabled")) if dw else False}
    for key in DISTANCE_RULES:
        row = rows.get(key)
        m = _num(row.get("buffer_m"), DEFAULT_M[key]) if row else DEFAULT_M[key]
        rules[key] = {"on": _truthy(row.get("enabled")) if row else False, "m": _clean(max(0.0, min(20000.0, m)))}
    rules["keepOuts"] = {"on": True}
    # Brolga flocking areas: always applied (handbook); the old app had no such rule.
    rules["brolgaFlocking"] = {"on": True}
    for old, key in BROLGA_RULES.items():
        if old in rows:
            rules[key] = {"on": _truthy(rows[old].get("enabled"))}
    carried = [k for k in rows if k not in KNOWN_CONSTRAINTS]
    return rules, carried


def _parts(geometry):
    """Polygons of a polygonal geometry (lists of rings)."""
    if not isinstance(geometry, dict):
        return []
    if geometry.get("type") == "Polygon":
        return [geometry.get("coordinates") or []]
    if geometry.get("type") == "MultiPolygon":
        return list(geometry.get("coordinates") or [])
    return []


def _round_rings(rings):
    return [[[round(float(p[0]), 7), round(float(p[1]), 7)] for p in ring] for ring in rings]


def convert_layout(layout, variation_id, saved_at, normalise_time=lambda t: t):
    """(turbines, keep_outs, settings_patch, carried_constraints, stats) for one old layout. Counts only in stats."""
    layers = layout.get("layers") or {}
    settings = layout.get("settings") or {}
    stats = {"old-turbines": 0, "converted": 0, "kept": 0, "renamed": 0, "skipped": 0,
             "old-no-go": 0, "keep-outs": 0, "no-go-skipped": 0}

    feats = ((layers.get("turbines") or {}).get("features")) or []
    stats["old-turbines"] = len(feats)
    wanted = []
    for f in feats:
        geom = f.get("geometry") or {}
        c = geom.get("coordinates") if geom.get("type") == "Point" else None
        if not c or len(c) < 2 or _num(c[0]) is None or _num(c[1]) is None:
            stats["skipped"] += 1
            continue
        props = f.get("properties") or {}
        kept = _truthy(props.get("locked")) or _truthy(props.get("manual_move")) or _truthy(props.get("manually_moved"))
        when = normalise_time(props.get("updated_at") or props.get("created_at")) or saved_at
        wanted.append((str(props.get("turbine_id") or "").strip(), float(c[0]), float(c[1]), kept, when))
    used, turbines, need_new = set(), [], []
    for i, (tid, lon, lat, kept, when) in enumerate(wanted):
        if TURBINE_ID.match(tid) and tid not in used:
            used.add(tid)
        else:
            need_new.append(i)
            tid = None
        turbines.append({"id": tid, "lon": round(lon, 7), "lat": round(lat, 7), "kept": kept, "by": "migrated", "at": when})
    counter = 1
    for i in need_new:
        while f"T{counter:03d}" in used:
            counter += 1
        turbines[i]["id"] = f"T{counter:03d}"
        used.add(turbines[i]["id"])
        stats["renamed"] += 1
    stats["converted"] = len(turbines)
    stats["kept"] = sum(1 for t in turbines if t["kept"])

    keep_outs = []
    no_go = ((layers.get("no_go") or {}).get("features")) or []
    stats["old-no-go"] = len(no_go)
    for f in no_go:
        props = f.get("properties") or {}
        parts = _parts(f.get("geometry"))
        if props.get("enabled") is False or not parts:
            stats["no-go-skipped"] += 1
            continue
        note = "Centre pivot" if props.get("kind") == "centre_pivot" else ""
        for k, rings in enumerate(parts):
            keep_outs.append({"id": keep_out_id(variation_id, f.get("id"), k), "geometry": {"type": "Polygon", "coordinates": _round_rings(rings)},
                              "note": note, "by": "migrated", "at": saved_at})
    stats["keep-outs"] = len(keep_outs)

    model, wind = convert_settings(settings.get("turbine"))
    rules, carried = convert_rules(settings.get("constraints"))
    stats["carried-constraints"] = carried
    patch = {"turbine": model, "wind": wind, "rules": rules}
    return turbines, keep_outs, patch, carried, stats


def remaining_sections(sections, layout, stats):
    """`carried.sections` after this conversion: turbines, no-go, constraints and the turbine settings leave when
    fully converted; wind data (rose, GWA, NASA) keeps the settings section carried for the Wind slice."""
    out = list(sections)
    drop = set()
    if stats["skipped"] == 0:
        drop.add("turbines")
    if stats["no-go-skipped"] == 0:
        drop.add("no_go")
    if not stats["carried-constraints"]:
        drop.add("constraints")
    t = ((layout.get("settings") or {}).get("turbine")) or {}
    if not t.get("wind_rose") and not any(t.get(k) for k in WIND_KEYS) and not _truthy(t.get("terrain_enabled")):
        drop.add("wind-and-turbine-settings")
    return [s for s in out if s not in drop]
