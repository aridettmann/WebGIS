"""Build the land index (web-gis-data/index/land.sqlite) from a property polygon layer.

Contract: docs/aoi-model.md, "Land index".

    properties(pfi TEXT PRIMARY KEY, wkb BLOB, area_ha REAL, propnum TEXT, lga TEXT,
               minx, miny, maxx, maxy)
    meta(key TEXT PRIMARY KEY, value TEXT)

`wkb` is plain ISO WKB in longitude/latitude (GDA2020, EPSG:7844, x = longitude), at full
source precision. `area_ha` is measured in EPSG:7855 (GDA2020 / MGA zone 55). The bbox
columns are in lon/lat. Several source rows with the same PFI are merged (union).

Interim build (default source = the "properties" entry in tiles.config.json, read only):

    python tools/build_land_index.py --version interim-10ha-2026-11-19

Later, from the full Vicmap Property download:

    python tools/build_land_index.py --source <path>/vicmap-property.gpkg --layer properties \
        --pfi-field prop_pfi --version vicmap-property-<date> --force

The source is only read. The index is written to a temporary file next to the target and
renamed into place at the end, so a failed build never leaves a half-written index. An
existing index is replaced only with --force.

Runs under QGIS's Python (GDAL `osgeo`); started with ordinary `python` it re-starts itself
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
SCHEMA = """
CREATE TABLE properties(pfi TEXT PRIMARY KEY, wkb BLOB NOT NULL, area_ha REAL NOT NULL,
                        propnum TEXT, lga TEXT, minx REAL, miny REAL, maxx REAL, maxy REAL);
CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT);
"""


def default_source():
    cfg = json.loads((REPO / "tools" / "tiles.config.json").read_text(encoding="utf-8"))
    entry = next(layer for layer in cfg["layers"] if layer["id"] == "properties")
    root = cfg["settings"]["roots"][entry["source"]["root"]]
    return str(Path(root) / entry["source"]["path"]), entry["source"]["layer"]


def default_output():
    try:
        cfg = json.loads((REPO / "webgis.config.json").read_text(encoding="utf-8"))
        return cfg["landIndexPath"]
    except (OSError, KeyError, ValueError):
        return r"C:\Users\ari.dettmann_bec\code\web-gis-data\index\land.sqlite"


def parse_args(argv):
    src, layer = default_source()
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--source", default=src, help="property polygon file (read only)")
    p.add_argument("--layer", default=layer, help="layer name in the source")
    p.add_argument("--pfi-field", default="prop_pfi")
    p.add_argument("--propnum-field", default="prop_propnum", help="'' to leave empty")
    p.add_argument("--lga-field", default="prop_lga_code", help="'' to leave empty")
    p.add_argument("--version", default=None,
                   help="properties_version written to meta, e.g. interim-10ha-2026-11-19 or vicmap-property-2026-11-20")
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
    for field in (args.pfi_field, args.propnum_field, args.lga_field):
        if field and field not in names:
            raise SystemExit(f"Field {field!r} not in layer; fields: {', '.join(names)}")
    # Read only the fields we need (faster on wide layers).
    layer.SetIgnoredFields([n for n in names if n not in {args.pfi_field, args.propnum_field, args.lga_field}])

    src_srs = layer.GetSpatialRef()
    if src_srs is None:
        raise SystemExit("Source layer has no coordinate reference system.")
    src_srs.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    lonlat = osr.SpatialReference(); lonlat.ImportFromEPSG(7844)
    lonlat.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    mga = osr.SpatialReference(); mga.ImportFromEPSG(7855)
    mga.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    to_lonlat = osr.CoordinateTransformation(src_srs, lonlat)
    to_mga = None if src_srs.IsSame(mga) else osr.CoordinateTransformation(src_srs, mga)
    src_is_lonlat = src_srs.IsSame(lonlat)

    db = sqlite3.connect(tmp)
    db.executescript("PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF;" + SCHEMA)
    started = time.time()
    total = layer.GetFeatureCount()
    rows = merged = skipped = 0
    batch = []

    def flush():
        db.executemany("INSERT INTO properties VALUES(?,?,?,?,?,?,?,?,?)", batch)
        batch.clear()

    seen = set()
    duplicates = {}
    layer.ResetReading()
    for feat in layer:
        if args.limit and rows >= args.limit:
            break
        rows += 1
        geom = feat.GetGeometryRef()
        pfi = feat.GetField(args.pfi_field)
        if geom is None or geom.IsEmpty() or pfi in (None, ""):
            skipped += 1
            continue
        pfi = str(pfi).strip()
        if pfi in seen:
            # Keep duplicates aside and merge them at the end (rare).
            duplicates.setdefault(pfi, []).append(geom.Clone())
            continue
        seen.add(pfi)
        g = geom.Clone()
        g.FlattenTo2D()
        area_geom = g.Clone()
        if to_mga is not None:
            area_geom.Transform(to_mga)
        area_ha = area_geom.GetArea() / 10000.0
        if not src_is_lonlat:
            g.Transform(to_lonlat)
        minx, maxx, miny, maxy = g.GetEnvelope()
        propnum = feat.GetField(args.propnum_field) if args.propnum_field else None
        lga = feat.GetField(args.lga_field) if args.lga_field else None
        batch.append((pfi, bytes(g.ExportToIsoWkb()), area_ha, propnum, lga, minx, miny, maxx, maxy))
        if len(batch) >= 5000:
            flush()
            if rows % 50000 < 5000:
                print(f"  {rows:,}/{total:,} rows, {time.time() - started:.0f} s", flush=True)
    flush()

    # Merge duplicate PFIs: union of every source shape for that PFI.
    for pfi, extras in duplicates.items():
        wkb, = db.execute("SELECT wkb FROM properties WHERE pfi=?", (pfi,)).fetchone()
        first = ogr.CreateGeometryFromWkb(bytes(wkb))
        parts = []
        for e in extras:
            e.FlattenTo2D()
            if not src_is_lonlat:
                e.Transform(to_lonlat)
            parts.append(e)
        union = first
        for e in parts:
            union = union.Union(e)
        mg = union.Clone(); mg.Transform(osr.CoordinateTransformation(lonlat, mga))
        minx, maxx, miny, maxy = union.GetEnvelope()
        db.execute("UPDATE properties SET wkb=?, area_ha=?, minx=?, miny=?, maxx=?, maxy=? WHERE pfi=?",
                   (bytes(union.ExportToIsoWkb()), mg.GetArea() / 10000.0, minx, miny, maxx, maxy, pfi))
        merged += len(extras)

    count, = db.execute("SELECT count(*) FROM properties").fetchone()
    version = args.version or ("land-" + datetime.now().strftime("%Y-%m-%d"))
    meta = {
        "properties_version": version,
        "properties_source": str(args.source),
        "properties_layer": args.layer,
        "pfi_field": args.pfi_field,
        "properties_count": str(count),
        "source_rows_read": str(rows),
        "source_rows_skipped_no_pfi_or_geometry": str(skipped),
        "duplicate_pfi_rows_merged": str(merged),
        "geometry": "ISO WKB, lon/lat GDA2020 (EPSG:7844, x=longitude)",
        "area": "area_ha in EPSG:7855",
        "built_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "built_by": "tools/build_land_index.py",
    }
    db.executemany("INSERT INTO meta VALUES(?,?)", meta.items())
    db.commit()
    db.close()
    ds = None
    if out.exists():
        out.unlink()
    os.replace(tmp, out)
    print(f"Wrote {out}: {count:,} properties ({rows:,} rows read, {skipped} skipped, "
          f"{merged} duplicate rows merged) in {time.time() - started:.0f} s; version {version}")


def main(argv=None):
    ensure_osgeo()
    build(parse_args(sys.argv[1:] if argv is None else argv))


if __name__ == "__main__":
    main()
