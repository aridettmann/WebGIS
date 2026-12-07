"""Build New South Wales's land index (web-gis-data/index/land-nsw.sqlite) from a copy of the NSW cadastre.

What an NSW property is, its id, and what is left out or flagged: tools/nsw_land.py. In short: by default one
Valuer General property (NSW "Property" layer: its lots dissolved together, like Vicmap Property); with
`--source lot`, one lot (lot/section/plan) per property, as Queensland. Crown reserves are flagged `reserve` and cannot
be chosen for AOIs; other Crown land, national parks / state forests and other types are flagged but selectable.

Same table as Victoria's land.sqlite and Queensland's land-qld.sqlite, so the server reads it the same way:

    properties(pfi TEXT PRIMARY KEY,   -- nsw-p<propid> (Property) or nsw-<lot_section_plan> (Lot)
               wkb BLOB,               -- ISO WKB, lon/lat GDA2020 (EPSG:7844)
               area_ha REAL,           -- measured in the MGA zone of the property's middle (EPSG:7854/7855/7856)
               propnum TEXT,           -- the NSW text: propid, or 1//DP123456
               lga TEXT,               -- not in the NSW layers: empty
               minx, miny, maxx, maxy, -- lon/lat box
               tenure TEXT, flag TEXT, locality TEXT, parts INTEGER, lot_area_ha REAL, epsg INTEGER,
               lots INTEGER,           -- lots in the property (Property: valnetlotcount), 1 for a lot
               reserve_share REAL)     -- share of the property inside the Crown Reserves file (null without it)
    meta(key TEXT PRIMARY KEY, value TEXT)   -- properties_version, counts, bounds ("w,s,e,n"), what was left out

Input (`--input`, read only, never changed): any file GDAL reads (GeoPackage, File Geodatabase, shapefile, GeoJSON;
pick the layer with --layer) or a folder of GeoJSON pages (*.geojson or *.geojson.gz, read in name order), in any
CRS (taken to GDA2020 lon/lat). Field names may be upper or lower case. Street addresses in the Property layer are
never copied. Optional `--reserves`: the Crown Reserves layer (same kinds of input).

The index is written to `<out>.building` and renamed at the end, so a failed build never leaves half a file; an
existing index is replaced only with --force. Runs under QGIS's Python (GDAL `osgeo`); with ordinary `python` it
re-starts itself there. No network.

    python tools/build_nsw_land_index.py                     # the 3 Dec 2026 Property download -> index/land-nsw.sqlite
    python tools/build_nsw_land_index.py --reserves <crown-reserves.gpkg>     # reserves from the Crown Reserves layer
    python tools/build_nsw_land_index.py --source lot --input <nsw-lots folder> --out <scratch>/land-nsw.sqlite --limit 5000
"""
import argparse
import json
import os
import sqlite3
import sys
import time
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from qgis_python import ensure_osgeo  # noqa: E402
import nsw_land  # noqa: E402

DATA = Path(r"C:\Users\ari.dettmann_bec\code\web-gis-data")
DEFAULT_OUT = DATA / "index" / "land-nsw.sqlite"
GRID_DEG = 0.05  # reserve lookup grid (about 5 km)
LONLAT_AS_IS = {"4326", "4283", "7844"}
FIELDS_READ = {"propid", "propertytype", "valnetlotcount", "dissolveparcelcount", "enddate", "lotidstring", "lotnumber",
               "sectionnumber", "planlabel", "classsubtype", "stratumlevel", "planlotarea", "planlotareaunits"}
DEFAULT_INPUT = DATA / "downloads" / "nsw" / "cadastre-properties-2026-12-03" / "12-property.gpkg"

SCHEMA = """
CREATE TABLE properties(pfi TEXT PRIMARY KEY, wkb BLOB NOT NULL, area_ha REAL NOT NULL,
                        propnum TEXT, lga TEXT, minx REAL, miny REAL, maxx REAL, maxy REAL,
                        tenure TEXT, flag TEXT, locality TEXT, parts INTEGER, lot_area_ha REAL, epsg INTEGER,
                        lots INTEGER, reserve_share REAL);
CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT);
"""
# The server finds properties in a box (neighbours a route crosses, properties near an AOI) with
# `maxx >= ? AND minx <= ? AND maxy >= ? AND miny <= ?`; without this index each lookup reads all 2.8 million rows
# (3-20 s on the laptop), with it about 0.1 s. Made after the rows are in (faster), about 130 MB.
BOX_INDEX = "CREATE INDEX IF NOT EXISTS properties_box ON properties(minx, maxx, miny, maxy)"


def parse_args(argv):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--source", choices=[nsw_land.SOURCE_PROPERTY, nsw_land.SOURCE_LOT], default=nsw_land.SOURCE_PROPERTY,
                   help="property (recommended: Valuer General properties) or lot (one lot per property)")
    p.add_argument("--input", default=str(DEFAULT_INPUT), help="the Property (or Lot) copy: a file GDAL reads or a folder of GeoJSON pages (default: the 3 Dec 2026 Property download)")
    p.add_argument("--layer", default=None, help="layer name inside --input (default: the first)")
    p.add_argument("--reserves", default=None, help="the Crown Reserves copy (file or folder); without it every Crown property is a reserve")
    p.add_argument("--reserves-layer", default=None)
    p.add_argument("--out", default=str(DEFAULT_OUT))
    p.add_argument("--version", default=None, help="properties_version (default nsw-<source>-<date of the input file>)")
    p.add_argument("--force", action="store_true", help="replace an existing index")
    p.add_argument("--limit", type=int, default=0, help="only the first N source rows (testing)")
    p.add_argument("--split-existing", default=None, metavar="INDEX",
                   help="only split far-apart properties in an index built before that rule (no other change)")
    return p.parse_args(argv)


def source_files(path):
    """The GDAL paths to read: the file itself, or a folder's GeoJSON pages in name order (gzip read in place)."""
    p = Path(path)
    if p.is_dir():
        pages = sorted(list(p.glob("*.geojson.gz")) + list(p.glob("*.geojson")) + list(p.glob("*.json.gz")))
        if not pages:
            raise SystemExit(f"No *.geojson or *.geojson.gz pages in {p}")
        return [("/vsigzip/" + str(f)) if f.name.endswith(".gz") else str(f) for f in pages]
    if not p.exists():
        raise SystemExit(f"{p} does not exist")
    return [("/vsigzip/" + str(p)) if p.name.endswith(".gz") and not p.name.endswith(".zip") else str(p)]


def read_features(path, layer_name, lonlat):
    """Yield (properties dict, OGR geometry in EPSG:7844 lon/lat) for every row of every source file."""
    from osgeo import gdal, ogr, osr
    for f in source_files(path):
        ds = gdal.OpenEx(f, gdal.OF_VECTOR | gdal.OF_READONLY)
        if ds is None:
            raise SystemExit(f"GDAL cannot open {f}")
        layer = ds.GetLayerByName(layer_name) if layer_name else ds.GetLayer(0)
        if layer is None:
            raise SystemExit(f"No layer {layer_name!r} in {f}")
        srs = layer.GetSpatialRef()
        transform = None
        if srs is not None:
            srs.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
            code = srs.GetAuthorityCode(None) if srs.IsGeographic() else None
            # Lon/lat in WGS84, GDA94 or GDA2020 is read as it is: the NSW services serve GDA2020 and the copies
            # labelled EPSG:4326 were asked for in WGS84, which ArcGIS answers without a datum shift (PROJ would move
            # them about 1.8 m). Projected copies (MGA, Web Mercator, NSW Lambert) are transformed.
            if code not in LONLAT_AS_IS and not srs.IsSame(lonlat):
                transform = osr.CoordinateTransformation(srs, lonlat)
        # Only the fields the rules read, by position (Feature.items() looks every field up by name: 10x slower over
        # millions of rows). Other fields, such as any address a copy may still carry, are never read.
        defn = layer.GetLayerDefn()
        wanted = [(defn.GetFieldDefn(i).GetName().lower(), i) for i in range(defn.GetFieldCount())
                  if defn.GetFieldDefn(i).GetName().lower() in FIELDS_READ]
        layer.SetIgnoredFields([defn.GetFieldDefn(i).GetName() for i in range(defn.GetFieldCount())
                                if defn.GetFieldDefn(i).GetName().lower() not in FIELDS_READ])
        for feat in layer:
            g = feat.GetGeometryRef()
            g = g.Clone() if g is not None else None
            if g is not None and transform is not None:
                g.Transform(transform)
            yield {name: feat.GetField(i) for name, i in wanted}, g
        ds = None


class Reserves:
    """The Crown Reserves polygons on a coarse grid, to measure how much of a property lies in them."""

    def __init__(self):
        self.cells = defaultdict(list)
        self.geoms = []

    def add(self, g):
        minx, maxx, miny, maxy = g.GetEnvelope()
        k = len(self.geoms)
        self.geoms.append((g, (minx, miny, maxx, maxy)))
        for cx in range(int(minx // GRID_DEG), int(maxx // GRID_DEG) + 1):
            for cy in range(int(miny // GRID_DEG), int(maxy // GRID_DEG) + 1):
                self.cells[(cx, cy)].append(k)

    def share(self, g):
        """Share (0-1) of a lon/lat polygon inside the reserves (areas compared in degrees: fine at property scale)."""
        area = g.GetArea()
        if area <= 0:
            return 0.0
        minx, maxx, miny, maxy = g.GetEnvelope()
        seen = set()
        inside = 0.0
        for cx in range(int(minx // GRID_DEG), int(maxx // GRID_DEG) + 1):
            for cy in range(int(miny // GRID_DEG), int(maxy // GRID_DEG) + 1):
                for k in self.cells.get((cx, cy), ()):
                    if k in seen:
                        continue
                    seen.add(k)
                    r, (rx0, ry0, rx1, ry1) = self.geoms[k]
                    if rx1 < minx or rx0 > maxx or ry1 < miny or ry0 > maxy:
                        continue
                    try:
                        cut = g.Intersection(r)
                    except Exception:  # noqa: BLE001 - an invalid source ring: skip that reserve
                        continue
                    if cut is not None and not cut.IsEmpty():
                        inside += cut.GetArea()
        return min(1.0, inside / area)


def load_reserves(path, layer_name, lonlat):
    from osgeo import ogr
    res = Reserves()
    for _props, g in read_features(path, layer_name, lonlat):
        if g is None or g.IsEmpty():
            continue
        g.FlattenTo2D()
        if g.GetGeometryType() not in (ogr.wkbPolygon, ogr.wkbMultiPolygon):
            continue
        if not g.IsValid():
            g = g.MakeValid() if hasattr(g, "MakeValid") else g.Buffer(0)
        res.add(g)
    return res


def polygons_only(g):
    """A (Multi)Polygon from whatever a union returned (lines and points dropped)."""
    from osgeo import ogr
    if g.GetGeometryType() in (ogr.wkbPolygon, ogr.wkbMultiPolygon):
        return g
    polys = ogr.Geometry(ogr.wkbMultiPolygon)
    for k in range(g.GetGeometryCount()):
        part = g.GetGeometryRef(k)
        if part.GetGeometryType() == ogr.wkbPolygon:
            polys.AddGeometry(part)
        elif part.GetGeometryType() == ogr.wkbMultiPolygon:
            for j in range(part.GetGeometryCount()):
                polys.AddGeometry(part.GetGeometryRef(j))
    return polys


def download_date(path):
    """The download's date: source.json `date` beside the input (the NSW downloads have one), else the file's date."""
    p = Path(path)
    for folder in (p.parent, p) if p.is_file() else (p, p.parent):
        try:
            return json.loads((folder / "source.json").read_text(encoding="utf-8"))["date"]
        except (OSError, ValueError, KeyError):
            pass
    try:
        return datetime.fromtimestamp(p.stat().st_mtime).strftime("%Y-%m-%d")
    except OSError:
        return datetime.now().strftime("%Y-%m-%d")


def lot_area_ha(props):
    """The plan's own lot area in hectares (planlotarea with its units), or None."""
    v = props.get("planlotarea")
    if not isinstance(v, (int, float)) or v <= 0:
        return None
    units = str(props.get("planlotareaunits") or "").strip().lower()
    if units in ("ha", "hectares", "h"):
        return float(v)
    if units in ("m2", "sqm", "m", "square metres", ""):
        return v / 10000.0
    return None


def lonlat_srs():
    from osgeo import osr
    srs = osr.SpatialReference()
    srs.ImportFromEPSG(7844)
    srs.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    return srs


def make_measure():
    """measure(g) -> (area_ha, epsg, box) of a lon/lat geometry, the area in the MGA zone of its middle."""
    from osgeo import osr
    lonlat = lonlat_srs()
    to_mga = {}
    for epsg in (7854, 7855, 7856):
        mga = osr.SpatialReference()
        mga.ImportFromEPSG(epsg)
        mga.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
        to_mga[epsg] = osr.CoordinateTransformation(lonlat, mga)

    def measure(g):
        minx, maxx, miny, maxy = g.GetEnvelope()
        epsg = nsw_land.mga_epsg((minx + maxx) / 2)
        m = g.Clone()
        m.Transform(to_mga[epsg])
        return m.GetArea() / 10000.0, epsg, (minx, miny, maxx, maxy)
    return measure


INSERT = "INSERT INTO properties VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)"


def split_far_apart(db, make_row):
    """Splits each property whose parts lie far apart into local groups (tools/nsw_land.py): the row is replaced by
    one row per group, `<id>-<n>`. make_row(new_id, shape, label, old_row_dict, n_parts) gives the new row.
    Returns (properties split, groups written)."""
    from osgeo import ogr
    split_props = split_groups = 0
    lim = nsw_land.SPLIT_ABOVE_DEG
    db.row_factory = sqlite3.Row
    wide = db.execute(f"SELECT * FROM properties WHERE maxx - minx > {lim} OR maxy - miny > {lim}").fetchall()
    db.row_factory = None
    for old in wide:
        old = dict(old)
        shape = ogr.CreateGeometryFromWkb(bytes(old["wkb"]))
        polys = ([shape.GetGeometryRef(k).Clone() for k in range(shape.GetGeometryCount())]
                 if shape.GetGeometryType() == ogr.wkbMultiPolygon else [shape])
        boxes = []
        for poly in polys:
            x0, x1, y0, y1 = poly.GetEnvelope()
            boxes.append((x0, y0, x1, y1))
        groups = nsw_land.group_boxes(boxes)
        if len(groups) < 2:
            continue
        db.execute("DELETE FROM properties WHERE pfi=?", (old["pfi"],))
        for k, group in enumerate(groups, 1):
            part = ogr.Geometry(ogr.wkbMultiPolygon)
            for i in group:
                part.AddGeometry(polys[i])
            label = f"{old['propnum']} (part {k} of {len(groups)})"
            db.execute(INSERT, make_row(f"{old['pfi']}-{k}", part, label, old, len(group)))
        split_props += 1
        split_groups += len(groups)
    return split_props, split_groups


def split_existing(path):
    """Applies the far-apart split to an index built before it existed (a copy is changed, then renamed in)."""
    import shutil
    from osgeo import ogr
    ogr.UseExceptions()
    out = Path(path)
    tmp = out.with_name(out.name + ".building")
    shutil.copyfile(out, tmp)
    measure = make_measure()
    db = sqlite3.connect(tmp)
    db.execute("PRAGMA journal_mode=OFF")

    def make_row(pid, shape, label, old, n_parts):
        area_ha, epsg, (minx, miny, maxx, maxy) = measure(shape)
        return (pid, bytes(shape.ExportToIsoWkb()), area_ha, label, old["lga"], minx, miny, maxx, maxy, old["tenure"],
                old["flag"], old["locality"], n_parts, old["lot_area_ha"], epsg, old["lots"], old["reserve_share"])
    props, groups = split_far_apart(db, make_row)
    meta = split_meta(props, groups)
    count, = db.execute("SELECT count(*) FROM properties").fetchone()
    meta["properties_count"] = str(count)
    meta["properties_by_flag"] = json.dumps({k or "private": v for k, v in sorted(db.execute("SELECT flag, count(*) FROM properties GROUP BY flag").fetchall())})
    meta["split_applied_at"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
    db.executemany("INSERT OR REPLACE INTO meta VALUES(?,?)", meta.items())
    db.execute(BOX_INDEX)
    db.commit()
    db.close()
    os.replace(tmp, out)
    print(f"Split {props:,} properties with far-apart parts into {groups:,} local groups in {out}; {count:,} properties now", flush=True)
    return meta


def split_meta(props, groups):
    return {
        "far_apart_properties_split": str(props),
        "far_apart_groups": str(groups),
        "split_rule": f"a property wider or taller than {nsw_land.SPLIT_ABOVE_DEG} degrees is split into groups of parts "
                      f"within {nsw_land.GROUP_GAP_DEG} degrees of each other, ids <id>-<n> west to east",
    }


def build(args):
    from osgeo import ogr, osr
    ogr.UseExceptions()
    osr.UseExceptions()

    out = Path(args.out)
    if out.exists() and not args.force:
        raise SystemExit(f"{out} exists. Use --force to replace it.")
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_name(out.name + ".building")
    for extra in ("", "-journal", "-wal", "-shm"):
        Path(str(tmp) + extra).unlink(missing_ok=True)

    lonlat = lonlat_srs()
    measure = make_measure()

    started = time.time()
    reserves = None
    if args.reserves:
        reserves = load_reserves(args.reserves, args.reserves_layer, lonlat)
        print(f"  {len(reserves.geoms):,} Crown reserve polygons read, {time.time() - started:.0f} s", flush=True)
    else:
        print("  no --reserves file: every Crown property is treated as a reserve (not selectable)", flush=True)

    # Rows are written as they are read (the first row of each id); further rows of the same id (a property or lot
    # drawn in several parts) are kept aside and joined at the end, as Queensland's build does.
    db = sqlite3.connect(tmp)
    db.executescript("PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF;" + SCHEMA)
    insert = INSERT
    rows = 0
    skipped = Counter()
    base_flags = {}  # id -> flag before the reserve check
    extra_parts = {}  # id -> [wkb of further parts]
    shape_hash = {}  # id -> hash of its first row's shape
    extra_hashes = {}  # id -> hashes of its further parts
    repeats = 0
    batch = []

    def row_for(pid, shape, propnum, base_flag, tenure, n_parts, lot_ha, lots):
        share = reserves.share(shape) if reserves is not None else None
        flag = nsw_land.reserve_flag(base_flag, share, reserves is not None)
        area_ha, epsg, (minx, miny, maxx, maxy) = measure(shape)
        return (pid, bytes(shape.ExportToIsoWkb()), area_ha, propnum, None, minx, miny, maxx, maxy, tenure, flag,
                None, n_parts, lot_ha, epsg, lots, None if share is None else round(share, 4))

    for props, g in read_features(args.input, args.layer, lonlat):
        if args.limit and rows >= args.limit:
            break
        rows += 1
        kept, pid, propnum, why = nsw_land.classify(args.source, props)
        if not kept:
            skipped[why] += 1
            continue
        if g is None or g.IsEmpty():
            skipped[nsw_land.SKIP_NO_GEOMETRY] += 1
            continue
        g.FlattenTo2D()
        if g.GetGeometryType() not in (ogr.wkbPolygon, ogr.wkbMultiPolygon):
            skipped[nsw_land.SKIP_NO_GEOMETRY] += 1
            continue
        wkb = bytes(g.ExportToIsoWkb())
        digest = hash(wkb)
        if pid in base_flags:
            # NSW repeats a "superlot" property's whole shape once per lot (one property of 1,143 lots has 1,144
            # identical rows): an exact repeat adds nothing, so only a different part is kept for joining.
            if digest == shape_hash[pid] or digest in extra_hashes.setdefault(pid, set()):
                repeats += 1
                continue
            extra_hashes[pid].add(digest)
            extra_parts.setdefault(pid, []).append(wkb)
            continue
        base_flags[pid] = why
        shape_hash[pid] = digest
        low = nsw_land.lower_keys(props)
        if args.source == nsw_land.SOURCE_PROPERTY:
            ptype = nsw_land._int(low.get("propertytype"))
            tenure = nsw_land.PROPERTY_TYPE_WORDS.get(ptype, "Unknown")
            lots = nsw_land._int(low.get("valnetlotcount")) or nsw_land._int(low.get("dissolveparcelcount"))
            lot_ha = None
        else:
            tenure, lots, lot_ha = "Lot", 1, lot_area_ha(low)
        batch.append(row_for(pid, g, propnum, why, tenure, 1, lot_ha, lots))
        if len(batch) >= 5000:
            db.executemany(insert, batch)
            batch.clear()
        if rows % 250000 == 0:
            print(f"  {rows:,} rows read, {len(base_flags):,} properties, {time.time() - started:.0f} s", flush=True)
    db.executemany(insert, batch)
    batch.clear()
    if not base_flags:
        db.close()
        Path(tmp).unlink(missing_ok=True)
        raise SystemExit(f"No properties found in {args.input} (rows read: {rows:,}; left out: {dict(skipped)})")

    # Properties in several parts: one shape (the union; if GDAL cannot join them, the parts side by side).
    union_failed = merged_rows = 0
    if extra_parts:
        print(f"  joining {len(extra_parts):,} properties drawn in several parts", flush=True)
    for pid, extras in extra_parts.items():
        wkb, propnum, tenure, lot_ha, lots = db.execute(
            "SELECT wkb, propnum, tenure, lot_area_ha, lots FROM properties WHERE pfi=?", (pid,)).fetchone()
        geoms = [ogr.CreateGeometryFromWkb(bytes(wkb))] + [ogr.CreateGeometryFromWkb(e) for e in extras]
        try:
            shape = geoms[0]
            for p in geoms[1:]:
                shape = shape.Union(p)
            if shape is None or shape.IsEmpty():
                raise ValueError("empty union")
        except Exception:  # noqa: BLE001 - invalid source rings: keep every part as drawn
            union_failed += 1
            shape = ogr.Geometry(ogr.wkbMultiPolygon)
            for p in geoms:
                if p.GetGeometryType() == ogr.wkbMultiPolygon:
                    for k in range(p.GetGeometryCount()):
                        shape.AddGeometry(p.GetGeometryRef(k))
                else:
                    shape.AddGeometry(p)
        shape = polygons_only(shape)
        row =row_for(pid, shape, propnum, base_flags[pid], tenure, len(geoms), lot_ha, lots)
        db.execute("DELETE FROM properties WHERE pfi=?", (pid,))
        db.execute(insert, row)
        merged_rows += len(extras)

    # Properties whose parts lie far apart: one property per local group of parts (tools/nsw_land.py).
    split_props, split_groups = split_far_apart(db, lambda pid, part, label, old, n: row_for(
        pid, part, label, base_flags[old["pfi"]], old["tenure"], n, old["lot_area_ha"], old["lots"]))
    if split_props:
        print(f"  split {split_props:,} properties with far-apart parts into {split_groups:,} local groups", flush=True)

    flags = Counter(dict(db.execute("SELECT flag, count(*) FROM properties GROUP BY flag").fetchall()))
    multi = len(extra_parts)
    count, = db.execute("SELECT count(*) FROM properties").fetchone()
    w, s, e, n_ = db.execute("SELECT min(minx), min(miny), max(maxx), max(maxy) FROM properties").fetchone()
    total_ha, = db.execute("SELECT sum(area_ha) FROM properties").fetchone()
    stamp = download_date(args.input)
    version = args.version or f"nsw-{args.source}-{stamp}"
    meta = {
        "properties_version": version,
        "state": "nsw",
        "properties_source": f"NSW cadastre, {'Property (Valuer General properties)' if args.source == nsw_land.SOURCE_PROPERTY else 'Lot'} layer: {Path(args.input).name}",
        "property_rule": ("one Valuer General property per property (its lots dissolved; rows of one propid joined)"
                          if args.source == nsw_land.SOURCE_PROPERTY else
                          "one lot (lot/section/plan) per property; parts of one lot joined; strata and stratum lots left out")
                         + "; see tools/nsw_land.py",
        "source": args.source,
        "pfi_field": "propid as nsw-p<propid>" if args.source == nsw_land.SOURCE_PROPERTY else "lotidstring as nsw-<lot_section_plan>",
        "reserves_source": Path(args.reserves).name if args.reserves else "none: every Crown property treated as a reserve",
        "reserve_rule": f"flag 'reserve' (not selectable for AOIs) when at least {nsw_land.RESERVE_SHARE:.0%} of the property lies in Crown reserves",
        "properties_count": str(count),
        "properties_by_flag": json.dumps({k or "private": v for k, v in sorted(flags.items())}),
        "properties_total_ha": f"{total_ha or 0:.0f}",
        "source_rows_read": str(rows),
        "source_rows_left_out": json.dumps(dict(sorted(skipped.items()))),
        "multi_part_rows_merged": str(merged_rows),
        "multi_part_properties": str(multi),
        "multi_part_union_failed": str(union_failed),
        "repeated_rows_skipped": str(repeats),
        **split_meta(split_props, split_groups),
        "bounds": f"{w},{s},{e},{n_}",
        "geometry": "ISO WKB, lon/lat GDA2020 (EPSG:7844, x=longitude)",
        "area": "area_ha in the GDA2020 MGA zone of each property's middle (EPSG:7854/7855/7856; column epsg)",
        "built_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "built_by": "tools/build_nsw_land_index.py",
        "note": "Preliminary prospecting information only. No owner details or street addresses.",
    }
    db.executemany("INSERT INTO meta VALUES(?,?)", meta.items())
    db.execute(BOX_INDEX)
    db.commit()
    db.close()
    if out.exists():
        out.unlink()
    os.replace(tmp, out)
    print(f"Wrote {out}: {count:,} properties ({rows:,} rows read; left out {dict(skipped)}; "
          f"{merged_rows:,} extra parts joined into {multi:,} properties, {union_failed} kept unjoined; {repeats:,} exact repeats skipped; "
          f"flags {dict(flags)}) in {time.time() - started:.0f} s; version {version}", flush=True)
    return meta


def main(argv=None):
    ensure_osgeo()
    args = parse_args(sys.argv[1:] if argv is None else argv)
    if args.split_existing:
        split_existing(args.split_existing)
    else:
        build(args)


if __name__ == "__main__":
    main()
