"""Build Queensland's land index (web-gis-data/index/land-qld.sqlite) from the DCDB download.

What a Queensland property is, and what is left out or flagged: tools/qld_land.py (one lot on plan per property,
multi-part lots merged; roads, easements, watercourses, unlinked, strata and volumetric parcels left out; leases,
reserves, state land and protected areas kept with a flag).

Same table as Victoria's land.sqlite (tools/build_land_index.py), so the server reads it the same way, plus a few
Queensland columns:

    properties(pfi TEXT PRIMARY KEY,   -- the lot on plan, e.g. 4MCK37107
               wkb BLOB,               -- ISO WKB, lon/lat GDA2020 (EPSG:7844), full source precision
               area_ha REAL,           -- measured in the MGA zone of the property's middle (EPSG:7854/7855/7856)
               propnum TEXT,           -- the lot on plan again (what the panels show as the property number)
               lga TEXT,               -- local authority (DCDB shire_name)
               minx, miny, maxx, maxy, -- lon/lat box
               tenure TEXT, flag TEXT, locality TEXT, parts INTEGER, lot_area_ha REAL, epsg INTEGER)
    meta(key TEXT PRIMARY KEY, value TEXT)   -- properties_version, counts, bounds ("w,s,e,n"), what was left out

Source: the raw pages of the DCDB download (869 gzip GeoJSON files, EPSG:7844), read in order; only read, never
changed. The index is written to `<out>.building` and renamed at the end, so a failed build never leaves half a file;
an existing index is replaced only with --force. Runs under QGIS's Python (GDAL `osgeo`); with ordinary `python` it
re-starts itself there. No network. Progress lines every 100 pages.

    python tools/build_qld_land_index.py                                  # all of Queensland (about 15-25 min)
    python tools/build_qld_land_index.py --pages 5 --out <scratch>/land-qld.sqlite     # a quick trial
"""
import argparse
import gzip
import json
import os
import sqlite3
import sys
import time
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from qgis_python import ensure_osgeo  # noqa: E402
import qld_land  # noqa: E402

DATA = Path(r"C:\Users\ari.dettmann_bec\code\web-gis-data")
DEFAULT_RAW = DATA / "downloads" / "qld" / "dcdb-cadastre-2026-12-03" / "raw"
DEFAULT_OUT = DATA / "index" / "land-qld.sqlite"

SCHEMA = """
CREATE TABLE properties(pfi TEXT PRIMARY KEY, wkb BLOB NOT NULL, area_ha REAL NOT NULL,
                        propnum TEXT, lga TEXT, minx REAL, miny REAL, maxx REAL, maxy REAL,
                        tenure TEXT, flag TEXT, locality TEXT, parts INTEGER, lot_area_ha REAL, epsg INTEGER);
CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT);
"""
BOX_INDEX = "CREATE INDEX IF NOT EXISTS properties_box ON properties(minx, maxx, miny, maxy)"


def parse_args(argv):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--raw", default=str(DEFAULT_RAW), help="folder of page-*.geojson.gz (read only)")
    p.add_argument("--out", default=str(DEFAULT_OUT))
    p.add_argument("--version", default=None, help="properties_version (default qld-dcdb-<download date>)")
    p.add_argument("--force", action="store_true", help="replace an existing index")
    p.add_argument("--pages", type=int, default=0, help="only the first N pages (testing)")
    return p.parse_args(argv)


def download_info(raw):
    """download.json beside the raw folder (date, checksums), or {}."""
    try:
        return json.loads((Path(raw).parent / "download.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def build(args):
    from osgeo import ogr, osr
    ogr.UseExceptions()
    osr.UseExceptions()

    out = Path(args.out)
    if out.exists() and not args.force:
        raise SystemExit(f"{out} exists. Use --force to replace it.")
    pages = sorted(Path(args.raw).glob("page-*.geojson.gz"))
    if args.pages:
        pages = pages[: args.pages]
    if not pages:
        raise SystemExit(f"No page-*.geojson.gz files in {args.raw}")
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_name(out.name + ".building")
    for extra in ("", "-journal", "-wal", "-shm"):
        Path(str(tmp) + extra).unlink(missing_ok=True)

    lonlat = osr.SpatialReference()
    lonlat.ImportFromEPSG(7844)
    lonlat.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    to_mga = {}
    for epsg in (7854, 7855, 7856):
        mga = osr.SpatialReference()
        mga.ImportFromEPSG(epsg)
        mga.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
        to_mga[epsg] = osr.CoordinateTransformation(lonlat, mga)

    def measure(g):
        """(area_ha, epsg, box) of a lon/lat geometry, the area in the MGA zone of its middle."""
        minx, maxx, miny, maxy = g.GetEnvelope()
        epsg = qld_land.mga_epsg((minx + maxx) / 2)
        m = g.Clone()
        m.Transform(to_mga[epsg])
        return m.GetArea() / 10000.0, epsg, (minx, miny, maxx, maxy)

    db = sqlite3.connect(tmp)
    db.executescript("PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF;" + SCHEMA)
    started = time.time()
    rows = 0
    skipped = Counter()
    flags = Counter()
    seen = set()
    extra_parts = {}  # lotplan -> [wkb of further parts]
    batch = []

    def flush():
        db.executemany("INSERT INTO properties VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", batch)
        batch.clear()

    for i, page in enumerate(pages, 1):
        with gzip.open(page, "rt", encoding="utf-8") as fh:
            features = json.load(fh).get("features", [])
        for f in features:
            rows += 1
            props = f.get("properties") or {}
            kept, why = qld_land.classify(props)
            if not kept:
                skipped[why] += 1
                continue
            geom = f.get("geometry")
            if not geom or not geom.get("coordinates"):
                skipped[qld_land.SKIP_NO_GEOMETRY] += 1
                continue
            g = ogr.CreateGeometryFromJson(json.dumps(geom))
            if g is None or g.IsEmpty():
                skipped[qld_land.SKIP_NO_GEOMETRY] += 1
                continue
            g.FlattenTo2D()
            lotplan = props["lotplan"].strip()
            if lotplan in seen:
                extra_parts.setdefault(lotplan, []).append(bytes(g.ExportToIsoWkb()))
                continue
            seen.add(lotplan)
            flags[why] += 1
            area_ha, epsg, (minx, miny, maxx, maxy) = measure(g)
            lot_area = props.get("lot_area")
            batch.append((lotplan, bytes(g.ExportToIsoWkb()), area_ha, lotplan, props.get("shire_name"),
                          minx, miny, maxx, maxy, props.get("tenure"), why, props.get("locality"), 1,
                          (lot_area / 10000.0) if isinstance(lot_area, (int, float)) else None, epsg))
            if len(batch) >= 5000:
                flush()
        if i % 100 == 0 or i == len(pages):
            print(f"  page {i:,}/{len(pages):,}: {rows:,} rows, {len(seen):,} properties, {time.time() - started:.0f} s", flush=True)
    flush()

    # Lots in several parts: one shape (the union of the parts; if GDAL cannot join them, the parts side by side).
    merged_rows = union_failed = 0
    print(f"  merging {len(extra_parts):,} lots in several parts", flush=True)
    for n, (lotplan, extras) in enumerate(extra_parts.items(), 1):
        wkb, = db.execute("SELECT wkb FROM properties WHERE pfi=?", (lotplan,)).fetchone()
        parts = [ogr.CreateGeometryFromWkb(bytes(wkb))] + [ogr.CreateGeometryFromWkb(e) for e in extras]
        try:
            union = parts[0]
            for p in parts[1:]:
                union = union.Union(p)
            if union is None or union.IsEmpty():
                raise ValueError("empty union")
        except Exception:  # noqa: BLE001 - invalid source rings: keep every part as drawn
            union_failed += 1
            union = ogr.Geometry(ogr.wkbMultiPolygon)
            for p in parts:
                if p.GetGeometryType() == ogr.wkbMultiPolygon:
                    for k in range(p.GetGeometryCount()):
                        union.AddGeometry(p.GetGeometryRef(k))
                else:
                    union.AddGeometry(p)
        if union.GetGeometryType() not in (ogr.wkbPolygon, ogr.wkbMultiPolygon):
            polys = ogr.Geometry(ogr.wkbMultiPolygon)
            for k in range(union.GetGeometryCount()):
                part = union.GetGeometryRef(k)
                if part.GetGeometryType() == ogr.wkbPolygon:
                    polys.AddGeometry(part)
            union = polys
        area_ha, epsg, (minx, miny, maxx, maxy) = measure(union)
        db.execute("UPDATE properties SET wkb=?, area_ha=?, minx=?, miny=?, maxx=?, maxy=?, parts=?, epsg=? WHERE pfi=?",
                   (bytes(union.ExportToIsoWkb()), area_ha, minx, miny, maxx, maxy, len(parts), epsg, lotplan))
        merged_rows += len(extras)
        if n % 20000 == 0:
            print(f"    {n:,}/{len(extra_parts):,} merged, {time.time() - started:.0f} s", flush=True)

    count, = db.execute("SELECT count(*) FROM properties").fetchone()
    w, s, e, n_ = db.execute("SELECT min(minx), min(miny), max(maxx), max(maxy) FROM properties").fetchone()
    by_flag = dict(db.execute("SELECT flag, count(*) FROM properties GROUP BY flag").fetchall())
    total_ha, = db.execute("SELECT sum(area_ha) FROM properties").fetchone()
    info = download_info(args.raw)
    version = args.version or f"qld-dcdb-{info.get('downloaded', datetime.now().strftime('%Y-%m-%d'))}"
    meta = {
        "properties_version": version,
        "state": "qld",
        "properties_source": "Queensland DCDB (cadastral parcels), downloaded " + str(info.get("downloaded", "?")),
        "properties_source_pages_sha256": str(info.get("pages_jsonl_sha256", "")),
        "pfi_field": "lotplan",
        "property_rule": "one lot on plan per property (base lots only; parts of the same lot merged); see tools/qld_land.py",
        "properties_count": str(count),
        "properties_by_flag": json.dumps({k or "freehold": v for k, v in sorted(by_flag.items(), key=lambda kv: kv[0] or "")}),
        "properties_total_ha": f"{total_ha or 0:.0f}",
        "source_rows_read": str(rows),
        "source_rows_left_out": json.dumps(dict(sorted(skipped.items()))),
        "multi_part_rows_merged": str(merged_rows),
        "multi_part_lots": str(len(extra_parts)),
        "multi_part_union_failed": str(union_failed),
        "bounds": f"{w},{s},{e},{n_}",
        "geometry": "ISO WKB, lon/lat GDA2020 (EPSG:7844, x=longitude)",
        "area": "area_ha in the GDA2020 MGA zone of each property's middle (EPSG:7854/7855/7856; column epsg)",
        "built_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "built_by": "tools/build_qld_land_index.py",
        "note": "Preliminary prospecting information only. No owner details.",
    }
    db.executemany("INSERT INTO meta VALUES(?,?)", meta.items())
    # Box index (8 Dec 2026): area lookups (neighbours, route crossings) took ~12 s without it; ~0.1 s with it.
    db.execute(BOX_INDEX)
    # R*Tree for area lookups (server landIndex.ts boxWhere); the plain index above only bounds one side.
    db.execute("CREATE VIRTUAL TABLE properties_rtree USING rtree(id, minx, maxx, miny, maxy)")
    db.execute("INSERT INTO properties_rtree SELECT rowid, minx, maxx, miny, maxy FROM properties WHERE minx IS NOT NULL")
    db.commit()
    db.close()
    if out.exists():
        out.unlink()
    os.replace(tmp, out)
    print(f"Wrote {out}: {count:,} properties ({rows:,} rows read; left out {dict(skipped)}; "
          f"{merged_rows:,} extra parts merged into {len(extra_parts):,} lots, {union_failed} kept unjoined) "
          f"in {time.time() - started:.0f} s; version {version}", flush=True)
    return meta


def main(argv=None):
    ensure_osgeo()
    build(parse_args(sys.argv[1:] if argv is None else argv))


if __name__ == "__main__":
    main()
