"""Queensland dwelling candidates v2 (web-gis-data/index/dwellings-qld-v2.sqlite): the building groups of v1
(dwellings-qld.sqlite, same ids, so houses already checked in AOIs keep their answers) plus G-NAF address points
where the building points miss a house, and building groups with no address anywhere near marked "possible
shed/other". Rules: tools/qld_gnaf.py. Owner, 7 Dec 2026. Preliminary prospecting information only.

Same table as v1 with two more columns, which the server reads when present (app/server/src/dwellingIndex.ts):

    candidates(id, lon, lat, dwelling, class, count_150m, component_n, other_n, max_span_m,
               source TEXT,   -- 'buildings' (v1 group) or 'address' (G-NAF)
               hint TEXT)     -- 'possible-other' for a building group with no address near it or on its lot
    meta(key, value)          -- versions, counts, rules, bounds

Inputs, all on this computer and only read (no network):
  - v1 index:           <data>/index/dwellings-qld.sqlite
  - building points:    <data>/tiles/qld/qld-building-points-border.pmtiles (the same points v1 grouped)
  - G-NAF (Nov 2026):   <data>/downloads/au/gnaf-2026-12-03 (extracted PSV files, and the downloaded zip for the
                        ADDRESS_SITE table, read straight from the zip)
  - Queensland lots:    <data>/index/land-qld.sqlite (tenure, lot on plan and shape)

Working files (cached arrays, an R-tree of lot boxes) go to <data>/work/qld-dwellings-v2/ and are kept for re-runs
(--fresh rebuilds them). The output is written to `<out>.building` and renamed; an existing file is never replaced.
Runs under QGIS's Python (GDAL, numpy, scipy).

    python tools/build_qld_dwelling_index_v2.py            # about 15-25 minutes the first time
"""
import argparse
import csv
import io
import json
import os
import sqlite3
import sys
import time
import zipfile
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from qgis_python import ensure_osgeo  # noqa: E402

DATA = Path(r"C:\Users\ari.dettmann_bec\code\web-gis-data")
GNAF = DATA / "downloads" / "au" / "gnaf-2026-12-03"
DEFAULTS = {
    "v1": DATA / "index" / "dwellings-qld.sqlite",
    "tiles": DATA / "tiles" / "qld" / "qld-building-points-border.pmtiles",
    "gnaf_dir": GNAF / "extracted-qld" / "G-NAF" / "G-NAF NOVEMBER 2026" / "Standard",
    "gnaf_zip": GNAF / "raw" / "g-naf_nov26_allstates_gda2020_psv_121.zip",
    "land": DATA / "index" / "land-qld.sqlite",
    "work": DATA / "work" / "qld-dwellings-v2",
    "out": DATA / "index" / "dwellings-qld-v2.sqlite",
}
SITE_MEMBER = "G-NAF/G-NAF NOVEMBER 2026/Standard/QLD_ADDRESS_SITE_psv.psv"
GNAF_VERSION = "G-NAF November 2026 (GDA2020)"

T0 = time.time()


def say(text):
    print(f"[{time.time() - T0:6.0f} s] {text}", flush=True)


def psv(path_or_file):
    f = open(path_or_file, encoding="utf-8", newline="") if isinstance(path_or_file, (str, Path)) else path_or_file
    yield from csv.DictReader(f, delimiter="|")


# ---- 1. building points (the same reader as v1, kept as arrays) -------------------------------------------------

def building_points(tiles, zoom, cache):
    import numpy as np
    if cache.exists():
        z = np.load(cache)
        return z["lon"], z["lat"]
    from build_qld_dwelling_index import read_points
    pts = read_points(Path(tiles), zoom)
    lon = np.array([p[0] for p in pts])
    lat = np.array([p[1] for p in pts])
    del pts
    np.savez(cache, lon=lon, lat=lat)
    return lon, lat


# ---- 2. lots: key, rowid, tenure, and an R-tree of boxes ------------------------------------------------------------

def lots(land, cache, rtree_path):
    import numpy as np
    from qld_gnaf import key64
    if cache.exists() and rtree_path.exists():
        z = np.load(cache, allow_pickle=True)
        return z["keys"], z["rowids"], z["tenure"], list(z["tenures"])
    src = sqlite3.connect(f"file:{land}?mode=ro", uri=True)
    rt_tmp = rtree_path.with_name(rtree_path.name + ".building")
    rt_tmp.unlink(missing_ok=True)
    rt = sqlite3.connect(rt_tmp)
    rt.executescript("PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF; CREATE VIRTUAL TABLE boxes USING rtree(id, minx, maxx, miny, maxy);")
    keys, rowids, tenure_idx, tenures = [], [], [], []
    tix = {}
    batch = []
    for n, (rowid, pfi, tenure, minx, miny, maxx, maxy) in enumerate(
            src.execute("SELECT rowid, pfi, tenure, minx, miny, maxx, maxy FROM properties"), 1):
        keys.append(key64(pfi))
        rowids.append(rowid)
        t = tenure or ""
        if t not in tix:
            tix[t] = len(tenures)
            tenures.append(t)
        tenure_idx.append(tix[t])
        batch.append((rowid, minx, maxx, miny, maxy))
        if len(batch) >= 200000:
            rt.executemany("INSERT INTO boxes VALUES(?,?,?,?,?)", batch)
            batch = []
            say(f"  lots read: {n:,}")
    rt.executemany("INSERT INTO boxes VALUES(?,?,?,?,?)", batch)
    rt.commit()
    rt.close()
    src.close()
    os.replace(rt_tmp, rtree_path)
    keys = np.array(keys, dtype=np.int64)
    order = np.argsort(keys, kind="stable")
    keys, rowids, tenure = keys[order], np.array(rowids, dtype=np.int64)[order], np.array(tenure_idx, dtype=np.int16)[order]
    np.savez(cache, keys=keys, rowids=rowids, tenure=tenure, tenures=np.array(tenures, dtype=object))
    return keys, rowids, tenure, tenures


def lookup(sorted_keys, values, wanted, missing):
    import numpy as np
    i = np.searchsorted(sorted_keys, wanted)
    i = np.minimum(i, len(sorted_keys) - 1)
    hit = (sorted_keys[i] == wanted) & (wanted != 0)
    return np.where(hit, values[i], missing)


# ---- 3. addresses ------------------------------------------------------------------------------------------------------

def addresses(gnaf_dir, gnaf_zip, cache):
    """Arrays for every current principal address with a geocode: lon, lat, geocode code, address type, lot key,
    and why it is not a house candidate before tenure (index into WHYS; 0 = may be a house)."""
    import numpy as np
    import qld_gnaf as q
    if cache.exists():
        z = np.load(cache, allow_pickle=True)
        return {k: z[k] for k in z.files}
    # ADDRESS_SITE (address type), read from the downloaded zip without extracting it.
    site_pid, site_type = [], []
    types = ["", "R", "UR", "UN"]
    with zipfile.ZipFile(gnaf_zip) as zf, zf.open(SITE_MEMBER) as raw:
        for r in psv(io.TextIOWrapper(raw, encoding="utf-8", newline="")):
            if r["DATE_RETIRED"]:
                continue
            site_pid.append(int(r["ADDRESS_SITE_PID"]))
            site_type.append(types.index(r["ADDRESS_TYPE"]) if r["ADDRESS_TYPE"] in types else 0)
    site_pid = np.array(site_pid, dtype=np.int64)
    o = np.argsort(site_pid)
    site_pid, site_type = site_pid[o], np.array(site_type, dtype=np.int8)[o]
    say(f"  address sites: {len(site_pid):,}")
    # Default geocodes.
    g_pid, g_lon, g_lat, g_type = [], [], [], []
    gtypes = [""]
    gix = {"": 0}
    for r in psv(Path(gnaf_dir) / "QLD_ADDRESS_DEFAULT_GEOCODE_psv.psv"):
        if r["DATE_RETIRED"]:
            continue
        t = r["GEOCODE_TYPE_CODE"]
        if t not in gix:
            gix[t] = len(gtypes)
            gtypes.append(t)
        g_pid.append(q.pid_int(r["ADDRESS_DETAIL_PID"]))
        g_lon.append(float(r["LONGITUDE"]))
        g_lat.append(float(r["LATITUDE"]))
        g_type.append(gix[t])
    g_pid = np.array(g_pid, dtype=np.int64)
    o = np.argsort(g_pid)
    g_pid, g_lon, g_lat, g_type = g_pid[o], np.array(g_lon)[o], np.array(g_lat)[o], np.array(g_type, dtype=np.int8)[o]
    say(f"  default geocodes: {len(g_pid):,}")
    whys = [None, q.WHY_RETIRED, q.WHY_ALIAS, q.WHY_SECONDARY, q.WHY_FLAT, q.WHY_NAME, q.WHY_STREET, q.WHY_CONFIDENCE, q.WHY_TENURE]
    cols = {k: [] for k in ("lon", "lat", "gtype", "atype", "lot", "why", "presence")}
    skipped = {"retired": 0, "alias": 0, "no-geocode": 0}
    for r in psv(Path(gnaf_dir) / "QLD_ADDRESS_DETAIL_psv.psv"):
        if r["DATE_RETIRED"]:
            skipped["retired"] += 1
            continue
        if r["ALIAS_PRINCIPAL"] != "P":
            skipped["alias"] += 1
            continue
        pid = q.pid_int(r["ADDRESS_DETAIL_PID"])
        i = int(np.searchsorted(g_pid, pid))
        if i >= len(g_pid) or g_pid[i] != pid:
            skipped["no-geocode"] += 1
            continue
        r["GEOCODE_TYPE_CODE"] = gtypes[g_type[i]]
        s = int(np.searchsorted(site_pid, int(r["ADDRESS_SITE_PID"] or -1)))
        atype = int(site_type[s]) if s < len(site_pid) and site_pid[s] == int(r["ADDRESS_SITE_PID"] or -1) else 0
        cols["lon"].append(g_lon[i])
        cols["lat"].append(g_lat[i])
        cols["gtype"].append(g_type[i])
        cols["atype"].append(atype)
        cols["lot"].append(q.key64(q.lotplan_of(r["LEGAL_PARCEL_ID"])))
        cols["why"].append(whys.index(q.why_not_house(r)))
        cols["presence"].append(q.marks_presence(r))
        if len(cols["lon"]) % 500000 == 0:
            say(f"  addresses read: {len(cols['lon']):,}")
    out = {
        "lon": np.array(cols["lon"]), "lat": np.array(cols["lat"]), "gtype": np.array(cols["gtype"], dtype=np.int8),
        "atype": np.array(cols["atype"], dtype=np.int8), "lot": np.array(cols["lot"], dtype=np.int64),
        "why": np.array(cols["why"], dtype=np.int8), "presence": np.array(cols["presence"], dtype=bool),
        "gtypes": np.array(gtypes, dtype=object), "atypes": np.array(types, dtype=object),
        "whys": np.array([w or "" for w in whys], dtype=object), "skipped": np.array(json.dumps(skipped), dtype=object),
    }
    np.savez(cache, **out)
    return out


# ---- 4. lot shapes -------------------------------------------------------------------------------------------------------

class LotShapes:
    """Lot outlines by rowid (OGR geometries, kept while used) and the lot under a point (R-tree of boxes)."""

    def __init__(self, land, rtree_path):
        from osgeo import ogr
        self.ogr = ogr
        self.src = sqlite3.connect(f"file:{land}?mode=ro", uri=True)
        self.rt = sqlite3.connect(f"file:{rtree_path}?mode=ro", uri=True)
        self.cache = {}

    def shape(self, rowid):
        g = self.cache.get(rowid)
        if g is None:
            row = self.src.execute("SELECT wkb, pfi, area_ha FROM properties WHERE rowid = ?", (int(rowid),)).fetchone()
            g = (self.ogr.CreateGeometryFromWkb(bytes(row[0])), row[1], row[2]) if row else (None, None, None)
            if len(self.cache) > 20000:
                self.cache.clear()
            self.cache[rowid] = g
        return g

    def point(self, lon, lat):
        p = self.ogr.Geometry(self.ogr.wkbPoint)
        p.AddPoint_2D(float(lon), float(lat))
        return p

    def lot_at(self, lon, lat):
        """(rowid, lot on plan) of the lot containing the point, or (None, None)."""
        p = None
        for (rowid,) in self.rt.execute("SELECT id FROM boxes WHERE minx <= ? AND maxx >= ? AND miny <= ? AND maxy >= ?", (lon, lon, lat, lat)):
            g, pfi, _ = self.shape(rowid)
            if g is None:
                continue
            p = p or self.point(lon, lat)
            if g.Contains(p):
                return rowid, pfi
        return None, None

    def has_point(self, rowid, lon, lat, tree, xy_of, max_ha=None):
        """Whether any of the points in `tree` (cKDTree on local metres) lies inside lot `rowid`."""
        import numpy as np
        g, _, area_ha = self.shape(rowid)
        if g is None or (max_ha is not None and (area_ha or 0) > max_ha):
            return None  # unknown, or too big for its middle to stand for the house: not added
        minx, maxx, miny, maxy = g.GetEnvelope()
        corners = xy_of([minx, maxx], [miny, maxy])
        centre = corners.mean(axis=0)
        radius = float(np.hypot(*(corners[1] - corners[0]))) / 2 + 1
        for i in tree.query_ball_point(centre, radius):
            x, y = lon[i], lat[i]
            if minx <= x <= maxx and miny <= y <= maxy and g.Contains(self.point(x, y)):
                return True
        return False


# ---- 5. the merge ----------------------------------------------------------------------------------------------------------

def build(a):
    import numpy as np
    from scipy.spatial import cKDTree
    import qld_gnaf as q

    work = Path(a.work)
    work.mkdir(parents=True, exist_ok=True)
    if a.fresh:
        for f in ("buildings.npz", "lots.npz", "lot-boxes.sqlite", "addresses.npz"):
            (work / f).unlink(missing_ok=True)
    say("building points")
    b_lon, b_lat = building_points(a.tiles, a.zoom, work / "buildings.npz")
    say(f"  {len(b_lon):,} building points")
    say("lots")
    lot_keys, lot_rowids, lot_tenure, tenures = lots(a.land, work / "lots.npz", work / "lot-boxes.sqlite")
    say(f"  {len(lot_keys):,} lots")
    say("addresses")
    ad = addresses(a.gnaf_dir, a.gnaf_zip, work / "addresses.npz")
    gtypes, atypes, whys = list(ad["gtypes"]), list(ad["atypes"]), list(ad["whys"])
    n_addr = len(ad["lon"])
    say(f"  {n_addr:,} current principal addresses with a geocode")

    # Tenure of each address's lot.
    lot_t = lookup(lot_keys, lot_tenure.astype(np.int32), ad["lot"], -1)
    bad_tenure = np.isin(lot_t, [i for i, t in enumerate(tenures) if t in q.NON_DWELLING_TENURES])
    why = ad["why"].copy()
    why[(why == 0) & bad_tenure] = whys.index(q.WHY_TENURE)
    may = why == 0
    precise = np.isin(ad["gtype"], [i for i, t in enumerate(gtypes) if t in q.GEOCODE_ON_BUILDING])

    b_xy = q.to_xy(b_lon, b_lat)
    a_xy = q.to_xy(ad["lon"], ad["lat"])
    say("addresses with no building point within 150 m")
    near_building = q.nearest_within(b_xy, a_xy, q.NEAR_M)
    lonely = may & ~near_building
    # Lots of the approximately placed lonely addresses: any building point on them?
    approx = np.flatnonzero(lonely & ~precise)
    shapes = LotShapes(a.land, work / "lot-boxes.sqlite")
    b_tree = cKDTree(b_xy)
    lot_building = {}
    rowid_of = lookup(lot_keys, lot_rowids, ad["lot"][approx], -1)
    say(f"  {int(lonely.sum()):,} such addresses ({int((lonely & precise).sum()):,} placed on a building); checking the lots of {len(approx):,} placed approximately")

    def xy_of(lons, lats):
        return q.to_xy(lons, lats)

    has_building = [None] * n_addr
    for k, (i, rowid) in enumerate(zip(approx, rowid_of)):
        if rowid < 0:
            continue
        if rowid not in lot_building:
            lot_building[rowid] = shapes.has_point(rowid, b_lon, b_lat, b_tree, xy_of, a.approx_max_lot_ha)
        has_building[i] = lot_building[rowid]
        if k and k % 20000 == 0:
            say(f"    {k:,} / {len(approx):,}")
    picked = q.gap_addresses(a_xy, precise, has_building, b_xy, q.NEAR_M)
    picked = picked[may[picked]]
    add = q.address_candidates(a_xy, precise, picked)
    say(f"  {len(picked):,} addresses picked -> {len(add):,} new candidates")

    # v1 building groups, and which have no address near them or on their lot.
    v1 = sqlite3.connect(f"file:{a.v1}?mode=ro", uri=True)
    rows = v1.execute("SELECT id, lon, lat, dwelling, class, count_150m, component_n, other_n, max_span_m FROM candidates ORDER BY id").fetchall()
    v1_meta = dict(v1.execute("SELECT key, value FROM meta").fetchall())
    v1.close()
    c_lon = np.array([r[1] for r in rows])
    c_lat = np.array([r[2] for r in rows])
    spans = np.array([r[8] or 0 for r in rows], dtype=float)
    presence_xy = a_xy[ad["presence"]]
    say(f"building groups with no address within 150 m (plus their spread) of {len(rows):,}")
    lone_groups = np.flatnonzero(q.addressless(q.to_xy(c_lon, c_lat), spans, presence_xy))
    lots_with_address = np.unique(ad["lot"][ad["presence"] & (ad["lot"] != 0)])
    possible = set()
    no_lot = 0
    say(f"  {len(lone_groups):,} such groups; checking their lots")
    for k, i in enumerate(lone_groups):
        rowid, pfi = shapes.lot_at(c_lon[i], c_lat[i])
        if rowid is None:
            no_lot += 1
            continue  # on a road, river or unlinked land: left as it was
        k64 = q.key64(pfi)
        j = int(np.searchsorted(lots_with_address, k64))
        if not (j < len(lots_with_address) and lots_with_address[j] == k64):
            possible.add(int(i))
        if k and k % 20000 == 0:
            say(f"    {k:,} / {len(lone_groups):,}")
    say(f"  {len(possible):,} marked possible shed/other ({no_lot:,} not on a lot, left as they were)")

    # Write.
    out = Path(a.out)
    tmp = out.with_name(out.name + ".building")
    for extra in ("", "-journal"):
        Path(str(tmp) + extra).unlink(missing_ok=True)
    db = sqlite3.connect(tmp)
    db.executescript("""PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF;
        CREATE TABLE candidates(id TEXT PRIMARY KEY, lon REAL NOT NULL, lat REAL NOT NULL, dwelling INTEGER, class TEXT,
                                count_150m INTEGER, component_n INTEGER, other_n INTEGER, max_span_m REAL, source TEXT, hint TEXT);
        CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT);""")
    out_rows = []
    for i, r in enumerate(rows):
        if i in possible:
            out_rows.append((r[0], r[1], r[2], 0, q.class_words("possible-other"), r[5], r[6], r[7], r[8], "buildings", "possible-other"))
        else:
            out_rows.append((*r, "buildings", None))
    for n, (i, count) in enumerate(add, 1):
        out_rows.append((f"QA{n:07d}", round(float(ad["lon"][i]), 7), round(float(ad["lat"][i]), 7), 1,
                         q.class_words("address", gtypes[ad["gtype"][i]], atypes[ad["atype"][i]], count), count, count, 0, 0.0, "address", None))
    db.executemany("INSERT INTO candidates VALUES(?,?,?,?,?,?,?,?,?,?,?)", out_rows)
    db.execute("CREATE INDEX candidates_lat_lon ON candidates(lat, lon)")
    w, s, e, n_ = db.execute("SELECT min(lon), min(lat), max(lon), max(lat) FROM candidates").fetchone()
    why_counts = {whys[k] or "may-be-a-house": int(v) for k, v in zip(*np.unique(why, return_counts=True))}
    by_gtype = {gtypes[k]: int(v) for k, v in zip(*np.unique(ad["gtype"][picked], return_counts=True))}
    by_atype = {atypes[k] or "none": int(v) for k, v in zip(*np.unique(ad["atype"][picked], return_counts=True))}
    meta = {
        "dwellings_version": f"ms-buildings-qld-{v1_meta.get('dwellings_version', 'v1').replace('ms-buildings-qld-', '')}+gnaf-2026-11",
        "state": "qld",
        "source": f"{v1_meta.get('source', 'Microsoft building points')}; {GNAF_VERSION} address points (Geoscape, CC BY 4.0 with the Open G-NAF EULA)",
        "based_on": f"{Path(a.v1).name} ({v1_meta.get('dwellings_version', '')}, {len(rows)} candidates, same ids)",
        "candidates_count": str(len(out_rows)),
        "building_groups": str(len(rows)),
        "building_groups_possible_other": str(len(possible)),
        "address_candidates": str(len(add)),
        "addresses_picked": str(len(picked)),
        "addresses_read": str(n_addr),
        "addresses_skipped_before_read": str(ad["skipped"]),
        "addresses_by_reason": json.dumps(why_counts),
        "picked_by_geocode_type": json.dumps(by_gtype),
        "picked_by_address_type": json.dumps(by_atype),
        "approx_max_lot_ha": f"{a.approx_max_lot_ha:g}",
        "rule": ("v1 building groups kept with their ids; a G-NAF address with no building point within 150 m is added "
                 "when it is placed on a building, or placed near its lot and the lot (at most " + f"{a.approx_max_lot_ha:g}" + " ha) has no building point; current "
                 "principal, not secondary, not a non-dwelling flat type or building name, not on a reserve, park, "
                 "forest, railway, road or water lot, not unconfirmed (confidence -1), not a street or locality point; "
                 "picked addresses within 150 m are one candidate. A building group with no address within 150 m "
                 "(plus its spread) on a lot with no address is marked possible-other (dwelling 0), not dropped. "
                 "tools/qld_gnaf.py"),
        "bounds": f"{w},{s},{e},{n_}",
        "built_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "built_by": "tools/build_qld_dwelling_index_v2.py",
        "note": "Machine-made footprints and address points, not checked on the ground. Preliminary prospecting information only.",
    }
    db.executemany("INSERT INTO meta VALUES(?,?)", meta.items())
    db.commit()
    db.close()
    if out.exists():
        raise SystemExit(f"{out} appeared while building; the new file is left at {tmp}")
    os.replace(tmp, out)
    say(f"Wrote {out}: {len(out_rows):,} candidates ({len(rows):,} building groups, {len(possible):,} of them possible shed/other; {len(add):,} from addresses)")
    say("meta: " + json.dumps({k: meta[k] for k in ("addresses_by_reason", "picked_by_geocode_type", "picked_by_address_type")}))
    return meta


def main(argv=None):
    ensure_osgeo()
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    for k, v in DEFAULTS.items():
        p.add_argument("--" + k.replace("_", "-"), dest=k, default=str(v))
    p.add_argument("--zoom", type=int, default=13, help="the most detailed zoom of the building points file")
    p.add_argument("--fresh", action="store_true", help="rebuild the cached working arrays")
    p.add_argument("--approx-max-lot-ha", type=float, default=None, help="largest lot (ha) whose middle may stand for a house (default qld_gnaf.APPROX_MAX_LOT_HA)")
    a = p.parse_args(sys.argv[1:] if argv is None else argv)
    if a.approx_max_lot_ha is None:
        from qld_gnaf import APPROX_MAX_LOT_HA
        a.approx_max_lot_ha = APPROX_MAX_LOT_HA
    if Path(a.out).exists():
        raise SystemExit(f"{a.out} exists; it is never replaced. Give another --out.")
    for k in ("v1", "tiles", "gnaf_dir", "gnaf_zip", "land"):
        if not Path(getattr(a, k)).exists():
            raise SystemExit(f"Missing input {k}: {getattr(a, k)}")
    build(a)


if __name__ == "__main__":
    main()
