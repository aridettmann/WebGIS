"""Build the dwelling candidate index (web-gis-data/index/dwellings.sqlite) from the building cluster centres.

Contract: docs/aoi-model.md, "Dwellings contract" and "Dwellings (as built)".

    candidates(id TEXT PRIMARY KEY, lon REAL, lat REAL, dwelling INTEGER, class TEXT,
               count_150m INTEGER, component_n INTEGER, other_n INTEGER, max_span_m REAL)
    INDEX candidates_lat_lon(lat, lon)          -- the bbox lookup
    meta(key TEXT PRIMARY KEY, value TEXT)

`id` is the source's `cluster_id` (stable, e.g. C000123). `lon/lat` are GDA2020 (EPSG:7844), x = longitude.
Every cluster centre is a candidate, as in the old app (its `dwelling_source` was layer 382 = these centres,
imported within the search distance with no filter on `dwelling` or `class`).

    python tools/build_dwelling_index.py                     # default source from tools/tiles.config.json
    python tools/build_dwelling_index.py --force             # replace an existing index
    python tools/build_dwelling_index.py --out <scratch>/dwellings.sqlite --limit 1000

The source is only read. The index is written to a temporary file next to the target and renamed into
place at the end, so a failed build never leaves a half-written index. An existing index is replaced only
with --force. Runs under QGIS's Python (GDAL `osgeo`); started with ordinary `python` it re-starts itself
there (see qgis_python.py). No network access.
"""
import argparse
import json
import os
import sqlite3
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from qgis_python import ensure_osgeo  # noqa: E402

REPO = Path(__file__).resolve().parent.parent
FIELDS = ("dwelling", "class", "count_150m", "component_n", "other_n", "max_span_m")
SCHEMA = """
CREATE TABLE candidates(id TEXT PRIMARY KEY, lon REAL NOT NULL, lat REAL NOT NULL, dwelling INTEGER,
                        class TEXT, count_150m INTEGER, component_n INTEGER, other_n INTEGER, max_span_m REAL);
CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT);
"""


def default_source():
    cfg = json.loads((REPO / "tools" / "tiles.config.json").read_text(encoding="utf-8"))
    entry = next(layer for layer in cfg["layers"] if layer["id"] == "building-cluster-centres")
    root = cfg["settings"]["roots"][entry["source"]["root"]]
    return str(Path(root) / entry["source"]["path"]), entry["source"]["layer"]


def default_output():
    try:
        cfg = json.loads((REPO / "webgis.config.json").read_text(encoding="utf-8"))
        return cfg["dwellingIndexPath"]
    except (OSError, KeyError, ValueError):
        return r"C:\Users\ari.dettmann_bec\code\web-gis-data\index\dwellings.sqlite"


def parse_args(argv):
    src, layer = default_source()
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--source", default=src, help="cluster centre point file (read only)")
    p.add_argument("--layer", default=layer)
    p.add_argument("--id-field", default="cluster_id")
    p.add_argument("--version", default=None,
                   help="dwellings_version for meta; default building-clusters-<source file date>")
    p.add_argument("--out", default=default_output())
    p.add_argument("--force", action="store_true", help="replace an existing index")
    p.add_argument("--limit", type=int, default=0, help="only the first N rows (testing)")
    return p.parse_args(argv)


def build(args):
    from osgeo import gdal, ogr, osr
    gdal.UseExceptions()
    ogr.UseExceptions()

    out = Path(args.out)
    if out.exists() and not args.force:
        raise SystemExit(f"{out} exists. Use --force to replace it.")
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_name(out.name + ".building")
    for extra in ("", "-journal", "-wal", "-shm"):
        Path(str(tmp) + extra).unlink(missing_ok=True)

    ds = gdal.OpenEx(args.source, gdal.OF_VECTOR | gdal.OF_READONLY)
    layer = ds.GetLayerByName(args.layer)
    if layer is None:
        raise SystemExit(f"Layer {args.layer!r} not found in {args.source}")
    defn = layer.GetLayerDefn()
    names = [defn.GetFieldDefn(i).GetName() for i in range(defn.GetFieldCount())]
    for field in (args.id_field, *FIELDS):
        if field not in names:
            raise SystemExit(f"Field {field!r} not in layer; fields: {', '.join(names)}")
    src_srs = layer.GetSpatialRef()
    if src_srs is None:
        raise SystemExit("Source layer has no coordinate reference system.")
    src_srs.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    lonlat = osr.SpatialReference()
    lonlat.ImportFromEPSG(7844)
    lonlat.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    to_lonlat = None if src_srs.IsSame(lonlat) else osr.CoordinateTransformation(src_srs, lonlat)

    db = sqlite3.connect(tmp)
    db.executescript("PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF;" + SCHEMA)
    started = time.time()
    rows = skipped = duplicates = 0
    batch, seen = [], set()
    layer.ResetReading()
    for feat in layer:
        if args.limit and rows >= args.limit:
            break
        rows += 1
        geom = feat.GetGeometryRef()
        cid = feat.GetField(args.id_field)
        if geom is None or geom.IsEmpty() or cid in (None, ""):
            skipped += 1
            continue
        cid = str(cid).strip()
        if cid in seen:
            duplicates += 1
            continue
        seen.add(cid)
        g = geom.Clone()
        g.FlattenTo2D()
        if g.GetGeometryType() != ogr.wkbPoint:
            raise SystemExit(f"{cid}: expected a point, found {g.GetGeometryName()}")
        if to_lonlat is not None:
            g.Transform(to_lonlat)
        lon, lat = round(g.GetX(), 7), round(g.GetY(), 7)
        batch.append((cid, lon, lat, *(feat.GetField(f) for f in FIELDS)))
        if len(batch) >= 10000:
            db.executemany("INSERT INTO candidates VALUES(?,?,?,?,?,?,?,?,?)", batch)
            batch.clear()
    db.executemany("INSERT INTO candidates VALUES(?,?,?,?,?,?,?,?,?)", batch)
    db.execute("CREATE INDEX candidates_lat_lon ON candidates(lat, lon)")
    count, = db.execute("SELECT count(*) FROM candidates").fetchone()
    by_class = dict(db.execute("SELECT coalesce(class, ''), count(*) FROM candidates GROUP BY 1").fetchall())
    source_date = datetime.fromtimestamp(Path(args.source).stat().st_mtime).strftime("%Y-%m-%d")
    version = args.version or f"building-clusters-{source_date}"
    meta = {
        "dwellings_version": version,
        "dwellings_source": str(args.source),
        "dwellings_layer": args.layer,
        "id_field": args.id_field,
        "dwellings_count": str(count),
        "count_by_class": json.dumps(by_class, sort_keys=True),
        "source_rows_read": str(rows),
        "source_rows_skipped": str(skipped),
        "duplicate_ids_skipped": str(duplicates),
        "candidate_rule": "every cluster centre (old app: dwelling_source 382, no filter)",
        "coordinates": "lon/lat GDA2020 (EPSG:7844), 7 decimals",
        "built_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "built_by": "tools/build_dwelling_index.py",
    }
    db.executemany("INSERT INTO meta VALUES(?,?)", meta.items())
    db.commit()
    db.close()
    ds = None
    if out.exists():
        out.unlink()
    os.replace(tmp, out)
    print(f"Wrote {out}: {count:,} candidates ({rows:,} rows read, {skipped} skipped, {duplicates} duplicate ids) "
          f"in {time.time() - started:.0f} s; version {version}; by class {by_class}")


def main(argv=None):
    ensure_osgeo()
    build(parse_args(sys.argv[1:] if argv is None else argv))


if __name__ == "__main__":
    main()
