"""Build the land rules index (web-gis-data/index/land-rules.sqlite): the source shapes of the rules that cut
the land available for turbines (docs/aoi-model.md, "Turbines and available land contract").

    features(key TEXT, id TEXT, kind TEXT, cx INTEGER, cy INTEGER,
             minx REAL, miny REAL, maxx REAL, maxy REAL, g TEXT)
    INDEX features_cell(key, cx, cy)            -- the bbox lookup
    meta(key TEXT PRIMARY KEY, value TEXT)

One row per source shape, or per piece of it: a shape larger than one 0.05° cell is cut at the cell lines
(buffering the pieces and joining them gives exactly the buffer of the whole shape, so nothing is lost),
which keeps every row smaller than a cell. `cx, cy` is the cell of the row's lower-left corner, so a box query
reads the cells of the box plus one cell to the left and below. `g` is a GeoJSON geometry (lon/lat GDA2020,
EPSG:7844, 6 decimals, about 10 cm), stored as text so the server can send it without parsing it.

Rules (key: what, source, old app layer):
  wetlands            wetland polygons: modelled Brolga breeding wetlands (408) and wetlands of international /
                      national / state significance (409, 410, 411). The row id starts with the old layer number
                      ("408:17", "411:5:2" for a piece), so the two families (and the three significances) can be
                      told apart; a wetland cut into pieces shares the "<layer>:<fid>" part.
  watercourses        mapped watercourse lines, major and high hierarchy (431)
  transmission        electricity transmission lines (448), clipped to Victoria and its borders
  roads               named road centre-lines (430). The old layer is called "Road 250m buffer" but holds the
                      centre-lines; the old app buffered them by the rule's distance (200 m).
  airports            airport centres: the middle vertex of each runway (384, as the 5 km display layer) and
                      each airport point (387). Points; the app draws circles of the rule's distance.
  brolgaGoldenPlains  Golden Plains 2023 Brolga buffers (old local layer 10001), polygons used as drawn
  brolgaWillatook     Willatook Brolga published 2026 areas (old local layers 10009-10011), polygons as drawn

Reference shapes (shown in the Brolga & wetlands section; they never cut land):
  brolgaBreeding      Brolga breeding records, Breeding 100 and 25 as one category (403, 404), points; column `a`
                      keeps {year, date, accM} (start_year, startdate, max_acc_km x 1000); "25"/"100" are the
                      source's accuracy classes (under / at least 500 m), not ages
  brolgaSightings     Brolga sighting records, Sighting 100 and 25 as one category (405, 406), points
  brolgaFlocking      Brolga flocking areas (420), polygons (a land rule since 21 Nov 2026)
  substationOutlines  existing substation footprints (446, KML lines), with {name}
Transmission rows keep {name, kv} in column `a` (capacitykv) for the Grid section's "Nearest line: 220 kV, 4.2 km".

    python tools/build_land_rules_index.py                  # all rules, default sources
    python tools/build_land_rules_index.py --force          # replace an existing index
    python tools/build_land_rules_index.py --out <scratch>/land-rules.sqlite --only airports,wetlands

Sources are only read. The index is written to a temporary file next to the target and renamed into place at
the end; an existing index is replaced only with --force. Runs under QGIS's Python (GDAL `osgeo`); started
with ordinary `python` it re-starts itself there (see qgis_python.py). No network access.
"""
import argparse
import json
import math
import os
import sqlite3
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from qgis_python import ensure_osgeo  # noqa: E402

REPO = Path(__file__).resolve().parent.parent
CELL = 0.05
DECIMALS = 6
SCHEMA = """
CREATE TABLE features(key TEXT NOT NULL, id TEXT NOT NULL, kind TEXT NOT NULL, cx INTEGER NOT NULL, cy INTEGER NOT NULL,
                      minx REAL NOT NULL, miny REAL NOT NULL, maxx REAL NOT NULL, maxy REAL NOT NULL, g TEXT NOT NULL,
                      a TEXT);
CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT);
"""
PROJECTS = Path(r"C:\Users\ari.dettmann_bec\OneDrive - ACCIONA S.A\Documents\Wind Farm Prospecting\01 Projects")
# Old app custom sources (projects.sqlite `sources`, numbers 10001 and 10009-10011), read only.
GOLDEN_PLAINS = PROJECTS / "03 Brolga Wetlands Editor" / "04 Data and outputs" / \
    "Golden_Plains_2023_Brolga_Polygons_2026-10-27_v3" / "Golden Plains 2023 Brolga buffers.gpkg"
WILLATOOK = PROJECTS / "16 Local Web Prospecting Workbench" / "04 Data and outputs" / \
    "Willatook_Brolga_Published_Setbacks_2026-11-10_v1" / "data"
WILLATOOK_FILES = [
    (10009, "Willatook Brolga - Breeding wetland buffers - published 2026.geojson"),
    (10010, "Willatook Brolga - Foraging movement corridors - published 2026.geojson"),
    (10011, "Willatook Brolga - Potential breeding buffers 300m - published 2026.geojson"),
]
#: Same box the transmission tiles are clipped to (Victoria plus border regions).
VIC_BOX = (139.5, -39.6, 150.6, -33.4)


def tiles_source(cfg, layer_id):
    entry = next(layer for layer in cfg["layers"] if layer.get("id") == layer_id)
    root = cfg["settings"]["roots"][entry["source"]["root"]]
    return str(Path(root) / entry["source"]["path"]), entry["source"].get("layer")


def sources():
    """[(key, old layer number, path, layer name or None, kind, how)] in build order."""
    cfg = json.loads((REPO / "tools" / "tiles.config.json").read_text(encoding="utf-8"))
    out = []
    for number, lid in ((408, "brolga-breeding-wetlands"), (409, "wetlands-international"), (410, "wetlands-national"),
                        (411, "wetlands-state")):
        path, layer = tiles_source(cfg, lid)
        out.append(("wetlands", number, path, layer, "polygon", "as-is"))
    path, layer = tiles_source(cfg, "watercourses")
    out.append(("watercourses", 431, path, layer, "line", "as-is"))
    path, layer = tiles_source(cfg, "transmission-lines")
    out.append(("transmission", 448, path, layer, "line", "vic-box"))
    path, layer = tiles_source(cfg, "road-buffers-250m")
    out.append(("roads", 430, path, layer, "line", "as-is"))
    path, layer = tiles_source(cfg, "airport-buffers-5km")
    out.append(("airports", 384, path, layer, "point", "runway-middle"))
    path, layer = tiles_source(cfg, "airports")
    out.append(("airports", 387, path, layer, "point", "as-is"))
    out.append(("brolgaGoldenPlains", 10001, str(GOLDEN_PLAINS), "brolga_buffers_2023_p38", "polygon", "as-is"))
    for number, name in WILLATOOK_FILES:
        out.append(("brolgaWillatook", number, str(WILLATOOK / name), None, "polygon", "as-is"))
    # Brolga records (403/404 breeding, 405/406 sightings): the 25 and 100 layers sit beside 403/405 locally.
    path403, layer403 = tiles_source(cfg, "brolga-breeding-records")
    path405, layer405 = tiles_source(cfg, "brolga-sighting-records")
    for key, numbers, path, layer in (("brolgaBreeding", (403, 404), path403, layer403), ("brolgaSightings", (405, 406), path405, layer405)):
        for number in numbers:
            p = Path(path).with_name(f"layer-{number:04d}.gpkg")
            out.append((key, number, str(p), layer, "point", "as-is"))
    path, layer = tiles_source(cfg, "brolga-flocking-areas")
    out.append(("brolgaFlocking", 420, path, layer, "polygon", "as-is"))
    path, layer = tiles_source(cfg, "substation-outlines")
    out.append(("substationOutlines", 446, path, layer, "line", "as-is"))
    return out


def default_output():
    try:
        cfg = json.loads((REPO / "webgis.config.json").read_text(encoding="utf-8"))
        return cfg["landRulesIndexPath"]
    except (OSError, KeyError, ValueError):
        return r"C:\Users\ari.dettmann_bec\code\web-gis-data\index\land-rules.sqlite"


def parse_args(argv):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--out", default=default_output())
    p.add_argument("--force", action="store_true", help="replace an existing index")
    p.add_argument("--only", default="", help="comma-separated rule keys (testing)")
    p.add_argument("--version", default=None, help="land_rules_version for meta; default land-rules-<today>")
    return p.parse_args(argv)


# ---------------------------------------------------------------------------------------------
# Geometry helpers (pure Python where possible, so they are unit-tested without GDAL).
# ---------------------------------------------------------------------------------------------
def r6(v):
    return round(v, DECIMALS)


def clean_line(points):
    """Rounded points without consecutive repeats; None when fewer than two remain."""
    out = []
    for x, y in points:
        p = [r6(x), r6(y)]
        if not out or out[-1] != p:
            out.append(p)
    return out if len(out) >= 2 else None


def clean_ring(points):
    """Rounded closed ring without consecutive repeats; None when it has no area left."""
    out = clean_line(points)
    if not out:
        return None
    if out[0] != out[-1]:
        out.append(list(out[0]))
    return out if len(out) >= 4 else None


def cell_of(minx, miny):
    return math.floor(minx / CELL), math.floor(miny / CELL)


def cells_needed(minx, miny, maxx, maxy):
    """Cell boxes a shape is cut into, or None when it fits in one cell's size already."""
    if maxx - minx <= CELL and maxy - miny <= CELL:
        return None
    boxes = []
    for i in range(math.floor(minx / CELL), math.floor(maxx / CELL) + 1):
        for j in range(math.floor(miny / CELL), math.floor(maxy / CELL) + 1):
            boxes.append((i * CELL, j * CELL, (i + 1) * CELL, (j + 1) * CELL))
    return boxes


def middle_vertex(points):
    """The runway centre the 5 km display layer uses: ST_PointN(geom, (n + 1) / 2), 1-based."""
    return points[(len(points) + 1) // 2 - 1]


# ---------------------------------------------------------------------------------------------
# GDAL part.
# ---------------------------------------------------------------------------------------------
def geojson_parts(g, ogr):
    """(kind, GeoJSON geometry dict) for one OGR geometry, flattened to simple parts; [] when empty."""
    t = ogr.GT_Flatten(g.GetGeometryType())
    if t == ogr.wkbPoint:
        return [("point", {"type": "Point", "coordinates": [r6(g.GetX()), r6(g.GetY())]})]
    if t == ogr.wkbLineString:
        line = clean_line(g.GetPoints() or [])
        return [("line", {"type": "LineString", "coordinates": line})] if line else []
    if t == ogr.wkbPolygon:
        rings = []
        for k in range(g.GetGeometryCount()):
            ring = clean_ring(g.GetGeometryRef(k).GetPoints() or [])
            if ring is None:
                if k == 0:
                    return []
                continue
            rings.append(ring)
        return [("polygon", {"type": "Polygon", "coordinates": rings})] if rings else []
    if t in (ogr.wkbMultiPoint, ogr.wkbMultiLineString, ogr.wkbMultiPolygon, ogr.wkbGeometryCollection):
        out = []
        for k in range(g.GetGeometryCount()):
            out.extend(geojson_parts(g.GetGeometryRef(k), ogr))
        return out
    return []


def bbox_of(geometry):
    xs, ys = [], []

    def walk(c):
        if c and isinstance(c[0], (int, float)):
            xs.append(c[0]); ys.append(c[1])
        else:
            for x in c:
                walk(x)
    walk(geometry["coordinates"])
    return min(xs), min(ys), max(xs), max(ys)


def record_attributes(feat):
    """What a Brolga record row keeps besides its point (column `a`, JSON): the year and date it was made
    (`start_year`, `startdate`) and its stated location accuracy in metres (`max_acc_km`), when the source has them.
    Nothing personal (no observer, no notes)."""
    names = {feat.GetFieldDefnRef(i).GetName() for i in range(feat.GetFieldCount())}
    out = {}
    if "start_year" in names and feat.IsFieldSetAndNotNull("start_year"):
        out["year"] = int(feat.GetField("start_year"))
    if "startdate" in names and feat.IsFieldSetAndNotNull("startdate"):
        out["date"] = str(feat.GetField("startdate"))[:10]
    if "max_acc_km" in names and feat.IsFieldSetAndNotNull("max_acc_km"):
        out["accM"] = round(float(feat.GetField("max_acc_km")) * 1000)
    return json.dumps(out, separators=(",", ":")) if out else None


def line_attributes(feat):
    """Transmission lines and substation outlines keep their name and voltage (column `a`): {name, kv}."""
    names = {feat.GetFieldDefnRef(i).GetName().lower(): feat.GetFieldDefnRef(i).GetName() for i in range(feat.GetFieldCount())}
    out = {}
    if "name" in names and feat.IsFieldSetAndNotNull(names["name"]):
        out["name"] = str(feat.GetField(names["name"])).strip()[:120]
    if "capacitykv" in names and feat.IsFieldSetAndNotNull(names["capacitykv"]):
        try:
            out["kv"] = float(feat.GetField(names["capacitykv"]))
        except (TypeError, ValueError):
            pass
    return json.dumps(out, separators=(",", ":")) if out else None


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

    only = {k.strip() for k in args.only.split(",") if k.strip()}
    lonlat = osr.SpatialReference()
    lonlat.ImportFromEPSG(7844)
    lonlat.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    vic = ogr.CreateGeometryFromWkt("POLYGON(({0} {1},{2} {1},{2} {3},{0} {3},{0} {1}))".format(*VIC_BOX))

    db = sqlite3.connect(tmp)
    db.executescript("PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF;" + SCHEMA)
    meta = {}
    counts = {}
    started = time.time()
    for key, number, path, layer_name, kind, how in sources():
        if only and key not in only:
            continue
        t0 = time.time()
        if not Path(path).exists():
            print(f"  {key} {number}: source not found, rule left without data: {path}")
            meta[f"source_{number}"] = json.dumps({"key": key, "path": path, "missing": True})
            continue
        ds = gdal.OpenEx(path, gdal.OF_VECTOR | gdal.OF_READONLY)
        layer = ds.GetLayerByName(layer_name) if layer_name else ds.GetLayer(0)
        if layer is None:
            raise SystemExit(f"{key}: layer {layer_name!r} not found in {path}")
        src = layer.GetSpatialRef()
        if src is None:
            src = osr.SpatialReference()
            src.ImportFromEPSG(4326)  # GeoJSON without a crs member is lon/lat (RFC 7946)
        src.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
        to_lonlat = None if src.IsSame(lonlat) else osr.CoordinateTransformation(src, lonlat)
        rows, read, cut, batch = 0, 0, 0, []
        layer.ResetReading()
        for feat in layer:
            read += 1
            g = feat.GetGeometryRef()
            if g is None or g.IsEmpty():
                continue
            g = g.Clone()
            g.FlattenTo2D()
            if to_lonlat is not None:
                g.Transform(to_lonlat)
            fid = f"{number}:{feat.GetFID()}"
            attrs = (record_attributes(feat) if key in ("brolgaBreeding", "brolgaSightings")
                     else line_attributes(feat) if key in ("transmission", "substationOutlines") else None)
            if how == "runway-middle":
                if ogr.GT_Flatten(g.GetGeometryType()) != ogr.wkbLineString or g.GetPointCount() == 0:
                    continue
                x, y = middle_vertex(g.GetPoints())
                g = ogr.Geometry(ogr.wkbPoint)
                g.AddPoint_2D(x, y)
            if how == "vic-box":
                if not g.Intersects(vic):
                    continue
            minx, maxx, miny, maxy = g.GetEnvelope()
            boxes = cells_needed(minx, miny, maxx, maxy) if kind != "point" else None
            if boxes is None:
                pieces = [g]
            else:
                pieces = []
                cut += 1
                for b in boxes:
                    box = ogr.CreateGeometryFromWkt("POLYGON(({0} {1},{2} {1},{2} {3},{0} {3},{0} {1}))".format(*b))
                    if not g.Intersects(box):
                        continue
                    piece = g.Intersection(box)
                    if piece is not None and not piece.IsEmpty():
                        pieces.append(piece)
            k = 0
            for piece in pieces:
                for part_kind, geometry in geojson_parts(piece, ogr):
                    if part_kind != kind:
                        continue  # a cut polygon can leave a stray edge or point on the cell line
                    bx = bbox_of(geometry)
                    cx, cy = cell_of(bx[0], bx[1])
                    pid = fid if (boxes is None and k == 0 and len(pieces) == 1) else f"{fid}:{k}"
                    k += 1
                    batch.append((key, pid, kind, cx, cy, *bx, json.dumps(geometry, separators=(",", ":")), attrs))
            if len(batch) >= 20000:
                db.executemany("INSERT INTO features VALUES(?,?,?,?,?,?,?,?,?,?,?)", batch)
                rows += len(batch)
                batch.clear()
        db.executemany("INSERT INTO features VALUES(?,?,?,?,?,?,?,?,?,?,?)", batch)
        rows += len(batch)
        ds = None
        counts[key] = counts.get(key, 0) + rows
        date = datetime.fromtimestamp(Path(path).stat().st_mtime).strftime("%Y-%m-%d")
        meta[f"source_{number}"] = json.dumps({"key": key, "path": path, "layer": layer_name, "date": date,
                                               "features_read": read, "rows": rows, "cut": cut, "how": how})
        print(f"  {key} {number}: {read:,} features -> {rows:,} rows ({cut:,} cut at cell lines) "
              f"in {time.time() - t0:.0f} s", flush=True)
    db.execute("CREATE INDEX features_cell ON features(key, cx, cy)")
    version = args.version or f"land-rules-{datetime.now().strftime('%Y-%m-%d')}"
    meta.update({
        "land_rules_version": version,
        "counts": json.dumps(counts, sort_keys=True),
        "cell_deg": str(CELL),
        "coordinates": f"lon/lat GDA2020 (EPSG:7844), {DECIMALS} decimals",
        "built_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "built_by": "tools/build_land_rules_index.py",
    })
    db.executemany("INSERT INTO meta VALUES(?,?)", meta.items())
    db.commit()
    db.close()
    if out.exists():
        out.unlink()
    os.replace(tmp, out)
    print(f"Wrote {out} ({out.stat().st_size / 1e6:.0f} MB) in {time.time() - started:.0f} s; version {version}; "
          f"rows {counts}")


def main(argv=None):
    ensure_osgeo()
    build(parse_args(sys.argv[1:] if argv is None else argv))


if __name__ == "__main__":
    main()
