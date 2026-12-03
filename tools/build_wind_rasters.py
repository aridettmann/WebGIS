"""Build the wind maps (old sources 457-461) as raster map tiles plus a value grid per map.

For every entry of `rasters` in tools/tiles.config.json this writes into the tiles folder (settings.out_dir):
  <id>.pmtiles     PNG map tiles (PMTiles v3, Web Mercator, 256 px) coloured with the owner's scale
  <id>.values      the ORIGINAL float32 cell values, block-compressed, for reading a value at a clicked point at
                   run time without GDAL (format: tools/wind_rasters.py)
  <id>.build.json  zooms, bounds and sizes (read by build_tiles.py when it writes the catalogue)

Tiles sample the source cell under each tile pixel's centre (nearest cell, also for the lower zooms), so colours
stay true to the source values and nothing is smoothed. The highest zoom is the first whose pixels are at least
as fine as the source cells (about 100 m cells -> zoom 11; the 250 m shear grid -> zoom 10); the map draws deeper
zooms by enlarging those tiles (nearest).

    python tools/build_wind_rasters.py                         # all wind maps into the tiles folder
    python tools/build_wind_rasters.py --only wind-shear-alpha --out <scratch folder>
    python tools/build_wind_rasters.py --check 145.5,-37.5     # print source and grid values at a point

Never replaces a file: if any output already exists the run stops before writing anything and names it.
Sources are only read. Runs under QGIS's Python (GDAL `osgeo` and numpy); started with ordinary `python` it
re-starts itself there (see qgis_python.py). No network access. Then run `python tools/build_tiles.py --catalog`.
"""
import argparse
import hashlib
import json
import math
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import qgis_python  # noqa: E402

qgis_python.ensure_osgeo()

import numpy as np  # noqa: E402
from osgeo import gdal  # noqa: E402

import wind_rasters as wr  # noqa: E402

gdal.UseExceptions()
REPO = Path(__file__).resolve().parent.parent
BLOCK = 256
TILE = 256


def load_config():
    return json.loads((REPO / "tools" / "tiles.config.json").read_text(encoding="utf-8"))


def source_file(cfg, entry):
    s = entry["source"]
    return Path(cfg["settings"]["roots"][s["root"]]) / s["path"]


def outputs(out_dir, entry):
    return [out_dir / f"{entry['id']}{ext}" for ext in (".pmtiles", ".values", ".build.json")]


def read_source(path):
    ds = gdal.Open(str(path))
    band = ds.GetRasterBand(1)
    gt = ds.GetGeoTransform()
    if gt[2] != 0 or gt[4] != 0:
        raise SystemExit(f"{path.name}: rotated rasters are not supported")
    srs = ds.GetSpatialRef()
    if srs is not None and srs.GetAuthorityCode(None) not in (None, "4326", "4283", "7844"):
        raise SystemExit(f"{path.name}: expected geographic lon/lat (EPSG:4326 / 4283 / 7844), found {srs.GetName()}")
    nodata = band.GetNoDataValue()
    arr = band.ReadAsArray().astype(np.float32)
    if nodata is not None and nodata != wr.NODATA:
        arr[arr == np.float32(nodata)] = np.float32(wr.NODATA)
    arr[~np.isfinite(arr)] = np.float32(wr.NODATA)
    units = band.GetUnitType() or None
    return arr, gt, (srs.GetName() if srs is not None else None), units


def auto_maxzoom(dx):
    """First zoom whose pixel (degrees of longitude) is at least as fine as the source cell."""
    for z in range(4, 16):
        if 360.0 / (1 << z) / TILE <= abs(dx):
            return z
    return 15


def build_tiles(arr, gt, scale, minzoom, maxzoom):
    x0, dx, _, y0, _, dy = gt
    h, w = arr.shape
    bounds = (x0, y0 + h * dy, x0 + w * dx, y0)
    tiles = {}
    per_zoom = {}
    pal = wr.palette(scale)
    for z in range(minzoom, maxzoom + 1):
        tx0, tx1, ty0, ty1 = wr.tile_range(bounds, z)
        count = 0
        for ty in range(ty0, ty1 + 1):
            lats = np.array([wr.y_to_lat(ty + (i + .5) / TILE, z) for i in range(TILE)])
            rows = np.floor((lats - y0) / dy).astype(np.int64)
            rok = (rows >= 0) & (rows < h)
            if not rok.any():
                continue
            for tx in range(tx0, tx1 + 1):
                lons = wr.x_to_lon(tx + (np.arange(TILE) + .5) / TILE, z)
                cols = np.floor((lons - x0) / dx).astype(np.int64)
                cok = (cols >= 0) & (cols < w)
                if not cok.any():
                    continue
                vals = np.full((TILE, TILE), wr.NODATA, dtype=np.float32)
                ri, ci = np.where(rok)[0], np.where(cok)[0]
                vals[np.ix_(ri, ci)] = arr[np.ix_(rows[ri], cols[ci])]
                if not (vals != wr.NODATA).any():
                    continue
                tiles[(z, tx, ty)] = wr.png_indexed(wr.indexes(vals, scale).tobytes(), TILE, TILE, pal)
                count += 1
        per_zoom[z] = count
    return tiles, bounds, per_zoom


def build_values(arr, gt, extra):
    h, w = arr.shape
    bx, by = math.ceil(w / BLOCK), math.ceil(h / BLOCK)
    blocks = []
    for j in range(by):
        for i in range(bx):
            block = np.full((BLOCK, BLOCK), wr.NODATA, dtype="<f4")
            part = arr[j * BLOCK:(j + 1) * BLOCK, i * BLOCK:(i + 1) * BLOCK]
            block[:part.shape[0], :part.shape[1]] = part
            blocks.append(wr.encode_block(block.tobytes(), not (block != wr.NODATA).any()))
    header = {"width": w, "height": h, "geotransform": list(gt), "nodata": wr.NODATA, "block": BLOCK,
              "blocksX": bx, "blocksY": by, **extra}
    return header, blocks


def check_point(cfg, out_dir, entries, lon, lat):
    for e in entries:
        arr, gt, _, _ = read_source(source_file(cfg, e))
        col = math.floor((lon - gt[0]) / gt[1])
        row = math.floor((lat - gt[3]) / gt[5])
        src = float(arr[row, col]) if 0 <= row < arr.shape[0] and 0 <= col < arr.shape[1] else None
        grid = out_dir / f"{e['id']}.values"
        got = wr.read_value(str(grid), lon, lat) if grid.exists() else "no grid"
        print(f"{e['id']}: source {src} grid {got}")


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--out", help="output folder (default: settings.out_dir of tiles.config.json)")
    ap.add_argument("--only", help="comma-separated raster ids")
    ap.add_argument("--check", help="lon,lat: print the source value and the value grid's value there")
    a = ap.parse_args()
    cfg = load_config()
    out_dir = Path(a.out or cfg["settings"]["out_dir"])
    entries = [e for e in cfg.get("rasters", []) if e.get("enabled", True) and not e.get("builder")]  # others have their own builder
    if a.only:
        wanted = set(a.only.split(","))
        entries = [e for e in entries if e["id"] in wanted]
    if a.check:
        lon, lat = (float(v) for v in a.check.split(","))
        return check_point(cfg, out_dir, entries, lon, lat)
    missing = [str(source_file(cfg, e)) for e in entries if not source_file(cfg, e).exists()]
    if missing:
        raise SystemExit("Source rasters not found:\n  " + "\n  ".join(missing))
    existing = [str(p) for e in entries for p in outputs(out_dir, e) if p.exists()]
    if existing:
        raise SystemExit("These outputs already exist; nothing was written (remove or rename them first):\n  " + "\n  ".join(existing))
    out_dir.mkdir(parents=True, exist_ok=True)
    for e in entries:
        t0 = time.time()
        src = source_file(cfg, e)
        arr, gt, srs_name, units = read_source(src)
        maxzoom = e.get("maxzoom") or auto_maxzoom(gt[1])
        minzoom = e.get("minzoom", 5)
        tiles, bounds, per_zoom = build_tiles(arr, gt, e["scale"], minzoom, maxzoom)
        pm = wr.write_pmtiles(str(out_dir / f"{e['id']}.pmtiles"), tiles, bounds, minzoom, maxzoom, {
            "name": e["catalog"]["name"], "description": f"Display colours only (scale: {e['scale']}); values in {e['id']}.values",
            "type": "overlay", "format": "png", "attribution": e["catalog"].get("attribution", "")})
        sha = hashlib.sha256(src.read_bytes()).hexdigest()
        header, blocks = build_values(arr, gt, {
            "name": e["catalog"]["name"], "measure": e["values"]["measure"],
            "units": units or e["values"].get("units"), "source": src.name, "sourceSha256": sha,
            "sourceCrs": srs_name or e.get("assume_crs", "EPSG:4326 (not stated in the file)")})
        vbytes = wr.write_value_grid(str(out_dir / f"{e['id']}.values"), header, blocks)
        stats = {"minzoom": minzoom, "maxzoom": maxzoom, "bounds": [round(b, 6) for b in bounds], "tilesPerZoom": per_zoom,
                 "pmtilesBytes": pm["bytes"], "valuesBytes": vbytes, "seconds": round(time.time() - t0, 1),
                 "source": src.name, "sourceSha256": sha, "cells": [int(arr.shape[1]), int(arr.shape[0])], "cellDeg": [gt[1], gt[5]]}
        (out_dir / f"{e['id']}.build.json").write_text(json.dumps({"built": time.strftime("%Y-%m-%dT%H:%M:%S"), "stats": stats}, indent=1), encoding="utf-8")
        print(f"{e['id']}: z{minzoom}-{maxzoom}, {pm['tiles']} tiles, {pm['bytes'] / 1e6:.1f} MB tiles + {vbytes / 1e6:.1f} MB values, "
              f"{stats['seconds']} s", flush=True)
    print("done; now run: python tools/build_tiles.py --catalog")


if __name__ == "__main__":
    main()
