"""NSW dwelling candidates (web-gis-data/index/dwellings-nsw.sqlite) for the Dwellings section of NSW AOIs.

Two local sources, both only read:

  1. The NSW map's dwelling candidates (tiles/nsw/building-cluster-centres-clip.pmtiles, built 3 Dec 2026 by
     tools/nsw/build_nsw_dwellings.py: Microsoft building footprints of 50 m2 or more grouped within 150 m, plus G-NAF
     addresses with no footprint within 250 m). Read back at zoom 14 (the file's most detailed zoom); each keeps its
     own id (NSWB..., NSWA...), so the Dwellings section and the map layer name the same points.
  2. NSW Spatial Services building points (Features of Interest, GeneralCulturalPoint classsubtype 5 = Building),
     downloads/nsw/foi-building-points-2026-12-07: those typed Dwelling (generalculturaltype 1) are the state's own
     mapped houses. A candidate with a mapped dwelling within 150 m says so in its `class`; a mapped dwelling with no
     candidate within 150 m becomes a candidate of its own (id NSWD<topoid>, class "NSW mapped dwelling"), so houses
     the footprint model missed are counted.

Same table as Victoria's dwellings.sqlite and Queensland's dwellings-qld.sqlite, so the server and the Dwellings section
use it unchanged:

    candidates(id TEXT PRIMARY KEY, lon REAL, lat REAL, dwelling INTEGER, class TEXT,
               count_150m INTEGER, component_n INTEGER, other_n INTEGER, max_span_m REAL)
    INDEX candidates_lat_lon(lat, lon)
    meta(key TEXT PRIMARY KEY, value TEXT)    -- dwellings_version, counts, bounds ("w,s,e,n")

`dwelling` is 1 for every candidate (none has been checked; the Dwellings section counts an unchecked building as a
house until someone says otherwise). `other_n` is the number of NSW mapped dwellings within 150 m. No addresses or
names are written. Candidates are not checked dwellings. Preliminary prospecting information only.

The index is written to `<out>.building` and renamed; an existing index is replaced only with --force. Runs under
QGIS's Python (GDAL's PMTiles and GeoPackage readers). No network.

    python tools/build_nsw_dwelling_index.py                 # about 5-15 minutes
    python tools/build_nsw_dwelling_index.py --no-foi        # the map's candidates only
"""
import argparse
import json
import math
import os
import sqlite3
import sys
import time
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from qgis_python import ensure_osgeo  # noqa: E402

DATA = Path(r"C:\Users\ari.dettmann_bec\code\web-gis-data")
DEFAULT_CANDIDATES = DATA / "tiles" / "nsw" / "building-cluster-centres-clip.pmtiles"
DEFAULT_FOI = DATA / "downloads" / "nsw" / "foi-building-points-2026-12-07" / "building-points-classsubtype5.gpkg"
DEFAULT_OUT = DATA / "index" / "dwellings-nsw.sqlite"
NEAR_M = 150.0
MAPPED = "NSW mapped dwelling"

SCHEMA = """
CREATE TABLE candidates(id TEXT PRIMARY KEY, lon REAL NOT NULL, lat REAL NOT NULL, dwelling INTEGER,
                        class TEXT, count_150m INTEGER, component_n INTEGER, other_n INTEGER, max_span_m REAL);
CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT);
"""


def read_points(path, zoom=None, where=None):
    """(lon, lat, attributes) of every point in a file GDAL reads (a PMTiles file at one zoom), in lon/lat."""
    from osgeo import gdal, ogr, osr
    gdal.UseExceptions()
    opts = [f"ZOOM_LEVEL={zoom}"] if zoom is not None and str(path).endswith(".pmtiles") else []
    ds = gdal.OpenEx(str(path), gdal.OF_VECTOR | gdal.OF_READONLY, open_options=opts)
    layer = ds.GetLayer(0)
    if where:
        layer.SetAttributeFilter(where)
    lonlat = osr.SpatialReference()
    lonlat.ImportFromEPSG(7844)
    lonlat.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    srs = layer.GetSpatialRef()
    transform = None
    if srs is not None:
        srs.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
        code = srs.GetAuthorityCode(None) if srs.IsGeographic() else None
        if code not in ("4326", "4283", "7844"):  # lon/lat read as is (see build_nsw_land_index.py)
            transform = osr.CoordinateTransformation(srs, lonlat)
    # Only the fields used, by position (Feature.items() looks every field up by name: slow over many points).
    defn = layer.GetLayerDefn()
    wanted = [(defn.GetFieldDefn(i).GetName(), i) for i in range(defn.GetFieldCount())
              if defn.GetFieldDefn(i).GetName() in ("cluster_id", "source", "count_150m", "max_span_m", "topoid")]
    out = []
    for f in layer:
        g = f.GetGeometryRef()
        if g is None:
            continue
        g = g.Clone()
        if transform is not None:
            g.Transform(transform)
        pts = [g.GetGeometryRef(k) for k in range(g.GetGeometryCount())] if g.GetGeometryCount() else [g]
        for p in pts:
            if p.GetGeometryType() in (ogr.wkbPoint, ogr.wkbPoint25D):
                out.append((p.GetX(), p.GetY(), {name: f.GetField(i) for name, i in wanted}))
                break
    ds = None
    return out


def map_candidates(rows):
    """The map's candidates, one per id (a point repeated in neighbouring tiles is kept once)."""
    seen = {}
    for lon, lat, a in rows:
        cid = str(a.get("cluster_id") or "").strip()
        if not cid or cid in seen:
            continue
        seen[cid] = {
            "id": cid, "lon": lon, "lat": lat, "dwelling": 1,
            "class": str(a.get("source") or "building outline"),
            "count_150m": int(a.get("count_150m") or 1), "max_span_m": float(a.get("max_span_m") or 0.0),
        }
    return list(seen.values())


class Grid:
    """Points on a grid of NEAR_M cells in local metres, to count neighbours within NEAR_M."""

    def __init__(self, pts):
        self.cells = defaultdict(list)
        for i, (lon, lat) in enumerate(pts):
            self.cells[self.key(lon, lat)].append((lon, lat))

    @staticmethod
    def key(lon, lat):
        return (int(math.floor(lon * 111320.0 * math.cos(math.radians(lat)) / NEAR_M)), int(math.floor(lat * 110574.0 / NEAR_M)))

    def count_near(self, lon, lat):
        kx, ky = self.key(lon, lat)
        kx_m = 111320.0 * math.cos(math.radians(lat))
        n = 0
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for x, y in self.cells.get((kx + dx, ky + dy), ()):
                    if math.hypot((x - lon) * kx_m, (y - lat) * 110574.0) <= NEAR_M:
                        n += 1
        return n


def combine(cands, mapped):
    """The map's candidates marked with the NSW mapped dwellings near them, plus the mapped dwellings no candidate is
    near. `mapped` is [(lon, lat, topoid)]."""
    near_mapped = Grid([(m[0], m[1]) for m in mapped])
    out = []
    for c in cands:
        n = near_mapped.count_near(c["lon"], c["lat"]) if mapped else 0
        out.append({**c, "other_n": n, "class": f"{c['class']} + {MAPPED}" if n else c["class"]})
    near_cand = Grid([(c["lon"], c["lat"]) for c in cands])
    added = 0
    for lon, lat, topoid in mapped:
        if near_cand.count_near(lon, lat):
            continue
        out.append({"id": f"NSWD{topoid}", "lon": lon, "lat": lat, "dwelling": 1, "class": MAPPED, "count_150m": 1,
                    "max_span_m": 0.0, "other_n": 1})
        added += 1
    return out, added


def write_index(cands, out, meta):
    tmp = out.with_name(out.name + ".building")
    for extra in ("", "-journal", "-wal", "-shm"):
        Path(str(tmp) + extra).unlink(missing_ok=True)
    db = sqlite3.connect(tmp)
    db.executescript("PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF;" + SCHEMA)
    db.executemany("INSERT OR IGNORE INTO candidates VALUES(?,?,?,?,?,?,?,?,?)",
                   ((c["id"], round(c["lon"], 7), round(c["lat"], 7), c["dwelling"], c["class"], c["count_150m"],
                     c["count_150m"], c.get("other_n", 0), round(c["max_span_m"], 1)) for c in cands))
    db.execute("CREATE INDEX candidates_lat_lon ON candidates(lat, lon)")
    count, = db.execute("SELECT count(*) FROM candidates").fetchone()
    w, s, e, n_ = db.execute("SELECT min(lon), min(lat), max(lon), max(lat) FROM candidates").fetchone()
    by_class = dict(db.execute("SELECT class, count(*) FROM candidates GROUP BY class").fetchall())
    meta = {**meta, "candidates_count": str(count), "count_by_class": json.dumps(by_class, sort_keys=True), "bounds": f"{w},{s},{e},{n_}"}
    db.executemany("INSERT INTO meta VALUES(?,?)", meta.items())
    db.commit()
    db.close()
    if out.exists():
        out.unlink()
    os.replace(tmp, out)
    return meta


def build(a):
    out = Path(a.out)
    if out.exists() and not a.force:
        raise SystemExit(f"{out} exists. Use --force to replace it.")
    out.parent.mkdir(parents=True, exist_ok=True)
    started = time.time()
    cands = map_candidates(read_points(a.candidates, zoom=a.zoom))
    print(f"  {len(cands):,} map candidates from {Path(a.candidates).name}, {time.time() - started:.0f} s", flush=True)
    mapped = []
    if not a.no_foi:
        rows = read_points(a.foi, where="generalculturaltype = 1")
        mapped = [(lon, lat, attrs.get("topoid")) for lon, lat, attrs in rows if attrs.get("topoid") is not None]
        print(f"  {len(mapped):,} NSW mapped dwellings from {Path(a.foi).name}, {time.time() - started:.0f} s", flush=True)
    combined, added = combine(cands, mapped)
    meta = write_index(combined, out, {
        "dwellings_version": a.version or ("nsw-clusters-2026-12-03" + ("" if a.no_foi else "+foi-2026-12-07")),
        "state": "nsw",
        "source": f"{Path(a.candidates).name} (Microsoft footprints, ODbL 1.0, + G-NAF addresses, read at zoom {a.zoom})"
                  + ("" if a.no_foi else f"; {Path(a.foi).name} (NSW Spatial Services building points typed Dwelling, CC BY 4.0)"),
        "map_candidates": str(len(cands)),
        "mapped_dwellings": str(len(mapped)),
        "mapped_dwellings_added": str(added),
        "rule": f"every map candidate (its own id); class says when an NSW mapped dwelling is within {NEAR_M:.0f} m (other_n = how many); "
                f"a mapped dwelling with no candidate within {NEAR_M:.0f} m is added (NSWD<topoid>); dwelling = 1 for all (unchecked)",
        "built_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "built_by": "tools/build_nsw_dwelling_index.py",
        "note": "Machine-made and mapped points, not checked. No addresses or names. Preliminary prospecting information only.",
    })
    print(f"Wrote {out}: {meta['candidates_count']} candidates ({len(cands):,} from the map, {added:,} NSW mapped dwellings added) "
          f"in {time.time() - started:.0f} s", flush=True)
    return meta


def parse_args(argv):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--candidates", default=str(DEFAULT_CANDIDATES), help="the map's candidate points (PMTiles or any GDAL file; read only)")
    p.add_argument("--zoom", type=int, default=14, help="the most detailed zoom of a PMTiles file")
    p.add_argument("--foi", default=str(DEFAULT_FOI), help="NSW building points (generalculturaltype 1 = Dwelling; read only)")
    p.add_argument("--no-foi", action="store_true", help="leave the NSW mapped dwellings out")
    p.add_argument("--version", default=None)
    p.add_argument("--out", default=str(DEFAULT_OUT))
    p.add_argument("--force", action="store_true")
    return p.parse_args(argv)


def main(argv=None):
    ensure_osgeo()
    build(parse_args(sys.argv[1:] if argv is None else argv))


if __name__ == "__main__":
    main()
