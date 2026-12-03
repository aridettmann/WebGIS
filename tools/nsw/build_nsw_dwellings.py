"""NSW: dwelling candidates from Microsoft building footprints plus G-NAF addresses (reads local files only).

As the earlier NSW build (branch nsw-fork, tools/nsw/build_nsw_combined_dwellings.py), with the home PC's own files:

  1. Microsoft Global ML Building Footprints (release 2026-02-03, zoom-9 quadkey .csv.gz files, ODbL 1.0) inside NSW
     (the union of the Local Aboriginal Land Council areas = the state's land), footprint area >= 50 m2.
  2. Footprint centres grouped where buildings are within 150 m of each other -> "building outline" candidates.
  3. G-NAF (Geoscape, CC BY 4.0 + Open G-NAF EULA) NSW default geocodes, current addresses only, one point per place;
     those with no >= 50 m2 footprint within 250 m are grouped the same way -> "address only" candidates (a house the
     footprint model missed, or an empty lot: they need a look at the imagery).
  4. <derived>/nsw/building-cluster-centres.gpkg (points) and building-buffers-1km.gpkg (1 km circles).

All distances and areas are worked out in EPSG:8058 (GDA2020 / NSW Lambert, metres); outputs are EPSG:4326. No
street addresses, names or other personal details are written: only counts and the candidate's source. Outputs are
never overwritten silently (--replace keeps the old file as <name>.previous.gpkg). Preliminary prospecting
information only: candidates are not checked dwellings.

    python tools/nsw/build_nsw_dwellings.py [--replace] [--bbox lon0,lat0,lon1,lat1]   # bbox: a quick test window
"""
import argparse
import glob
import gzip
import json
import math
import sys
import time
import zipfile
from collections import defaultdict
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
sys.path.insert(0, str(HERE))

import prepare_nsw_sources as prep  # noqa: E402

D = "2026-12-03"
MIN_AREA_M2 = 50.0
CLUSTER_M = 150.0
ADDRESS_GAP_M = 250.0
BUFFER_M = 1000.0
METRIC = "EPSG:8058"
GNAF_MEMBER = "NSW_ADDRESS_DEFAULT_GEOCODE_psv.psv"


def quadkey_bounds(qk):
    """lon/lat box of a quadkey tile."""
    x = y = 0
    z = len(qk)
    for i, ch in enumerate(qk):
        bit = 1 << (z - i - 1)
        d = int(ch)
        if d & 1:
            x |= bit
        if d & 2:
            y |= bit
    n = 2 ** z

    def lat(yy):
        return math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * yy / n))))
    return x / n * 360 - 180, lat(y + 1), (x + 1) / n * 360 - 180, lat(y)


def overlaps(a, b):
    return a[0] <= b[2] and b[0] <= a[2] and a[1] <= b[3] and b[1] <= a[3]


def nsw_land(downloads):
    """The state's land: the union of the Local Aboriginal Land Council areas, lightly simplified (+ about 50 m)."""
    import pyogrio
    import shapely
    f = downloads / "nsw" / f"local-aboriginal-land-councils-{D}" / "1-localaboriginallandcouncil.gpkg"
    df = pyogrio.read_dataframe(str(f), columns=[])
    land = shapely.union_all(shapely.simplify(df.geometry.values, 0.0005)).buffer(0.0005)
    shapely.prepare(land)
    return land


def to_metric():
    from pyproj import Transformer
    return Transformer.from_crs("EPSG:4326", METRIC, always_xy=True)


def footprints(folder, box, land, log=print):
    """Centres (EPSG:8058 x, y) of footprints >= 50 m2 inside NSW."""
    import shapely
    tr = to_metric()
    xs, ys, total, small = [], [], 0, 0
    files = sorted(glob.glob(str(folder / "quadkey-*.csv.gz")))
    used = [f for f in files if overlaps(quadkey_bounds(Path(f).name.split("-")[1].split(".")[0]), box)]
    t = time.time()
    for k, f in enumerate(used, 1):
        with gzip.open(f, "rt", encoding="utf-8") as fh:
            lines = [l for l in fh.read().splitlines() if l.strip()]
        if not lines:
            continue
        geoms = shapely.from_geojson(lines)
        total += len(geoms)
        c = shapely.centroid(geoms)
        cx, cy = shapely.get_x(c), shapely.get_y(c)
        keep = (cx >= box[0]) & (cx <= box[2]) & (cy >= box[1]) & (cy <= box[3])
        if keep.any():
            keep[keep] = shapely.contains_xy(land, cx[keep], cy[keep])
        if not keep.any():
            continue
        g = shapely.transform(geoms[keep], lambda a: np.column_stack(tr.transform(a[:, 0], a[:, 1])))
        area = shapely.area(g)
        big = area >= MIN_AREA_M2
        small += int((~big).sum())
        mc = shapely.centroid(g[big])
        xs.append(shapely.get_x(mc))
        ys.append(shapely.get_y(mc))
        if k % 25 == 0:
            log(f"    {k}/{len(used)} quadkey files, {sum(len(a) for a in xs):,} footprints kept ({time.time() - t:.0f} s)")
    x = np.concatenate(xs) if xs else np.empty(0)
    y = np.concatenate(ys) if ys else np.empty(0)
    log(f"  footprints: {total:,} read in {len(used)} files, {len(x):,} inside NSW and >= 50 m2 ({small:,} smaller left out)")
    return x, y


def addresses(zip_path, box, land, log=print):
    """G-NAF NSW default geocodes of current addresses, one point per place (EPSG:8058 x, y)."""
    import pandas as pd
    import shapely
    z = zipfile.ZipFile(zip_path)
    member = next(n for n in z.namelist() if n.endswith("/" + GNAF_MEMBER) and "/Standard/" in n)
    with z.open(member) as fh:
        df = pd.read_csv(fh, sep="|", usecols=["DATE_RETIRED", "LONGITUDE", "LATITUDE"], dtype={"DATE_RETIRED": "string"})
    n0 = len(df)
    df = df[df["DATE_RETIRED"].isna()].dropna(subset=["LONGITUDE", "LATITUDE"])
    lon, lat = df["LONGITUDE"].to_numpy(float), df["LATITUDE"].to_numpy(float)
    keep = (lon >= box[0]) & (lon <= box[2]) & (lat >= box[1]) & (lat <= box[3])
    lon, lat = lon[keep], lat[keep]
    pts = np.unique(np.round(np.column_stack([lon, lat]), 6), axis=0)
    inside = shapely.contains_xy(land, pts[:, 0], pts[:, 1])
    pts = pts[inside]
    x, y = to_metric().transform(pts[:, 0], pts[:, 1])
    log(f"  G-NAF: {n0:,} NSW default geocodes, {len(pts):,} current places inside NSW")
    return np.asarray(x), np.asarray(y)


def far_from(bx, by, ax, ay, gap):
    """Mask of the points (ax, ay) with no point (bx, by) within `gap` metres."""
    import shapely
    if not len(ax):
        return np.zeros(0, bool)
    if not len(bx):
        return np.ones(len(ax), bool)
    tree = shapely.STRtree(shapely.points(bx, by))
    hit = tree.query(shapely.points(ax, ay), predicate="dwithin", distance=gap)
    near = np.zeros(len(ax), bool)
    near[np.unique(hit[0])] = True
    return ~near


def cluster(xs, ys, radius=CLUSTER_M):
    """Groups of points joined where two are within `radius` metres (single linkage, grid + union-find).
    Returns a group number per point."""
    n = len(xs)
    parent = list(range(n))

    def find(a):
        root = a
        while parent[root] != root:
            root = parent[root]
        while parent[a] != root:
            parent[a], a = root, parent[a]
        return root

    def union(a, b):
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[rb] = ra

    cell = radius / math.sqrt(2)  # every pair in one cell is within the radius
    gx = np.floor(xs / cell).astype(np.int64)
    gy = np.floor(ys / cell).astype(np.int64)
    cells = defaultdict(list)
    for i, key in enumerate(zip(gx.tolist(), gy.tolist())):
        cells[key].append(i)
    for idxs in cells.values():
        for j in idxs[1:]:
            union(idxs[0], j)
    r2 = radius * radius
    reach = 2  # radius / cell = 1.41, so pairs can be two cells apart
    offsets = [(dx, dy) for dx in range(0, reach + 1) for dy in range(-reach, reach + 1) if (dx, dy) > (0, 0)]
    for (cx, cy), idxs in cells.items():
        px, py = xs[idxs], ys[idxs]
        for dx, dy in offsets:
            nb = cells.get((cx + dx, cy + dy))
            if not nb or find(idxs[0]) == find(nb[0]):
                continue
            qx, qy = xs[nb], ys[nb]
            d2 = (px[:, None] - qx[None, :]) ** 2 + (py[:, None] - qy[None, :]) ** 2
            if (d2 <= r2).any():
                union(idxs[0], nb[0])
    return np.array([find(i) for i in range(n)])


def summarise(xs, ys, groups, prefix, source):
    """One candidate per group: centre, count, span, class."""
    order = np.argsort(groups, kind="stable")
    g = groups[order]
    starts = np.flatnonzero(np.r_[True, g[1:] != g[:-1]])
    ends = np.r_[starts[1:], len(g)]
    out = []
    for s, e in zip(starts, ends):
        m = order[s:e]
        mx, my = float(xs[m].mean()), float(ys[m].mean())
        span = math.hypot(float(xs[m].max() - xs[m].min()), float(ys[m].max() - ys[m].min()))
        cnt = int(e - s)
        out.append({"x": mx, "y": my, "count_150m": cnt, "max_span_m": round(span, 1),
                    "class": "Single" if cnt == 1 else ("Small cluster" if cnt <= 4 else "Town/Cluster"), "source": source})
    out.sort(key=lambda c: (round(c["x"], -1), round(c["y"], -1)))
    for k, c in enumerate(out, 1):
        c["cluster_id"] = f"{prefix}{k:06d}"
    return out


def frames(cands):
    import geopandas as gpd
    import shapely
    from pyproj import Transformer
    back = Transformer.from_crs(METRIC, "EPSG:4326", always_xy=True)
    x = np.array([c["x"] for c in cands])
    y = np.array([c["y"] for c in cands])
    lon, lat = back.transform(x, y)
    attrs = {"cluster_id": [c["cluster_id"] for c in cands], "dwelling": 1, "class": [c["class"] for c in cands],
             "source": [c["source"] for c in cands], "count_150m": [c["count_150m"] for c in cands],
             "max_span_m": [c["max_span_m"] for c in cands]}
    centres = gpd.GeoDataFrame(attrs, geometry=shapely.points(lon, lat), crs=4326)
    circles = gpd.GeoDataFrame({**attrs, "buffer_m": BUFFER_M}, geometry=shapely.buffer(shapely.points(x, y), BUFFER_M, quad_segs=16),
                               crs=METRIC).to_crs(4326)
    return centres, circles


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--replace", action="store_true")
    p.add_argument("--bbox", help="test window lon0,lat0,lon1,lat1 (outputs get -test in their names)")
    a = p.parse_args(argv)
    t0 = time.time()
    downloads, out_dir = prep.roots()
    out_dir.mkdir(parents=True, exist_ok=True)
    suffix = "-test" if a.bbox else ""
    targets = [out_dir / f"building-cluster-centres{suffix}.gpkg", out_dir / f"building-buffers-1km{suffix}.gpkg"]
    if all(t.exists() for t in targets) and not a.replace:
        print("outputs exist, kept (use --replace to rebuild them): " + ", ".join(t.name for t in targets))
        return
    box = [float(v) for v in a.bbox.split(",")] if a.bbox else [140.9, -37.6, 153.7, -28.0]
    log = lambda s: print(f"[{time.time() - t0:6.0f} s] {s}", flush=True)  # noqa: E731
    land = nsw_land(downloads)
    log("NSW land mask ready")
    bx, by = footprints(downloads / "buildings" / f"ms-global-ml-building-footprints-au-east-{D}", box, land, log)
    gnaf = downloads / "national" / f"g-naf-nov26-gda2020-{D}" / "g-naf_nov26_allstates_gda2020_psv_121.zip"
    ax, ay = addresses(gnaf, box, land, log)
    lone = far_from(bx, by, ax, ay, ADDRESS_GAP_M)
    log(f"  {int(lone.sum()):,} address places with no footprint within {ADDRESS_GAP_M:.0f} m")
    b = summarise(bx, by, cluster(bx, by), "NSWB", "building outline")
    log(f"  {len(b):,} building-outline candidates")
    ad = summarise(ax[lone], ay[lone], cluster(ax[lone], ay[lone]), "NSWA", "address only")
    log(f"  {len(ad):,} address-only candidates")
    centres, circles = frames(b + ad)
    prep.write(centres, targets[0], a.replace)
    prep.write(circles, targets[1], a.replace)
    summary = {"buildings_kept": int(len(bx)), "address_places": int(len(ax)), "address_only_places": int(lone.sum()),
               "building_outline_candidates": len(b), "address_only_candidates": len(ad), "bbox": box,
               "licences": ["Microsoft Global ML Building Footprints: ODbL 1.0", "G-NAF (Geoscape): CC BY 4.0 + Open G-NAF EULA"],
               "seconds": round(time.time() - t0)}
    (out_dir / f"dwellings{suffix}.summary.json").write_text(json.dumps(summary, indent=1), encoding="utf-8")
    log("done: " + json.dumps(summary))


if __name__ == "__main__":
    main()
