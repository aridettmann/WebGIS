"""Old app wetlands -> `wetlands[]` records of a version file (docs/aoi-model.md, "Brolga & wetlands contract").

Only wetlands with a decision become records: the old `status` is `wetland` or `not_wetland` (not `unchecked`).
The old `habitat` alone is not a decision: the old app set it to `potential` for every wetland imported from the
modelled Brolga breeding wetlands (layer 408), and an unchecked wetland had the plain 50 m whatever its habitat
(`wetland_rules.buffer_distance`). Mapping: not_wetland -> `not-wetland`; wetland + breeding -> `breeding`;
wetland + potential -> `possible-breeding`; any other wetland -> `wetland`.

Each record is matched to a wetland of the land rules index by shape (the old wetlands came from per-AOI copies
whose ids do not survive): the index wetland overlapping it most, when the overlap is at least 80 % of both. An
unmatched wetland keeps its own outline (one record per polygon part). Old reviewer names are never copied; the
old `evidence` text (typed by a person) becomes the note. This module never prints notes; reports are counts only.
Pure Python apart from the injected matcher (GDAL in `IndexMatcher`).
"""
import hashlib
import json
import sqlite3

ANSWER = {"breeding": "breeding", "potential": "possible-breeding"}
MIN_OVERLAP = 0.8


def answer_of(status, habitat):
    """The new answer for an old decision, or None for an undecided (unchecked) wetland."""
    if status == "not_wetland":
        return "not-wetland"
    if status == "wetland":
        return ANSWER.get(habitat, "wetland")
    return None


def plain_setback(old_settings):
    """(plain wetland distance in metres, old "wetland only" mode) from the old layout settings.

    With reviewed wetlands the old app ignored the constraint row's own buffer and gave every wetland
    max(`wetland_setback_m`, its review distance) (`review_geometry.wetland_buffers`), which is the new plain distance.
    The old "wetland only" mode (one distance for every wetland) has no equivalent; it is reported, not converted.
    """
    s = old_settings if isinstance(old_settings, dict) else {}
    try:
        m = float(s.get("wetland_setback_m", 50))
    except (TypeError, ValueError):
        m = 50.0
    if m != m:
        m = 50.0
    m = max(0.0, min(5000.0, m))
    return (int(m) if m == int(m) else m), s.get("wetland_mode") == "wetland"


def record_id(variation_id, old_id, part=None):
    h = hashlib.sha256(f"{variation_id}|{old_id}|{part}".encode()).hexdigest()[:12]
    return f"wl-{h}"


def _parts(geometry):
    if not isinstance(geometry, dict):
        return []
    if geometry.get("type") == "Polygon":
        return [geometry.get("coordinates") or []]
    if geometry.get("type") == "MultiPolygon":
        return list(geometry.get("coordinates") or [])
    return []


def _round(rings):
    return [[[round(float(p[0]), 7), round(float(p[1]), 7)] for p in ring] for ring in rings]


def convert_layout(layout, variation_id, matcher, saved_at, normalise_time=lambda t: t):
    """(records, stats) for one old layout. `matcher(geometry)` -> index wetland id ("408:17") or None."""
    feats = (((layout.get("layers") or {}).get("wetlands") or {}).get("features")) or []
    stats = {"old-wetlands": len(feats), "untouched": 0, "converted": 0, "matched": 0, "own-outline": 0,
             "duplicates-skipped": 0, "no-outline": 0}
    by_source, records = {}, []
    for f in feats:
        props = f.get("properties") or {}
        answer = answer_of(props.get("status"), props.get("habitat"))
        if answer is None:
            stats["untouched"] += 1
            continue
        geometry = f.get("geometry")
        parts = _parts(geometry)
        if not parts:
            stats["no-outline"] += 1
            continue
        at = normalise_time(props.get("reviewed_at")) or saved_at
        base = {"answer": answer, "by": "migrated", "at": at}
        evidence = props.get("evidence")
        if isinstance(evidence, str) and evidence.strip():
            base["note"] = evidence.strip()[:1000]
        source_id = matcher(geometry)
        old_id = f.get("id") or props.get("source_id")
        if source_id:
            earlier = by_source.get(source_id)
            rec = {"id": record_id(variation_id, old_id), "sourceId": source_id, **base}
            if earlier is not None:
                stats["duplicates-skipped"] += 1
                if str(rec["at"]) > str(earlier["at"]):
                    records[records.index(earlier)] = rec
                    by_source[source_id] = rec
                continue
            by_source[source_id] = rec
            records.append(rec)
            stats["matched"] += 1
        else:
            for k, rings in enumerate(parts):
                records.append({"id": record_id(variation_id, old_id, k), "sourceId": None,
                                "geometry": {"type": "Polygon", "coordinates": _round(rings)}, **base})
            stats["own-outline"] += 1
    stats["converted"] = len(records)
    return records, stats


class IndexMatcher:
    """Matches an old wetland outline to the land rules index's wetlands (pieces joined per wetland), by overlap
    in EPSG:7855. Needs GDAL (`osgeo`); read only."""

    def __init__(self, path):
        from osgeo import ogr, osr
        self.ogr = ogr
        self.db = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
        row = self.db.execute("SELECT value FROM meta WHERE key='land_rules_version'").fetchone()
        self.version = row[0] if row else None
        src = osr.SpatialReference(); src.ImportFromEPSG(7844)
        dst = osr.SpatialReference(); dst.ImportFromEPSG(7855)
        for s in (src, dst):
            s.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
        self.to_mga = osr.CoordinateTransformation(src, dst)

    def _metric(self, geometry):
        g = self.ogr.CreateGeometryFromJson(json.dumps(geometry))
        if g is None:
            return None
        g = g.MakeValid() if not g.IsValid() else g
        g.Transform(self.to_mga)
        return g

    def __call__(self, geometry):
        old = self._metric(geometry)
        if old is None or old.IsEmpty() or old.GetArea() <= 0:
            return None
        o = self.ogr.CreateGeometryFromJson(json.dumps(geometry))
        minx, maxx, miny, maxy = o.GetEnvelope()
        rows = self.db.execute(
            "SELECT id, g FROM features WHERE key='wetlands' AND cx BETWEEN ? AND ? AND cy BETWEEN ? AND ? "
            "AND maxx >= ? AND minx <= ? AND maxy >= ? AND miny <= ?",
            (int(minx // 0.05) - 1, int(maxx // 0.05), int(miny // 0.05) - 1, int(maxy // 0.05), minx, maxx, miny, maxy),
        ).fetchall()
        pieces = {}
        for fid, g in rows:
            key = ":".join(fid.split(":")[:2])
            m = self._metric(json.loads(g))
            if m is None:
                continue
            pieces[key] = pieces[key].Union(m) if key in pieces else m
        best, best_score = None, 0.0
        for key, shape in sorted(pieces.items()):
            inter = shape.Intersection(old)
            if inter is None or inter.IsEmpty():
                continue
            a = inter.GetArea()
            score = min(a / old.GetArea(), a / shape.GetArea()) if shape.GetArea() > 0 else 0
            if score > best_score:
                best, best_score = key, score
        return best if best_score >= MIN_OVERLAP else None
