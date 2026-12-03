"""Build the ground elevation grid and the "Ground slope" map from downloaded elevation tiles (terrain screening).

Reads elevation GeoTIFFs (default: the DEM-H 1-second tiles tools/download_dem.ts saved in
web-gis-data/downloads/dem-h-1s/tiles/) and writes into the tiles folder (settings.out_dir of tiles.config.json):
  ground-elevation.values      elevations in metres on a lon/lat grid (default 1 second), block-compressed value grid
                               (format: tools/wind_rasters.py); the server samples it for POST /api/terrain/grid
  ground-elevation.json        what it was built from (source, publisher, data date, input files and checksums)
  ground-slope.pmtiles         display tiles: slope in percent over 250 m (as terrain screening measures it);
                               under 5 % left clear; colours only (catalogue layer "Ground slope", off by default)
  ground-slope.build.json      zooms, bounds and sizes (read by build_tiles.py --catalog)

    python tools/build_terrain.py                                  # DEM-H tiles -> the tiles folder
    python tools/build_terrain.py --inputs <folder or files> --out <scratch folder>   # e.g. the 25 m site clips
    python tools/build_terrain.py --source copernicus              # the Copernicus GLO-30 tiles instead
    python tools/build_terrain.py --check 143.9,-37.5              # print the grid's elevation at a point

Inputs in any CRS are warped to EPSG:4326 at the grid's cell size (bilinear); inputs already on that grid are only
mosaicked. Never replaces a file: if any output exists the run stops before writing anything and names it. Sources
are only read. Runs under QGIS's Python (GDAL and numpy); started with ordinary `python` it re-starts itself there
(qgis_python.py). No network access. Then: python tools/build_tiles.py --catalog and python tools/build_glossary.py.
Preliminary prospecting information only.
"""
import argparse
import datetime as dt
import glob
import hashlib
import json
import math
import sys
import tempfile
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import qgis_python  # noqa: E402

qgis_python.ensure_osgeo()

import numpy as np  # noqa: E402
from osgeo import gdal, osr  # noqa: E402

import wind_rasters as wr  # noqa: E402

gdal.UseExceptions()
REPO = Path(__file__).resolve().parent.parent
BLOCK = 256
TILE = 256
NEIGHBOUR_M = 250.0
M_PER_DEG = 111_320.0
SLOPE_NODATA = 255
OUT_NAMES = ("ground-elevation.values", "ground-elevation.json", "ground-slope.pmtiles", "ground-slope.build.json")
SOURCES = {
    "dem-h": {"folder": "dem-h-1s", "publisher": "Geoscience Australia",
              "dataset": "DEM-H: 1 second SRTM Digital Elevation Model, hydrologically enforced",
              "dataDate": "2000", "dataDateNote": "SRTM radar capture, February 2000 (DEM-H itself released 2011)"},
    "copernicus": {"folder": "copernicus-glo30", "publisher": "European Space Agency / Copernicus",
                   "dataset": "Copernicus DEM GLO-30", "dataDate": "2015", "dataDateNote": "TanDEM-X capture 2011-2015"},
}


def load_config():
    return json.loads((REPO / "tools" / "tiles.config.json").read_text(encoding="utf-8"))


def input_files(args, cfg):
    if args.inputs:
        files = []
        for item in args.inputs:
            p = Path(item)
            files += sorted(p.glob(args.pattern)) if p.is_dir() else [Path(f) for f in glob.glob(item)]
        return files
    folder = Path(cfg["settings"]["roots"]["downloads"]) / SOURCES[args.source]["folder"] / "tiles"
    return sorted(folder.glob("*.tif"))


def geographic(ds):
    srs = ds.GetSpatialRef()
    return srs is not None and srs.IsGeographic() and srs.GetAuthorityCode(None) in ("4326", "4283", "7844")


def mosaic(files, res, work):
    """A VRT of the inputs on a lon/lat grid of `res` degrees: a plain mosaic when they already are, else a warp."""
    on_grid = True
    for f in files:
        ds = gdal.Open(str(f))
        gt = ds.GetGeoTransform()
        if not geographic(ds) or abs(gt[1] - res) > res * 1e-6 or abs(abs(gt[5]) - res) > res * 1e-6:
            on_grid = False
        ds = None
    vrt = str(Path(work) / "mosaic.vrt")
    if on_grid:
        gdal.BuildVRT(vrt, [str(f) for f in files], srcNodata=None, VRTNodata=wr.NODATA)
        how = "mosaicked (already on the grid)"
    else:
        # Each file warped on its own (a warp VRT reads only its first source), then the warped files mosaicked.
        parts = []
        for k, f in enumerate(files):
            part = str(Path(work) / f"warp-{k}.vrt")
            gdal.Warp(part, str(f), format="VRT", dstSRS="EPSG:4326", xRes=res, yRes=res, targetAlignedPixels=True,
                      resampleAlg="bilinear", dstNodata=wr.NODATA, outputType=gdal.GDT_Float32)
            parts.append(part)
        gdal.BuildVRT(vrt, parts, VRTNodata=wr.NODATA)
        how = "warped to EPSG:4326 (bilinear)"
    return gdal.Open(vrt), how


def read_rows(band, r0, r1, width, height):
    """Rows r0..r1 (clipped to the raster; rows outside are no-data) as float32 with NaN for no-data."""
    out = np.full((r1 - r0, width), np.nan, dtype=np.float32)
    a, b = max(0, r0), min(height, r1)
    if b > a:
        arr = band.ReadAsArray(0, a, width, b - a).astype(np.float32)
        nd = band.GetNoDataValue()
        if nd is not None:
            arr[arr == np.float32(nd)] = np.nan
        arr[(arr == np.float32(wr.NODATA)) | (arr < -1000) | (arr > 10000)] = np.nan
        out[a - r0:b - r0] = arr
    return out


def slope_strip(z, pad, lat_mid, res):
    """Slope percent from the ground NEIGHBOUR_M north, south, east and west (as terrain.ts), for the rows of `z`
    between `pad` and len - pad. NaN where a neighbour is missing."""
    dy = res * M_PER_DEG
    dx = res * M_PER_DEG * math.cos(math.radians(lat_mid))
    ky = max(1, round(NEIGHBOUR_M / dy))
    kx = max(1, round(NEIGHBOUR_M / dx))
    h, w = z.shape
    core = z[pad:h - pad]
    out = np.full(core.shape, np.nan, dtype=np.float32)
    if w <= 2 * kx:
        return out
    north = z[pad - ky:h - pad - ky]
    south = z[pad + ky:h - pad + ky]
    gy = (north - south) / (2 * ky * dy)
    gx = np.full(core.shape, np.nan, dtype=np.float32)
    gx[:, kx:w - kx] = (core[:, 2 * kx:] - core[:, :w - 2 * kx]) / (2 * kx * dx)
    out[:] = np.hypot(gx, gy) * 100
    return out


def value_blocks(band, width, height, slope_ds, res, gt, progress):
    """Encoded value-grid blocks row by row; meanwhile writes the slope (whole percent, 255 = none) to slope_ds."""
    bx, by = math.ceil(width / BLOCK), math.ceil(height / BLOCK)
    pad = max(1, round(NEIGHBOUR_M / (res * M_PER_DEG))) + 1
    sband = slope_ds.GetRasterBand(1)
    for j in range(by):
        r0, r1 = j * BLOCK, min(height, (j + 1) * BLOCK)
        z = read_rows(band, r0 - pad, r1 + pad, width, height)
        rows = z[pad:pad + (r1 - r0)]
        if np.isfinite(rows).any():
            lat_mid = gt[3] + gt[5] * (r0 + r1) / 2
            s = slope_strip(z, pad, lat_mid, res)[:r1 - r0]
            sb = np.where(np.isfinite(s), np.clip(np.round(s), 0, 254), SLOPE_NODATA).astype(np.uint8)
            sband.WriteArray(sb, 0, r0)
        for i in range(bx):
            block = np.full((BLOCK, BLOCK), wr.NODATA, dtype="<f4")
            part = rows[:, i * BLOCK:(i + 1) * BLOCK]
            block[:part.shape[0], :part.shape[1]] = np.where(np.isfinite(part), part, wr.NODATA)
            yield wr.encode_block(block.tobytes(), not (block != wr.NODATA).any())
        progress(j + 1, by)


def slope_tiles(slope_path, minzoom, maxzoom):
    """PNG tiles of the slope (percent) with the "slope" scale; under 5 % and no-data are left clear."""
    ds = gdal.Open(slope_path)
    band = ds.GetRasterBand(1)
    x0, dx, _, y0, _, dy = ds.GetGeoTransform()
    w, h = ds.RasterXSize, ds.RasterYSize
    bounds = (x0, y0 + h * dy, x0 + w * dx, y0)
    pal = wr.palette("slope")
    tiles, per_zoom = {}, {}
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
                ri, ci = np.where(rok)[0], np.where(cok)[0]
                ra, rb = int(rows[ri].min()), int(rows[ri].max()) + 1
                ca, cb = int(cols[ci].min()), int(cols[ci].max()) + 1
                fy = max(1, math.ceil((rb - ra) / 1024))
                fx = max(1, math.ceil((cb - ca) / 1024))
                win = band.ReadAsArray(ca, ra, cb - ca, rb - ra, buf_xsize=math.ceil((cb - ca) / fx), buf_ysize=math.ceil((rb - ra) / fy))
                sub = win[np.ix_(np.minimum((rows[ri] - ra) // fy, win.shape[0] - 1), np.minimum((cols[ci] - ca) // fx, win.shape[1] - 1))]
                vals = np.full((TILE, TILE), wr.NODATA, dtype=np.float32)
                vals[np.ix_(ri, ci)] = np.where((sub == SLOPE_NODATA) | (sub < 5), wr.NODATA, sub).astype(np.float32)
                if not (vals != wr.NODATA).any():
                    continue
                tiles[(z, tx, ty)] = wr.png_indexed(wr.indexes(vals, "slope").tobytes(), TILE, TILE, pal)
                count += 1
        per_zoom[z] = count
    return tiles, bounds, per_zoom


def sha_of(path, recorded):
    if path.name[:-4] in recorded and recorded[path.name[:-4]].get("sha256"):
        return recorded[path.name[:-4]]["sha256"]
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--source", choices=sorted(SOURCES), default="dem-h", help="which download to build from (default dem-h)")
    ap.add_argument("--inputs", nargs="+", help="elevation GeoTIFFs or folders instead of the download (any CRS)")
    ap.add_argument("--pattern", default="*.tif", help="files to take from an --inputs folder (default *.tif)")
    ap.add_argument("--out", help="output folder (default: settings.out_dir of tiles.config.json)")
    ap.add_argument("--res-arcsec", type=float, default=1.0, help="grid cell size in arc seconds (default 1)")
    ap.add_argument("--minzoom", type=int, default=6)
    ap.add_argument("--maxzoom", type=int, default=12)
    ap.add_argument("--no-tiles", action="store_true", help="only the elevation grid, no Ground slope map")
    ap.add_argument("--check", help="lon,lat: print the elevation grid's value there")
    a = ap.parse_args(argv)
    cfg = load_config()
    out_dir = Path(a.out or cfg["settings"]["out_dir"])
    if a.check:
        lon, lat = (float(v) for v in a.check.split(","))
        print(wr.read_value(str(out_dir / "ground-elevation.values"), lon, lat))
        return
    files = input_files(a, cfg)
    if not files:
        raise SystemExit("No elevation files found. Download them first: node tools/download_dem.ts (see its --probe), or pass --inputs.")
    names = OUT_NAMES if not a.no_tiles else OUT_NAMES[:2]
    existing = [str(out_dir / n) for n in names if (out_dir / n).exists()]
    if existing:
        raise SystemExit("These outputs already exist; nothing was written (remove or rename them first):\n  " + "\n  ".join(existing))
    out_dir.mkdir(parents=True, exist_ok=True)
    res = a.res_arcsec / 3600.0
    src = SOURCES[a.source] if not a.inputs else {"publisher": "not recorded (files given by hand)", "dataset": "elevation files given by hand",
                                                    "dataDate": None, "dataDateNote": None}
    dl = Path(cfg["settings"]["roots"]["downloads"]) / SOURCES[a.source]["folder"] / "download.json"
    recorded = json.loads(dl.read_text(encoding="utf-8")).get("tiles", {}) if (dl.exists() and not a.inputs) else {}
    t0 = time.time()
    work_root = Path(cfg["settings"].get("work_dir") or tempfile.gettempdir())
    work_root.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="terrain-", dir=str(work_root)) as work:
        ds, how = mosaic(files, res, work)
        band = ds.GetRasterBand(1)
        gt = ds.GetGeoTransform()
        width, height = ds.RasterXSize, ds.RasterYSize
        print(f"{len(files)} input files, {how}: {width} x {height} cells of {a.res_arcsec:g}\"", flush=True)
        slope_path = str(Path(work) / "slope.tif")
        sds = gdal.GetDriverByName("GTiff").Create(slope_path, width, height, 1, gdal.GDT_Byte,
                                                    ["TILED=YES", "COMPRESS=DEFLATE", "SPARSE_OK=TRUE", "BIGTIFF=IF_SAFER"])
        sds.SetGeoTransform(gt)
        srs = osr.SpatialReference()
        srs.ImportFromEPSG(4326)
        sds.SetProjection(srs.ExportToWkt())
        sds.GetRasterBand(1).SetNoDataValue(SLOPE_NODATA)
        sds.GetRasterBand(1).Fill(SLOPE_NODATA)

        def progress(j, n):
            if j == n or j % 10 == 0:
                print(f"  elevation grid: {j}/{n} block rows, {time.time() - t0:.0f} s", flush=True)

        header = {"width": width, "height": height, "geotransform": list(gt), "nodata": wr.NODATA, "block": BLOCK,
                  "blocksX": math.ceil(width / BLOCK), "blocksY": math.ceil(height / BLOCK),
                  "name": "Ground elevation", "measure": "Ground elevation", "units": "metres", "source": src["dataset"]}
        vbytes = wr.write_value_grid_stream(str(out_dir / "ground-elevation.values"), header, value_blocks(band, width, height, sds, res, gt, progress))
        sds.FlushCache()
        sds = None
        bounds = [round(gt[0], 6), round(gt[3] + height * gt[5], 6), round(gt[0] + width * gt[1], 6), round(gt[3], 6)]
        meta = {"built": dt.datetime.now().isoformat(timespec="seconds"), "source": src["dataset"], "publisher": src["publisher"],
                "dataDate": src["dataDate"], "dataDateNote": src["dataDateNote"], "how": how, "cellArcsec": a.res_arcsec,
                "cells": [width, height], "bounds": bounds, "valuesBytes": vbytes,
                "inputs": [{"file": f.name, "bytes": f.stat().st_size, "sha256": sha_of(f, recorded)} for f in files]}
        if not a.no_tiles:
            tiles, tb, per_zoom = slope_tiles(slope_path, a.minzoom, a.maxzoom)
            pm = wr.write_pmtiles(str(out_dir / "ground-slope.pmtiles"), tiles, tb, a.minzoom, a.maxzoom, {
                "name": "Ground slope", "description": "Slope in percent over 250 m (terrain screening); under 5 % clear. Display colours only.",
                "type": "overlay", "format": "png", "attribution": f"{src['publisher']}"})
            stats = {"minzoom": a.minzoom, "maxzoom": a.maxzoom, "bounds": [round(b, 6) for b in tb], "tilesPerZoom": per_zoom,
                     "pmtilesBytes": pm["bytes"], "seconds": round(time.time() - t0, 1), "source": src["dataset"]}
            (out_dir / "ground-slope.build.json").write_text(json.dumps({"built": time.strftime("%Y-%m-%dT%H:%M:%S"), "stats": stats}, indent=1), encoding="utf-8")
            meta["slopeTiles"] = {"tiles": pm["tiles"], "bytes": pm["bytes"]}
            print(f"ground-slope: z{a.minzoom}-{a.maxzoom}, {pm['tiles']} tiles, {pm['bytes'] / 1e6:.1f} MB", flush=True)
        ds = None
        (out_dir / "ground-elevation.json").write_text(json.dumps(meta, indent=1), encoding="utf-8")
    print(f"ground-elevation: {vbytes / 1e6:.1f} MB, {time.time() - t0:.0f} s; into {out_dir}")
    print("done; now run: python tools/build_tiles.py --catalog, then python tools/build_glossary.py")


if __name__ == "__main__":
    main()
