"""Build a state's BARRA-R2 150 m wind speed maps (mean, daytime, night-time) as raster map tiles plus value grids.

Reads index/wind-roses-<state>.json (tools/download_barra_wind.ts --state <state> --build: meanSpeed, daySpeed and
nightSpeed for each 0.11 degree square, about 12 km) and writes into <tiles>/<state>/, in the same format as
tools/build_wind_rasters.py (tools/wind_rasters.py):
  barra-wind-mean-150m.pmtiles / .values / .build.json
  barra-wind-day-150m.*        daytime: 07:00 to 18:59 local standard time (no daylight saving)
  barra-wind-night-150m.*      night-time: 19:00 to 06:59 local standard time
  barra-wind-maps.catalog.json ready-made catalogue entries for the state's "Wind Maps" group (files relative to
                               the state's tiles folder), for when the state has a map in the app

These are MUCH coarser than Victoria's 100 m wind maps: one value per BARRA-R2 square of about 12 km, which does not
resolve hills, ridges or valleys. Same speed colours as Victoria's maps. Squares cover the state's box (sea and the
neighbouring states included). CC BY 4.0, Bureau of Meteorology. Preliminary prospecting information only.

    python tools/build_barra_maps.py --state tas
    python tools/build_barra_maps.py --state tas --out <scratch folder> --index <wind-roses-tas.json>
    python tools/build_barra_maps.py --state tas --check 147.3,-42.9     # the three values at a point

Never replaces a file: if any output exists the run stops before writing and names it. No network access.
Runs under QGIS's Python (numpy; re-starts itself there like build_wind_rasters.py).
"""
import argparse
import hashlib
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_wind_rasters as bwr  # noqa: E402  (re-starts under QGIS's Python when needed)
import numpy as np  # noqa: E402

import wind_rasters as wr  # noqa: E402

DATA = bwr.REPO.parent / "web-gis-data"
CREDIT = "CC BY 4.0, Bureau of Meteorology (BARRA-R2)"
MAPS = (
    ("barra-wind-mean-150m", "meanSpeed", "Mean wind speed at 150 m (BARRA-R2, 12 km)", "Mean wind speed at 150 m, all hours"),
    ("barra-wind-day-150m", "daySpeed", "Daytime wind speed at 150 m (BARRA-R2, 12 km)", "Mean wind speed at 150 m, 07:00 to 18:59 local standard time"),
    ("barra-wind-night-150m", "nightSpeed", "Night-time wind speed at 150 m (BARRA-R2, 12 km)", "Mean wind speed at 150 m, 19:00 to 06:59 local standard time"),
)
MINZOOM, MAXZOOM = 4, 8


def grid_array(product, key):
    """(north-up float32 array, geotransform) from a product's row-major-from-the-south list of values."""
    g = product["grid"]
    cols, rows = g["cols"], g["rows"]
    lons, lats = np.array(g["lons"], dtype=np.float64), np.array(g["lats"], dtype=np.float64)
    if len(lons) != cols or len(lats) != rows or cols < 2 or rows < 2:
        raise SystemExit("the grid's size does not match its axes")
    dx = (lons[-1] - lons[0]) / (cols - 1)
    dy = (lats[-1] - lats[0]) / (rows - 1)
    for axis, step in ((lons, dx), (lats, dy)):
        if np.abs(axis - (axis[0] + step * np.arange(len(axis)))).max() > step / 10:
            raise SystemExit("the grid's squares are not evenly spaced")
    raw = product.get(key)
    if not isinstance(raw, list) or len(raw) != cols * rows:
        raise SystemExit(f"{key}: missing or the wrong length (build the roses again with download_barra_wind.ts --state ... --build)")
    vals = np.array([wr.NODATA if v is None else v for v in raw], dtype=np.float32).reshape(rows, cols)
    if key == "meanSpeed":
        hours = np.array([sum(f) for f in product["freq"]], dtype=np.float64).reshape(rows, cols)
        vals[hours == 0] = np.float32(wr.NODATA)  # a square without data has mean 0 in the file
    gt = (float(lons[0] - dx / 2), float(dx), 0.0, float(lats[-1] + dy / 2), 0.0, float(-dy))
    return vals[::-1].copy(), gt


def catalog_entry(state, product, map_id, name, measure, order, stats):
    dn = product.get("dayNight", {})
    when = {"barra-wind-mean-150m": "all hours", "barra-wind-day-150m": f"daytime, {dn.get('day', '')}",
            "barra-wind-night-150m": f"night-time, {dn.get('night', '')}"}[map_id]
    return {
        "id": f"{map_id}-{state}", "name": name, "group": "wind-maps", "order": order, "kind": "raster",
        "source": {"type": "pmtiles", "file": f"{map_id}.pmtiles", "sourceLayer": map_id},
        "minzoom": stats["minzoom"], "maxzoom": stats["maxzoom"], "bounds": stats["bounds"], "fileBytes": stats["pmtilesBytes"],
        "defaultVisible": False, "defaultOpacity": 0.7, "attribution": CREDIT,
        "legend": {"scale": "speed", "stops": [list(s) for s in wr.stops("speed")], "ticks": wr.legend_ticks("speed"), "stepped": True,
                   "note": "m/s at 150 m. Same 3 to 10+ scale as Victoria's speed maps, but one value per BARRA-R2 square of about 12 km: much coarser than Victoria's 100 m maps."},
        "notes": (f"Bureau of Meteorology BARRA-R2 reanalysis, hourly 150 m wind {product['period']} ({product['months']} months), {when}; "
                  "mean of the hourly speeds per square of 0.11 degrees (about 12 km). Built by tools/build_barra_maps.py. Preliminary prospecting information only."),
        "values": {"file": f"{map_id}.values", "measure": measure, "units": "m/s"},
    }


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--state", required=True, help="nsw, qld, sa, wa or tas")
    ap.add_argument("--index", help="roses file (default web-gis-data/index/wind-roses-<state>.json)")
    ap.add_argument("--out", help="output folder (default <tiles folder>/<state>)")
    ap.add_argument("--check", help="lon,lat: print the three values there from the value grids")
    a = ap.parse_args()
    state = a.state.lower()
    if state not in ("nsw", "qld", "sa", "wa", "tas"):
        raise SystemExit("--state must be nsw, qld, sa, wa or tas (Victoria has its own 100 m maps)")
    cfg = bwr.load_config()
    out_dir = Path(a.out) if a.out else Path(cfg["settings"]["out_dir"]) / state
    if a.check:
        lon, lat = (float(v) for v in a.check.split(","))
        for map_id, *_ in MAPS:
            p = out_dir / f"{map_id}.values"
            print(f"{map_id}: {wr.read_value(str(p), lon, lat) if p.exists() else 'no grid'}")
        return
    index = Path(a.index) if a.index else DATA / "index" / f"wind-roses-{state}.json"
    product = json.loads(index.read_text(encoding="utf-8"))
    if product.get("state") != state or product.get("source") != "bom":
        raise SystemExit(f"{index} is not the BARRA-R2 roses file of {state}")
    targets = [out_dir / f"{m[0]}{ext}" for m in MAPS for ext in (".pmtiles", ".values", ".build.json")] + [out_dir / "barra-wind-maps.catalog.json"]
    existing = [str(p) for p in targets if p.exists()]
    if existing:
        raise SystemExit("These outputs already exist; nothing was written (remove or rename them first):\n  " + "\n  ".join(existing))
    out_dir.mkdir(parents=True, exist_ok=True)
    sha = hashlib.sha256(index.read_bytes()).hexdigest()
    entries = []
    for order, (map_id, key, name, measure) in enumerate(MAPS, start=1):
        t0 = time.time()
        arr, gt = grid_array(product, key)
        tiles, bounds, per_zoom = bwr.build_tiles(arr, gt, "speed", MINZOOM, MAXZOOM)
        pm = wr.write_pmtiles(str(out_dir / f"{map_id}.pmtiles"), tiles, bounds, MINZOOM, MAXZOOM, {
            "name": name, "description": f"Display colours only (scale: speed); values in {map_id}.values",
            "type": "overlay", "format": "png", "attribution": CREDIT})
        header, blocks = bwr.build_values(arr, gt, {
            "name": name, "measure": measure, "units": "m/s", "source": index.name, "sourceSha256": sha,
            "sourceCrs": "lon/lat (BARRA-R2 AUS-11 grid, 0.11 degree squares)"})
        vbytes = wr.write_value_grid(str(out_dir / f"{map_id}.values"), header, blocks)
        valid = arr[arr != wr.NODATA]
        stats = {"minzoom": MINZOOM, "maxzoom": MAXZOOM, "bounds": [round(b, 6) for b in bounds], "tilesPerZoom": per_zoom,
                 "pmtilesBytes": pm["bytes"], "valuesBytes": vbytes, "seconds": round(time.time() - t0, 1), "source": index.name,
                 "sourceSha256": sha, "cells": [int(arr.shape[1]), int(arr.shape[0])], "cellDeg": [gt[1], gt[5]],
                 "valueRange": [round(float(valid.min()), 2), round(float(valid.max()), 2)] if valid.size else None,
                 "period": product.get("period"), "months": product.get("months"), "dayNight": product.get("dayNight")}
        (out_dir / f"{map_id}.build.json").write_text(json.dumps({"built": time.strftime("%Y-%m-%dT%H:%M:%S"), "stats": stats}, indent=1), encoding="utf-8")
        entries.append(catalog_entry(state, product, map_id, name, measure, order, stats))
        print(f"{map_id}: z{MINZOOM}-{MAXZOOM}, {pm['tiles']} tiles, {pm['bytes'] / 1e3:.0f} kB tiles + {vbytes / 1e3:.0f} kB values, "
              f"{stats['valueRange']} m/s, {stats['seconds']} s", flush=True)
    (out_dir / "barra-wind-maps.catalog.json").write_text(json.dumps({"state": state, "group": "wind-maps", "layers": entries}, indent=1), encoding="utf-8")
    print(f"done: {out_dir}")


if __name__ == "__main__":
    main()
