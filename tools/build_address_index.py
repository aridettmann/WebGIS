"""Build the address index (Vicmap Address points) for address search and addresses on properties.

Source (read only), the newest of:
  web-gis-data/downloads/vicmap-address/vicmap-address.gpkg   (tools/download_vicmap_address.py), or
  the old app's copy layer-0110.gpkg (open-data-platform:address_main, downloaded 21 Oct 2026, 4,230,488 points).
Output: an SQLite file (default: `addressIndexPath` of webgis.config.json, else web-gis-data/index/addresses.sqlite):
  addresses(id, pfi, property_pfi, address, locality, postcode, is_primary, lon, lat)   lon/lat GDA2020 (EPSG:7844)
  addresses_fts(text)   FTS5 text: the address in lower case plus short and long street-type words ("rd road")
  meta(key, value)      source, its date, counts, built_at
Indexes on property_pfi (addresses at a property) and lat/lon (nearest address).

    python tools/build_address_index.py                     # the full index (several minutes)
    python tools/build_address_index.py --out <file> --limit 20000           # a sample for testing
    python tools/build_address_index.py --out <file> --bbox 143.4,-38.4,143.9,-38.1

Never replaces an existing index unless --force. Runs under QGIS's Python (osgeo for the reprojection). No network.
"""
import argparse
import json
import re
import sqlite3
import struct
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import qgis_python  # noqa: E402

qgis_python.ensure_osgeo()

from osgeo import osr  # noqa: E402

REPO = Path(__file__).resolve().parents[1]
DATA = Path(r"C:\Users\ari.dettmann_bec\code\web-gis-data")

# Street types: long word <-> short word (both go in the search text, so either can be typed).
STREET_TYPES = {
    "road": "rd", "street": "st", "avenue": "ave", "lane": "ln", "drive": "dr", "court": "ct", "place": "pl",
    "crescent": "cres", "highway": "hwy", "parade": "pde", "terrace": "tce", "close": "cl", "boulevard": "bvd",
    "grove": "gr", "track": "trk", "square": "sq", "circuit": "cct", "esplanade": "esp", "way": "wy", "rise": "rise",
}
SHORT_TO_LONG = {v: k for k, v in STREET_TYPES.items()}


def search_text(address):
    words = re.findall(r"[a-z0-9]+", address.lower())
    extra = []
    for w in words:
        if w in STREET_TYPES:
            extra.append(STREET_TYPES[w])
        elif w in SHORT_TO_LONG:
            extra.append(SHORT_TO_LONG[w])
    return " ".join(words + extra)


def default_source():
    dl = DATA / "downloads" / "vicmap-address" / "vicmap-address.gpkg"
    if dl.exists() and (DATA / "downloads" / "vicmap-address" / "download.json").exists():
        meta = json.loads((DATA / "downloads" / "vicmap-address" / "download.json").read_text(encoding="utf-8"))
        if meta.get("complete"):
            return dl, "features", meta.get("downloaded")
    cfg = json.loads((REPO / "tools" / "tiles.config.json").read_text(encoding="utf-8"))
    local = Path(cfg["settings"]["roots"]["local"])
    return local / "layer-0110.gpkg", "features", "2026-10-21"


def default_out():
    try:
        cfg = json.loads((REPO / "webgis.config.json").read_text(encoding="utf-8"))
        if cfg.get("addressIndexPath"):
            return Path(cfg["addressIndexPath"])
    except (OSError, ValueError):
        pass
    return DATA / "index" / "addresses.sqlite"


def point_xy(blob):
    """x, y of a GeoPackage point blob (any envelope; little or big endian WKB)."""
    if not blob or blob[0:2] != b"GP":
        return None
    flags = blob[3]
    env = (flags >> 1) & 0b111
    off = 8 + [0, 32, 48, 48, 64][env]
    order = "<" if blob[off] == 1 else ">"
    gtype = struct.unpack(order + "I", blob[off + 1:off + 5])[0] % 1000
    if gtype != 1:
        return None
    return struct.unpack(order + "dd", blob[off + 5:off + 21])


def build(src, layer, src_date, out, limit=None, bbox=None, force=False):
    out = Path(out)
    if out.exists() and not force:
        raise SystemExit(f"{out} already exists; nothing was written (use --force to replace it).")
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_suffix(".building.sqlite")
    if tmp.exists():
        tmp.unlink()
    t0 = time.time()
    s = sqlite3.connect(Path(src).resolve().as_uri() + "?mode=ro", uri=True)
    srs = s.execute("SELECT srs_id FROM gpkg_geometry_columns WHERE table_name=?", (layer,)).fetchone()[0]
    src_srs = osr.SpatialReference()
    src_srs.ImportFromEPSG(int(srs))
    dst = osr.SpatialReference()
    dst.ImportFromEPSG(4326)
    for r in (src_srs, dst):
        r.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    tr = osr.CoordinateTransformation(src_srs, dst)
    inv = osr.CoordinateTransformation(dst, src_srs)
    where = ""
    params = []
    if bbox:
        w, so, e, n = bbox
        xs = [inv.TransformPoint(x, y)[:2] for x, y in ((w, so), (e, so), (e, n), (w, n))]
        rt = f"rtree_{layer}_geom"
        where = f'WHERE "_local_fid" IN (SELECT id FROM "{rt}" WHERE maxx >= ? AND minx <= ? AND maxy >= ? AND miny <= ?)'
        params = [min(p[0] for p in xs), max(p[0] for p in xs), min(p[1] for p in xs), max(p[1] for p in xs)]
    sql = f'SELECT pfi, property_pfi, ezi_address, locality_name, postcode, is_primary, geom FROM "{layer}" {where}'
    if limit:
        sql += f" LIMIT {int(limit)}"
    d = sqlite3.connect(tmp)
    d.executescript("""
        PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF;
        CREATE TABLE addresses (id INTEGER PRIMARY KEY, pfi TEXT, property_pfi TEXT, address TEXT, locality TEXT,
                                postcode TEXT, is_primary INTEGER, lon REAL, lat REAL);
        CREATE VIRTUAL TABLE addresses_fts USING fts5(text, content='', tokenize='unicode61');
        CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
    """)
    n = skipped = 0
    batch = []

    def flush():
        nonlocal batch
        if not batch:
            return
        pts = tr.TransformPoints([(b[6], b[7]) for b in batch])
        rows = [(b[0], b[1], b[2], b[3], b[4], b[5], round(p[0], 7), round(p[1], 7)) for b, p in zip(batch, pts)]
        cur = d.executemany("INSERT INTO addresses (pfi, property_pfi, address, locality, postcode, is_primary, lon, lat) VALUES (?,?,?,?,?,?,?,?)", rows)
        last = d.execute("SELECT max(id) FROM addresses").fetchone()[0]
        first = last - len(rows) + 1
        d.executemany("INSERT INTO addresses_fts (rowid, text) VALUES (?, ?)", [(first + i, search_text(f"{r[2]} {r[3]} {r[4]}")) for i, r in enumerate(rows)])
        batch = []

    for pfi, ppfi, addr, loc, pc, prim, geom in s.execute(sql, params):
        xy = point_xy(geom)
        if not xy or not addr:
            skipped += 1
            continue
        prim_v = 1 if str(prim).upper() in ("Y", "1", "TRUE", "P") else 0
        batch.append((str(pfi or ""), str(ppfi or "").lstrip("0") or None, str(addr).strip(), str(loc or "").strip(), str(pc or "").strip(), prim_v, xy[0], xy[1]))
        n += 1
        if len(batch) >= 50000:
            flush()
            d.commit()
            print(f"  {n:,} addresses ({time.time() - t0:.0f} s)", flush=True)
    flush()
    d.executescript("""
        CREATE INDEX addresses_property ON addresses(property_pfi);
        CREATE INDEX addresses_lat_lon ON addresses(lat, lon);
        INSERT INTO addresses_fts(addresses_fts) VALUES ('optimize');
    """)
    meta = {"source": str(src), "source_layer": layer, "source_date": src_date, "addresses": n, "skipped": skipped,
            "built_at": datetime.now(timezone.utc).isoformat(timespec="seconds"), "built_by": "tools/build_address_index.py",
            "coordinates": "lon/lat GDA2020 (EPSG:7844), 7 decimals", "sample": json.dumps({"limit": limit, "bbox": bbox})}
    d.executemany("INSERT INTO meta VALUES (?, ?)", [(k, str(v)) for k, v in meta.items()])
    d.commit()
    d.close()
    s.close()
    if out.exists():
        out.unlink()
    tmp.replace(out)
    print(json.dumps({**meta, "out": str(out), "bytes": out.stat().st_size, "seconds": round(time.time() - t0)}, indent=1))


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--source", help="a Vicmap Address GeoPackage (default: the download if complete, else the old app's copy)")
    p.add_argument("--layer", default="features")
    p.add_argument("--out", default=None)
    p.add_argument("--limit", type=int, default=None, help="only the first N points (testing)")
    p.add_argument("--bbox", default=None, help="west,south,east,north (testing)")
    p.add_argument("--force", action="store_true")
    a = p.parse_args(argv)
    src, layer, date = (Path(a.source), a.layer, None) if a.source else default_source()
    bbox = [float(v) for v in a.bbox.split(",")] if a.bbox else None
    build(src, layer, date, a.out or default_out(), a.limit, bbox, a.force)


if __name__ == "__main__":
    main()
