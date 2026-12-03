"""Microsoft Global ML Building Footprints (zoom-9 quadkey .csv.gz files, one GeoJSON feature per line) -> one
GeoPackage of the footprints whose centre lies in a lon/lat box, for a state's home-map building layers.

    python tools/prep_ms_buildings.py <folder of quadkey-*.csv.gz> <out.gpkg> --bbox 137.9,-29.4,153.8,-9.0
    python tools/prep_ms_buildings.py --points <footprints.gpkg> <points.gpkg> [--min-area 50]
                                    # one point per footprint (inside it), for the low zooms

Only the quadkey tiles that touch the box are read. Each footprint keeps Microsoft's `height` and `confidence`
(-1 = not given) and gets its area in square metres (worked out in the GDA2020 MGA zone of its own longitude, so no
maths in degrees) and `zone` (that MGA zone). Reads only; refuses to write over an existing file (give a new name).
Licence of the result: ODbL 1.0 like the source ("(c) Microsoft, Global ML Building Footprints, ODbL"); a shared copy
must stay ODbL. Footprints are machine-made and unverified: preliminary prospecting information only.
"""
import argparse
import gzip
import json
import sys
import time
from pathlib import Path


def quadkey_bbox(qk):
    """Lon/lat box of a quadkey tile."""
    import math
    x = y = 0
    z = len(qk)
    for i, ch in enumerate(qk):
        mask = 1 << (z - i - 1)
        d = int(ch)
        if d & 1:
            x |= mask
        if d & 2:
            y |= mask
    n = 2 ** z

    def lat(yy):
        return math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * yy / n))))
    return (x / n * 360 - 180, lat(y + 1), (x + 1) / n * 360 - 180, lat(y))


def touches(a, b):
    return a[0] <= b[2] and a[2] >= b[0] and a[1] <= b[3] and a[3] >= b[1]


def mga_zone(lon):
    return int((lon + 180) // 6) + 1


def read_tile(path, bbox):
    import shapely
    heights, confs, geoms = [], [], []
    with gzip.open(path, "rt", encoding="utf-8") as f:
        for line in f:
            if not line.strip():
                continue
            feat = json.loads(line)
            g = shapely.geometry.shape(feat["geometry"])
            c = g.centroid
            if not (bbox[0] <= c.x <= bbox[2] and bbox[1] <= c.y <= bbox[3]):
                continue
            p = feat.get("properties") or {}
            heights.append(p.get("height"))
            confs.append(p.get("confidence"))
            geoms.append(g)
    return heights, confs, geoms


def points(src, out, min_area):
    """A point inside each footprint of at least `min_area` m2 (a new file; never overwrites)."""
    import pyogrio
    out = Path(out)
    if out.exists():
        sys.exit(f"{out} already exists: give a new name (outputs are never overwritten)")
    df = pyogrio.read_dataframe(src, layer="buildings", where=f"area_m2 >= {float(min_area)}")
    df = df.set_geometry(df.geometry.representative_point())
    pyogrio.write_dataframe(df, out, layer="building_points", driver="GPKG")
    print(json.dumps({"out": str(out), "points": len(df), "min_area_m2": min_area}))


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("folder")
    ap.add_argument("out")
    ap.add_argument("--bbox", help="lon,lat,lon,lat (EPSG:4326)")
    ap.add_argument("--points", action="store_true", help="folder = a footprints GeoPackage made by this tool")
    ap.add_argument("--min-area", type=float, default=50.0)
    a = ap.parse_args(argv)
    import geopandas as gpd
    import pyogrio
    if a.points:
        return points(a.folder, a.out, a.min_area)
    if not a.bbox:
        sys.exit("--bbox is needed")

    bbox = [float(v) for v in a.bbox.split(",")]
    out = Path(a.out)
    if out.exists():
        sys.exit(f"{out} already exists: give a new name (outputs are never overwritten)")
    tiles = sorted(p for p in Path(a.folder).glob("quadkey-*.csv.gz")
                   if touches(quadkey_bbox(p.name.split("-")[1].split(".")[0]), bbox))
    print(f"{len(tiles)} quadkey tiles touch the box", flush=True)
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_name(out.stem + ".partial.gpkg")
    if tmp.exists():
        tmp.unlink()
    t0, total = time.time(), 0
    for i, p in enumerate(tiles, 1):
        h, c, g = read_tile(p, bbox)
        if not g:
            continue
        df = gpd.GeoDataFrame({"height": h, "confidence": c}, geometry=g, crs="EPSG:4326")
        df["zone"] = [mga_zone(geom.centroid.x) for geom in g]
        df["area_m2"] = 0.0
        for zone in sorted(df["zone"].unique()):
            sel = df["zone"] == zone
            df.loc[sel, "area_m2"] = df.loc[sel].geometry.to_crs(f"EPSG:{7800 + int(zone)}").area.round(1)
        pyogrio.write_dataframe(df, tmp, layer="buildings", driver="GPKG", append=tmp.exists())
        total += len(df)
        if i % 20 == 0 or i == len(tiles):
            print(f"  {i}/{len(tiles)} tiles, {total:,} footprints, {time.time() - t0:.0f} s", flush=True)
    tmp.replace(out)
    print(json.dumps({"out": str(out), "footprints": total, "tiles": len(tiles), "seconds": round(time.time() - t0)}))


if __name__ == "__main__":
    main()
