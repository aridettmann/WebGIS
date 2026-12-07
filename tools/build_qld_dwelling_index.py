"""Queensland dwelling candidates (web-gis-data/index/dwellings-qld.sqlite) from the Microsoft building points already
in the Queensland map (tiles/qld/qld-building-points-border.pmtiles), read back at their most detailed zoom.

Same table as Victoria's dwellings.sqlite (tools/build_dwelling_index.py), so the server and the Dwellings section use
it unchanged:

    candidates(id TEXT PRIMARY KEY, lon REAL, lat REAL, dwelling INTEGER, class TEXT,
               count_150m INTEGER, component_n INTEGER, other_n INTEGER, max_span_m REAL)
    INDEX candidates_lat_lon(lat, lon)
    meta(key TEXT PRIMARY KEY, value TEXT)    -- dwellings_version, counts, bounds ("w,s,e,n")

How (as New South Wales, tools/nsw/build_nsw_dwellings.py): every building of 50 m2 or more is a point; points within
150 m of each other are one group (a farmhouse with its sheds); each group is one candidate at the middle of its
buildings. `dwelling` is 1 for every group (none has been checked: the Dwellings section counts an unchecked building
as a house until someone says otherwise). Ids are Q0000001...; they change when the index is rebuilt, as Victoria's
cluster ids did.

Limits (say so to the owner): Microsoft's footprints are machine-made and unverified (sheds, tanks and bare ground
appear; new houses may be missing), there are no Queensland address points on this computer to add houses the model
missed, and the points carry no house/shed classification. Preliminary prospecting information only.

The tile file is only read. The index is written to `<out>.building` and renamed; an existing index is replaced only
with --force. Runs under QGIS's Python (GDAL's PMTiles reader, numpy). No network.

    python tools/build_qld_dwelling_index.py                 # about 5-10 minutes
"""
import argparse
import math
import os
import sqlite3
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from qgis_python import ensure_osgeo  # noqa: E402

DATA = Path(r"C:\Users\ari.dettmann_bec\code\web-gis-data")
DEFAULT_TILES = DATA / "tiles" / "qld" / "qld-building-points-border.pmtiles"
DEFAULT_OUT = DATA / "index" / "dwellings-qld.sqlite"
CLUSTER_M = 150.0
RELEASE = "2026-02-03"  # Microsoft Global ML Building Footprints release named in the layer's attribution
R = 6378137.0

SCHEMA = """
CREATE TABLE candidates(id TEXT PRIMARY KEY, lon REAL NOT NULL, lat REAL NOT NULL, dwelling INTEGER,
                        class TEXT, count_150m INTEGER, component_n INTEGER, other_n INTEGER, max_span_m REAL);
CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT);
"""


def mercator_to_lonlat(x, y):
    """Web Mercator metres -> lon/lat degrees (WGS84 sphere formula; within about a metre of GDA2020 here)."""
    return math.degrees(x / R), math.degrees(2 * math.atan(math.exp(y / R)) - math.pi / 2)


def read_points(tiles, zoom):
    """(lon, lat) of every building point in the tile file at one zoom, with tile-edge duplicates removed."""
    from osgeo import gdal, ogr
    gdal.UseExceptions()
    ds = gdal.OpenEx(str(tiles), gdal.OF_VECTOR | gdal.OF_READONLY, open_options=[f"ZOOM_LEVEL={zoom}"])
    layer = ds.GetLayer(0)
    seen = set()
    pts = []
    started = time.time()
    for n, f in enumerate(layer, 1):
        g = f.GetGeometryRef()
        if g is None:
            continue
        for k in range(max(1, g.GetGeometryCount())):
            p = g.GetGeometryRef(k) if g.GetGeometryCount() else g
            if p.GetGeometryType() not in (ogr.wkbPoint, ogr.wkbPoint25D):
                continue
            x, y = p.GetX(), p.GetY()
            key = (round(x * 2), round(y * 2))  # the same building in two tiles' buffers: within 0.5 m
            if key in seen:
                continue
            seen.add(key)
            pts.append(mercator_to_lonlat(x, y))
        if n % 500000 == 0:
            print(f"  read {n:,} features, {len(pts):,} buildings, {time.time() - started:.0f} s", flush=True)
    ds = None
    return pts


def candidates_from(points, radius=CLUSTER_M):
    """One candidate per group of buildings within `radius` m: (lon, lat, count, span_m)."""
    import numpy as np
    sys.path.insert(0, str(Path(__file__).resolve().parent / "nsw"))
    from build_nsw_dwellings import cluster  # single linkage on a grid (the NSW build's own)
    if not points:
        return []
    lon = np.array([p[0] for p in points])
    lat = np.array([p[1] for p in points])
    # Local metres (east-west scaled by each point's own latitude): fine for grouping at 150 m.
    xs = np.radians(lon) * R * np.cos(np.radians(lat))
    ys = np.radians(lat) * R
    groups = cluster(xs, ys, radius)
    out = []
    order = np.argsort(groups, kind="stable")
    g_sorted = groups[order]
    starts = np.flatnonzero(np.r_[True, g_sorted[1:] != g_sorted[:-1]])
    ends = np.r_[starts[1:], len(order)]
    for a, b in zip(starts, ends):
        idx = order[a:b]
        cx, cy = float(lon[idx].mean()), float(lat[idx].mean())
        kx = 111320.0 * math.cos(math.radians(cy))
        span = 0.0
        if len(idx) > 1:
            dx = (lon[idx].max() - lon[idx].min()) * kx
            dy = (lat[idx].max() - lat[idx].min()) * 110574.0
            span = math.hypot(dx, dy)
        out.append((cx, cy, int(len(idx)), round(span, 1)))
    out.sort(key=lambda c: (round(c[1], 3), c[0]))
    return out


def class_of(count):
    return "single building" if count == 1 else ("small group" if count <= 4 else "town or large group")


def write_index(cands, out, meta):
    tmp = out.with_name(out.name + ".building")
    for extra in ("", "-journal", "-wal", "-shm"):
        Path(str(tmp) + extra).unlink(missing_ok=True)
    db = sqlite3.connect(tmp)
    db.executescript("PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF;" + SCHEMA)
    db.executemany("INSERT INTO candidates VALUES(?,?,?,?,?,?,?,?,?)",
                   ((f"Q{i:07d}", round(lon, 7), round(lat, 7), 1, class_of(n), n, n, 0, span)
                    for i, (lon, lat, n, span) in enumerate(cands, 1)))
    db.execute("CREATE INDEX candidates_lat_lon ON candidates(lat, lon)")
    w, s, e, n_ = db.execute("SELECT min(lon), min(lat), max(lon), max(lat) FROM candidates").fetchone()
    meta = {**meta, "candidates_count": str(len(cands)), "bounds": f"{w},{s},{e},{n_}"}
    db.executemany("INSERT INTO meta VALUES(?,?)", meta.items())
    db.commit()
    db.close()
    if out.exists():
        out.unlink()
    os.replace(tmp, out)
    return meta


def main(argv=None):
    ensure_osgeo()
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--tiles", default=str(DEFAULT_TILES), help="the building points tile file (read only)")
    p.add_argument("--zoom", type=int, default=13, help="the most detailed zoom of that file")
    p.add_argument("--out", default=str(DEFAULT_OUT))
    p.add_argument("--force", action="store_true")
    a = p.parse_args(sys.argv[1:] if argv is None else argv)
    out = Path(a.out)
    if out.exists() and not a.force:
        raise SystemExit(f"{out} exists. Use --force to replace it.")
    started = time.time()
    points = read_points(Path(a.tiles), a.zoom)
    print(f"  {len(points):,} buildings of 50 m2 or more; grouping within {CLUSTER_M:.0f} m", flush=True)
    cands = candidates_from(points)
    meta = write_index(cands, out, {
        "dwellings_version": f"ms-buildings-qld-{RELEASE}",
        "state": "qld",
        "source": f"Microsoft Global ML Building Footprints (release {RELEASE}, ODbL 1.0), read back from {Path(a.tiles).name} at zoom {a.zoom}",
        "buildings": str(len(points)),
        "rule": f"buildings of 50 m2 or more grouped where within {CLUSTER_M:.0f} m; one candidate per group at its middle; dwelling = 1 for all (unchecked)",
        "built_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "built_by": "tools/build_qld_dwelling_index.py",
        "note": "Machine-made footprints, not checked. Preliminary prospecting information only.",
    })
    print(f"Wrote {out}: {meta['candidates_count']} candidates from {len(points):,} buildings in {time.time() - started:.0f} s", flush=True)


if __name__ == "__main__":
    main()
