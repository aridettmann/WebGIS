"""Old app connection routes and proposed substations -> `routes[]` / `substations[]` of a version file, plus
`settings.grid.routeM` (docs/aoi-model.md, "Grid (as built)").

Old routes live in `layout.layers.routes` (LineString features with name/route_name, buffer_m, and derived counts
the new app works out again); old proposed substations would be in `layout.layers.substations` (none were saved in
the old data). Only names, positions and the route distance come across; reports give counts only.
Pure Python, unit-tested with made-up payloads.
"""
import hashlib

MAX_NAME = 80


def _id(prefix, variation_id, old_id, i):
    return f"{prefix}-" + hashlib.sha256(f"{variation_id}|{old_id}|{i}".encode()).hexdigest()[:10]


def _name(props, *keys, fallback):
    for k in keys:
        v = props.get(k)
        if isinstance(v, str) and v.strip():
            return v.strip()[:MAX_NAME]
    return fallback


def _lines(geometry):
    if not isinstance(geometry, dict):
        return []
    if geometry.get("type") == "LineString":
        return [geometry.get("coordinates") or []]
    if geometry.get("type") == "MultiLineString":
        return list(geometry.get("coordinates") or [])
    return []


def _num(v):
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return f if f == f else None


def convert_layout(layout, variation_id):
    """(routes, substations, grid settings or None, stats)."""
    layers = layout.get("layers") or {}
    routes, subs = [], []
    stats = {"old-routes": 0, "routes": 0, "old-substations": 0, "substations": 0, "skipped": 0}
    buffers = []
    for i, f in enumerate(((layers.get("routes") or {}).get("features")) or []):
        stats["old-routes"] += 1
        props = f.get("properties") or {}
        parts = [[[float(p[0]), float(p[1])] for p in line if isinstance(p, (list, tuple)) and len(p) >= 2] for line in _lines(f.get("geometry"))]
        parts = [p for p in parts if len(p) >= 2]
        if not parts:
            stats["skipped"] += 1
            continue
        base = _name(props, "name", "route_name", fallback=f"Connection route {len(routes) + 1}")
        for k, coords in enumerate(parts):
            routes.append({"id": _id("rt", variation_id, f.get("id") or props.get("fid") or i, k),
                           "name": base if len(parts) == 1 else f"{base} ({k + 1})"[:MAX_NAME],
                           "coordinates": [[round(x, 7), round(y, 7)] for x, y in coords]})
        b = _num(props.get("buffer_m"))
        if b is not None and 0 <= b <= 5000:
            buffers.append(b)
        stats["routes"] += 1
    for i, f in enumerate(((layers.get("substations") or {}).get("features")) or []):
        stats["old-substations"] += 1
        props = f.get("properties") or {}
        g = f.get("geometry") or {}
        c = g.get("coordinates") if g.get("type") == "Point" else None
        if not (isinstance(c, (list, tuple)) and len(c) >= 2):
            stats["skipped"] += 1
            continue
        subs.append({"id": _id("ss", variation_id, f.get("id") or i, 0),
                     "name": _name(props, "name", fallback=f"Substation {len(subs) + 1}"),
                     "lon": round(float(c[0]), 7), "lat": round(float(c[1]), 7)})
        stats["substations"] += 1
    grid = {"routeM": max(buffers)} if buffers else None
    return routes, subs, grid, stats
