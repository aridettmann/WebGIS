"""Build a coarse overview of the ground elevation grid for the wide 3D ground and hill shading tiles.

The server makes 3D ground tiles (GET /api/terrain/dem/z/x/y, app/server/src/topography/demTiles.ts) from
ground-elevation.values. A wide tile (zoom 8 or 9: the far side of a tilted 3D view, hill shading zoomed out)
unpacks hundreds of that file's blocks and took 0.5 to 0.8 s each; a tilted view asks for dozens, and other requests
(Topography's ground heights) waited a minute behind them (owner, 26 Nov 2026). This writes
  ground-elevation-overview.values   the same grid with each 8 x 8 cells averaged (about 240 m; no-data cells left out)
which the server uses for those wide tiles only. Same value grid format (tools/wind_rasters.py).

    python tools/build_terrain_overview.py                       # tiles folder -> tiles folder
    python tools/build_terrain_overview.py --out <scratch folder>

Never replaces a file. Only reads ground-elevation.values. Runs under QGIS's Python (numpy). No network access.
Preliminary prospecting information only.
"""
import argparse
import json
import struct
import sys
import time
import zlib
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import qgis_python  # noqa: E402

qgis_python.ensure_osgeo()

import numpy as np  # noqa: E402

import wind_rasters as wr  # noqa: E402

REPO = Path(__file__).resolve().parent.parent
FACTOR = 8
SOURCE = "ground-elevation.values"
OUT = "ground-elevation-overview.values"


def read_header(f):
    if f.read(8) != wr.MAGIC:
        raise SystemExit("not a value grid file")
    (hl,) = struct.unpack("<I", f.read(4))
    h = json.loads(f.read(hl).decode("utf-8"))
    n = h["blocksX"] * h["blocksY"]
    index = struct.unpack(f"<{2 * n}I", f.read(8 * n))
    return h, index


def overview_blocks(f, h, index):
    """Compressed overview blocks, row-major; each covers FACTOR x FACTOR source blocks."""
    b = h["block"]
    if b % FACTOR:
        raise SystemExit(f"block size {b} is not a multiple of {FACTOR}")
    nodata = h["nodata"]
    obx = -(-h["blocksX"] // FACTOR)
    oby = -(-h["blocksY"] // FACTOR)
    part = b // FACTOR
    for oj in range(oby):
        for oi in range(obx):
            out = np.full((b, b), nodata, dtype="<f4")
            any_value = False
            for dj in range(FACTOR):
                for di in range(FACTOR):
                    sj, si = oj * FACTOR + dj, oi * FACTOR + di
                    if sj >= h["blocksY"] or si >= h["blocksX"]:
                        continue
                    k = sj * h["blocksX"] + si
                    off, ln = index[2 * k], index[2 * k + 1]
                    if not ln:
                        continue
                    f.seek(off)
                    cells = np.frombuffer(wr.unshuffle(zlib.decompress(f.read(ln))), dtype="<f4").reshape(b, b).astype(np.float64)
                    valid = np.isfinite(cells) & (cells != nodata)
                    s = np.where(valid, cells, 0).reshape(part, FACTOR, part, FACTOR).sum(axis=(1, 3))
                    c = valid.reshape(part, FACTOR, part, FACTOR).sum(axis=(1, 3))
                    mean = np.where(c > 0, s / np.maximum(c, 1), nodata).astype("<f4")
                    out[dj * part:(dj + 1) * part, di * part:(di + 1) * part] = mean
                    any_value = any_value or bool((c > 0).any())
            yield wr.encode_block(out.tobytes(), not any_value)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--out", help="output folder (default: settings.out_dir of tiles.config.json)")
    ap.add_argument("--source", help="ground-elevation.values to read (default: in the tiles folder)")
    a = ap.parse_args(argv)
    cfg = json.loads((REPO / "tools" / "tiles.config.json").read_text(encoding="utf-8"))
    tiles = Path(cfg["settings"]["out_dir"])
    src = Path(a.source) if a.source else tiles / SOURCE
    out = Path(a.out or tiles) / OUT
    if out.exists():
        raise SystemExit(f"{out} already exists; nothing was written (remove or rename it first)")
    out.parent.mkdir(parents=True, exist_ok=True)
    t0 = time.time()
    with open(src, "rb") as f:
        h, index = read_header(f)
        x0, dx, r1, y0, r2, dy = h["geotransform"]
        header = {
            "width": -(-h["width"] // FACTOR), "height": -(-h["height"] // FACTOR),
            "geotransform": [x0, dx * FACTOR, r1, y0, r2, dy * FACTOR], "nodata": h["nodata"], "block": h["block"],
            "blocksX": -(-h["blocksX"] // FACTOR), "blocksY": -(-h["blocksY"] // FACTOR),
            "name": "Ground elevation overview", "measure": f"mean of {FACTOR} x {FACTOR} cells of {SOURCE}",
            "units": h.get("units", "m"), "source": SOURCE,
        }
        size = wr.write_value_grid_stream(str(out), header, overview_blocks(f, h, index))
    print(f"{OUT}: {header['width']} x {header['height']} cells, {size / 1e6:.1f} MB, {time.time() - t0:.0f} s -> {out}")


if __name__ == "__main__":
    main()
