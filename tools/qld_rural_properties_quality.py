"""Quality check of the Queensland "Rural properties" download against the Queensland land index (DCDB lots).

    python tools/qld_rural_properties_quality.py [--out report.json] [--seed 7]

Reads only: <download>/rural-properties.gpkg (tools/build_qld_rural_property_tiles.py --gpkg-only) and
index/land-qld.sqlite. Reports:
  - counts, names, fields filled, sources and dates;
  - coverage: share of a random sample of rural lots (freehold or lands lease, 40 ha or more) whose middle lies inside
    a rural property, by count and by area, statewide and in three sample regions;
  - alignment: for a random sample of rural property features, the share of the feature in its main lot, the share
    of that lot it fills, and the share outside every lot.
Areas and offsets in GDA2020 Australian Albers (EPSG:9473). No network. Preliminary prospecting information only.
"""
import argparse
import json
import random
import sqlite3
import statistics
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from qgis_python import ensure_osgeo  # noqa: E402

DATA = Path(r"C:\Users\ari.dettmann_bec\code\web-gis-data")
GPKG = DATA / "downloads" / "qld" / "rural-properties-2026-12-07" / "rural-properties.gpkg"
INDEX = DATA / "index" / "land-qld.sqlite"
REGIONS = {
    "Darling Downs (Dalby-Toowoomba-Goondiwindi)": (150.0, -28.6, 152.0, -26.8),
    "Central Qld around Rockhampton": (149.5, -24.2, 151.0, -22.6),
    "North Qld around Hughenden": (143.3, -21.6, 145.3, -19.8),
}


def pct(a, b):
    return round(100.0 * a / b, 1) if b else None


def main(argv=None):
    ensure_osgeo()
    from osgeo import ogr, osr
    ogr.UseExceptions()
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--out")
    p.add_argument("--seed", type=int, default=7)
    p.add_argument("--lots", type=int, default=3000, help="lots sampled statewide and per region")
    p.add_argument("--props", type=int, default=400, help="rural properties sampled for alignment")
    p.add_argument("--skip-coverage", action="store_true")
    a = p.parse_args(argv)
    rnd = random.Random(a.seed)
    rep = {}

    src = osr.SpatialReference(); src.ImportFromEPSG(7844); src.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    alb = osr.SpatialReference(); alb.ImportFromEPSG(9473); alb.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    to_m = osr.CoordinateTransformation(src, alb)

    def metric(g):
        g = g.Clone(); g.Transform(to_m)
        return g

    # 1. The layer itself.
    ds = ogr.Open(str(GPKG))
    lyr = ds.GetLayer("rural_properties")
    n = lyr.GetFeatureCount()
    sql = lambda q: [tuple(f.GetField(i) for i in range(f.GetFieldCount())) for f in ds.ExecuteSQL(q)]  # noqa: E731
    fields = [lyr.GetLayerDefn().GetFieldDefn(i).GetName() for i in range(lyr.GetLayerDefn().GetFieldCount())]
    filled = {f: sql(f"SELECT COUNT(*) FROM rural_properties WHERE {f} IS NOT NULL")[0][0] for f in fields}
    rep["layer"] = {
        "features": n,
        "fields": fields,
        "filled": filled,
        "named": filled["name"],
        "distinct_names": sql("SELECT COUNT(DISTINCT name) FROM rural_properties")[0][0],
        "name_sources": sql("SELECT attribute_source, COUNT(*) FROM rural_properties GROUP BY 1 ORDER BY 2 DESC LIMIT 12"),
        "outline_sources": sql("SELECT feature_source, COUNT(*) FROM rural_properties GROUP BY 1 ORDER BY 2 DESC LIMIT 12"),
        "feature_types": sql("SELECT feature_type, COUNT(*) FROM rural_properties GROUP BY 1 ORDER BY 2 DESC"),
        "outline_dates": sql("SELECT MIN(feature_date), MAX(feature_date) FROM rural_properties")[0],
        "outline_years": sql("SELECT SUBSTR(feature_date,1,4), COUNT(*) FROM rural_properties GROUP BY 1 ORDER BY 1"),
        "name_dates": sql("SELECT MIN(attribute_date), MAX(attribute_date) FROM rural_properties")[0],
        "area_ha_total": round(sql("SELECT SUM(area_ha) FROM rural_properties")[0][0]),
        "area_ha_quartiles": None,
        "distinct_name_and_council": sql("SELECT COUNT(*) FROM (SELECT DISTINCT name, local_government FROM rural_properties)")[0][0],
        "lgas": sql("SELECT COUNT(DISTINCT local_government) FROM rural_properties")[0][0],
    }
    areas = sorted(r[0] for r in sql("SELECT area_ha FROM rural_properties WHERE area_ha IS NOT NULL"))
    rep["layer"]["area_ha_quartiles"] = [round(areas[int(q * (len(areas) - 1))], 1) for q in (0, 0.1, 0.25, 0.5, 0.75, 0.9, 1)]
    rep["layer"]["examples"] = sql("SELECT name, local_government, ROUND(area_ha), feature_source, feature_date FROM rural_properties WHERE fid IN (1, 5000, 20000, 50000, 80000, 100000)")
    print(json.dumps(rep["layer"], indent=1, default=str), flush=True)

    idx = sqlite3.connect(f"file:{INDEX}?mode=ro", uri=True)
    idx.execute("ATTACH ':memory:' AS mem")
    idx.execute("CREATE VIRTUAL TABLE mem.box USING rtree(id, minx, maxx, miny, maxy)")
    idx.execute("INSERT INTO mem.box SELECT rowid, minx, maxx, miny, maxy FROM main.properties")
    rural = "tenure IN ('Freehold', 'Lands Lease') AND area_ha >= 40"
    tot = idx.execute(f"SELECT COUNT(*), SUM(area_ha) FROM properties WHERE {rural}").fetchone()
    rep["dcdb_rural_lots"] = {"rule": rural, "lots": tot[0], "area_ha": round(tot[1])}

    def inside_prop(geom):
        """The rural property that contains this lot's middle, if any."""
        pt = geom.PointOnSurface()
        lyr.SetSpatialFilter(pt)
        hit = None
        for f in lyr:
            if f.GetGeometryRef().Contains(pt):
                hit = f.GetField("name") or "(no name)"
                break
        lyr.SetSpatialFilter(None)
        return hit

    # 2. Coverage of rural lots (sampled), statewide and per region.
    def coverage(where, args, label):
        rows = idx.execute(f"SELECT rowid FROM properties WHERE {rural} {where}", args).fetchall()
        pick = rnd.sample(rows, min(a.lots, len(rows)))
        cov_n = cov_a = all_a = 0.0
        for (rowid,) in pick:
            wkb, area = idx.execute("SELECT wkb, area_ha FROM properties WHERE rowid = ?", (rowid,)).fetchone()
            g = ogr.CreateGeometryFromWkb(bytes(wkb))
            all_a += area
            if inside_prop(g):
                cov_n += 1
                cov_a += area
        out = {"rural_lots_in_area": len(rows), "sampled": len(pick), "covered_by_count_pct": pct(cov_n, len(pick)),
               "covered_by_area_pct": pct(cov_a, all_a)}
        print(label, out, flush=True)
        return out

    rep["coverage"] = {} if a.skip_coverage else {"Queensland (statewide)": coverage("", (), "statewide")}
    for name, (x0, y0, x1, y1) in ({} if a.skip_coverage else REGIONS).items():
        rep["coverage"][name] = coverage("AND minx >= ? AND maxx <= ? AND miny >= ? AND maxy <= ?", (x0, x1, y0, y1), name)
        lyr.SetSpatialFilterRect(x0, y0, x1, y1)
        rep["coverage"][name]["rural_properties_in_area"] = lyr.GetFeatureCount()
        lyr.SetSpatialFilter(None)

    # 3. Alignment with DCDB lots (sampled property features). Each feature is compared with every lot it touches
    # (areas in metres): how much of the feature lies in its main lot, how much of that lot it fills, and how much of
    # the feature lies outside every lot (outline slivers or lots changed since the outline was taken).
    lyr.ResetReading()
    fids = [f.GetFID() for f in lyr]
    pick = rnd.sample(fids, min(a.props, len(fids)))
    kinds = {"whole lot (95%+ both ways)": 0, "part of one lot": 0, "several whole lots": 0, "edges do not match lots": 0}
    outside, in_main = [], []
    for fid in pick:
        f = lyr.GetFeature(fid)
        g = f.GetGeometryRef()
        if g is None or g.IsEmpty():
            continue
        gm = metric(g.Buffer(0))
        area = gm.GetArea() or 1.0
        x0, x1, y0, y1 = g.GetEnvelope()
        rows = idx.execute("SELECT p.wkb FROM mem.box b JOIN main.properties p ON p.rowid = b.id "
                           "WHERE b.minx <= ? AND b.maxx >= ? AND b.miny <= ? AND b.maxy >= ?", (x1, x0, y1, y0)).fetchall()
        parts = []  # (share of feature, share of lot)
        for (wkb,) in rows:
            lg = ogr.CreateGeometryFromWkb(bytes(wkb))
            if not lg.Intersects(g):
                continue
            lm = metric(lg.Buffer(0))
            inter = gm.Intersection(lm)
            ia = inter.GetArea() if inter is not None and inter.GetDimension() == 2 else 0.0
            if ia > 0:
                parts.append((ia / area, ia / (lm.GetArea() or 1.0)))
        covered = sum(p[0] for p in parts)
        outside.append(max(0.0, 1.0 - covered))
        main = max(parts, default=(0.0, 0.0))
        in_main.append(main[0])
        big = [p for p in parts if p[0] >= 0.02]
        if main[0] >= 0.95 and main[1] >= 0.95:
            kinds["whole lot (95%+ both ways)"] += 1
        elif main[0] >= 0.95:
            kinds["part of one lot"] += 1
        elif covered >= 0.95 and all(p[1] >= 0.95 for p in big):
            kinds["several whole lots"] += 1
        else:
            kinds["edges do not match lots"] += 1
    n_ok = len(outside)
    rep["alignment"] = {
        "sampled_features": n_ok,
        "kinds_pct": {k: pct(v, n_ok) for k, v in kinds.items()},
        "outside_every_lot_median_pct": round(100 * statistics.median(outside), 2),
        "features_with_5pct_or_more_outside_lots_pct": pct(sum(1 for v in outside if v >= 0.05), n_ok),
    }
    print(json.dumps(rep["alignment"], indent=1, default=str), flush=True)
    if a.out:
        Path(a.out).write_text(json.dumps(rep, indent=1, default=str), encoding="utf-8")
        print("wrote", a.out)


if __name__ == "__main__":
    main()
