"""Pure helpers for the wind map raster step (tools/build_wind_rasters.py): the owner's colour scales, a PNG
encoder, a PMTiles v3 writer for raster (PNG) tiles, and the value grid file the server samples at run time.

No GDAL here (numpy only where noted), so the pieces are unit-tested with plain Python
(tools/tests/test_wind_rasters.py). Preliminary prospecting information only.

Colour scales (docs/spec/03 "Wind"; same numbers as the old app's runtime/wind_value_style.py, read only):
  speed  (459 mean, 460 day, 461 night): ONE fixed scale of solid bands, the Wind Pioneers map's colours (owner,
         26 Nov 2026: "the WP map looks clearer"): a quarter unit wide from 3.25 to 9, half a unit to 10; below
         3.25 dark purple, 10 and over cream. Each cell takes its band's colour (no blending).
  shear  (458): its own -0.2 to 0.5 scale, 0.05 steps, anchors evenly spread.
  value  (457): its own percentile scale, 41 stops (2.5-percentile breaks of the source).
Values between stops are interpolated linearly; values outside the scale take the end colours; no-data cells are
transparent. The colours are for display only; the original cell values are kept in the value grid.

Value grid (`<id>.values`, read by app/server/src/valueGrid.ts):
  bytes 0-7    b"WGRID001"
  bytes 8-11   uint32 LE: length H of the JSON header
  H bytes      JSON header (UTF-8): width, height, geotransform [x0, dx, 0, y0, 0, dy] (lon/lat degrees),
               nodata, block (cells per block side), blocksX, blocksY, dtype "float32", compression
               "deflate-shuffle", plus descriptive fields (name, measure, units, source file, sha256)
  index        blocksX * blocksY entries (row-major), each two uint32 LE: absolute offset and length
               (length 0 = the whole block is no-data)
  blocks       each block: block*block float32 cells (row-major, edge blocks padded with no-data), the four
               bytes of every float split into four planes (byte shuffle), then zlib-deflated
Reading the value at a point: column = floor((lon - x0) / dx), row = floor((lat - y0) / dy); the exact float32 of
the source cell comes back (no interpolation).
"""
import json
import math
import struct
import zlib

ANCHORS = ("#30213f", "#7462a2", "#5ba8ce", "#4aa4aa", "#79ac56", "#e7e570", "#f6bc50", "#e58339", "#c54431",
           "#d99891", "#fff7e5")
# Strong colours through 95 % of the ramp; rose and cream only at the very top (small pale tail).
ANCHOR_POSITIONS = (0, .1, .2, .3, .4, .5, .63, .78, .95, .995, 1)
SPEED_BREAKS = tuple(round(3 + i * .25, 2) for i in range(29))
SHEAR_BREAKS = tuple(round(-.2 + i * .05, 2) for i in range(15))
# Source 457: fixed 2.5-percentile breaks (41) from the old app (a whole-raster nearest-cell sample).
VALUE_BREAKS = (
    3.1540000438690186, 4.903565323352814, 5.374200367927552, 5.695680141448975, 5.9558180809021,
    6.166546404361725, 6.343343424797058, 6.509170055389404, 6.652715969085693, 6.797035229206085,
    6.93547511100769, 7.050129389762879, 7.136566972732544, 7.194934332370758, 7.241921496391297,
    7.281427323818207, 7.3164060592651365, 7.348416638374329, 7.374159812927246, 7.400417935848236,
    7.42485499382019, 7.451210021972656, 7.480948877334595, 7.510459899902344, 7.540679931640625,
    7.568299770355225, 7.599440097808838, 7.63191134929657, 7.662293100357055, 7.695990085601807,
    7.7386298179626465, 7.789680004119873, 7.843512153625489, 7.9127490520477295, 8.003546237945557,
    8.12322747707367, 8.235389709472656, 8.344369888305664, 8.438445568084717, 8.544702553749085,
    10.167900085449219)
# The Wind Pioneers mean wind speed legend (read off the owner's screenshot, 26 Nov 2026): each band's lower value and
# colour. The first band is everything under 3.25.
WP_SPEED_BANDS = (
    (3.0, "#3b2c4d"), (3.25, "#4b3460"), (3.5, "#614484"), (3.75, "#736dbd"), (4.0, "#9589dd"), (4.25, "#a3b1ea"),
    (4.5, "#a1d6df"), (4.75, "#83bce6"), (5.0, "#679fce"), (5.25, "#4586a9"), (5.5, "#23967f"), (5.75, "#3eb78c"),
    (6.0, "#81c784"), (6.25, "#9cb546"), (6.5, "#cdcc42"), (6.75, "#f8e474"), (7.0, "#f4b93e"), (7.25, "#ee9a35"),
    (7.5, "#ee7d31"), (7.75, "#e8552e"), (8.0, "#d03a2d"), (8.25, "#9d3d3d"), (8.5, "#d56665"), (8.75, "#fd9c7d"),
    (9.0, "#fdcac6"), (9.5, "#f8e7e8"), (10.0, "#fbf3df"))
# Scales drawn as solid bands: stops() gives each band's lower value and colour.
STEPPED = {"speed"}
SCALES = {"speed": SPEED_BREAKS, "shear": SHEAR_BREAKS, "value": VALUE_BREAKS}
# Ground slope (tools/build_terrain.py; percent over 250 m, as terrain screening measures it): its own scale. Under
# 5 % is left clear on the map (not coloured); 20 % is the screening's default limit.
SLOPE_STOPS = ((5, "#fff3b0"), (10, "#fdc96b"), (15, "#f68d45"), (20, "#d7301f"), (30, "#7f0000"))
NODATA = -9999.0


def _rgb(colour):
    return tuple(int(colour[i:i + 2], 16) for i in (1, 3, 5))


def _mix(a, b, t):
    return tuple(round(x + (y - x) * t) for x, y in zip(a, b))


def _hex(rgb):
    return "#%02x%02x%02x" % rgb


def stops(scale):
    """[(value, "#rrggbb")] of a scale ("speed", "shear" or "value"), as the old app."""
    if scale == "slope":
        return list(SLOPE_STOPS)
    if scale == "speed":
        return list(WP_SPEED_BANDS)
    values = SCALES[scale]
    positions = tuple(i / (len(ANCHORS) - 1) for i in range(len(ANCHORS))) if scale == "shear" else ANCHOR_POSITIONS
    out = []
    for index, value in enumerate(values):
        fraction = index / (len(values) - 1)
        left = next((i for i in range(len(positions) - 1) if fraction <= positions[i + 1]), len(positions) - 2)
        blend = (fraction - positions[left]) / (positions[left + 1] - positions[left])
        out.append((value, _hex(_mix(_rgb(ANCHORS[left]), _rgb(ANCHORS[left + 1]), blend))))
    return out


def colour_for_value(value, scale):
    """The display colour of one value, or None for no-data (pure Python; the tiles use `colourise`)."""
    try:
        value = float(value)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(value) or value == NODATA:
        return None
    s = stops(scale)
    if scale in STEPPED:
        return next(c for v, c in reversed(s) if value >= v) if value >= s[1][0] else s[0][1]
    if value <= s[0][0]:
        return s[0][1]
    if value >= s[-1][0]:
        return s[-1][1]
    for (lv, lc), (rv, rc) in zip(s, s[1:]):
        if value <= rv:
            return _hex(_mix(_rgb(lc), _rgb(rc), (value - lv) / (rv - lv)))
    return s[-1][1]


def legend_ticks(scale):
    """Values written beside the legend's colour bar: half units for speed, every stop for shear, 21 for value."""
    s = stops(scale)
    if scale in STEPPED:
        # Half units, but not 9.5: the top bands are half a unit wide, so 9.5 would crowd 9 and 10.
        return [v for v, _ in s if v >= 3.5 and (v * 2) % 1 == 0 and v != 9.5]
    if scale in ("shear", "slope"):
        return [v for v, _ in s]
    return [v for i, (v, _) in enumerate(s) if i % 2 == 0]


def colourise(values, scale, nodata=NODATA):
    """RGBA uint8 array (h, w, 4) for a float array (numpy). Linear between stops; ends clamp; no-data clear."""
    import numpy as np
    s = stops(scale)
    xs = np.array([v for v, _ in s], dtype=np.float64)
    rgb = np.array([_rgb(c) for _, c in s], dtype=np.float64)
    v = values.astype(np.float64)
    valid = np.isfinite(v) & (v != nodata)
    out = np.zeros(values.shape + (4,), dtype=np.uint8)
    if scale in STEPPED:
        band = np.searchsorted(xs[1:], np.where(valid, v, xs[0]), side="right")
        out[..., :3] = rgb[band].astype(np.uint8)
        out[..., 3] = np.where(valid, 255, 0).astype(np.uint8)
        return out
    vv = np.where(valid, v, xs[0])
    for ch in range(3):
        out[..., ch] = np.round(np.interp(vv, xs, rgb[:, ch])).astype(np.uint8)
    out[..., 3] = np.where(valid, 255, 0).astype(np.uint8)
    return out


# Reading part of a source (tools/build_wind_rasters.py): a clip box, block means and rounded values.

def clip_window(gt, width, height, bbox):
    """(col0, row0, cols, rows) of the source cells that touch bbox [west, south, east, north]; the whole raster
    without a box. Raises when the box misses the raster."""
    if not bbox:
        return 0, 0, width, height
    x0, dx, _, y0, _, dy = gt
    w, s, e, n = bbox
    c0 = max(0, math.floor((w - x0) / dx))
    c1 = min(width, math.ceil((e - x0) / dx))
    r0 = max(0, math.floor((n - y0) / dy))  # dy < 0: north is the top row
    r1 = min(height, math.ceil((s - y0) / dy))
    if c1 <= c0 or r1 <= r0:
        raise SystemExit(f"the clip box {bbox} does not touch the raster")
    return c0, r0, c1 - c0, r1 - r0


def block_mean(arr, step):
    """n x n block means of a float array with NaN for empty cells (empty cells ignored; an all-empty block stays NaN).
    The last row/column of blocks may be partial. numpy."""
    import numpy as np
    if step <= 1:
        return arr
    h, w = arr.shape
    H, W = math.ceil(h / step), math.ceil(w / step)
    pad = np.full((H * step, W * step), np.nan, dtype=np.float32)
    pad[:h, :w] = arr
    blocks = pad.reshape(H, step, W, step)
    valid = np.isfinite(blocks)
    total = np.where(valid, blocks, 0).sum(axis=(1, 3), dtype=np.float64)
    count = valid.sum(axis=(1, 3))
    out = np.full((H, W), np.nan, dtype=np.float32)
    np.divide(total, count, out=out, where=count > 0, casting="unsafe")
    return out


def keep_bits(arr, bits):
    """float32 values rounded to the nearest value with `bits` mantissa bits (of 23); NODATA cells untouched. numpy."""
    import numpy as np
    if not bits or bits >= 23:
        return arr
    drop = 23 - int(bits)
    u = arr.astype(np.float32).view(np.uint32)
    r = ((u + np.uint32(1 << (drop - 1))) & ~np.uint32((1 << drop) - 1)).view(np.float32)
    return np.where(arr == np.float32(NODATA), arr, r).astype(np.float32)



# Tiles use an indexed (palette) PNG: index 0 is transparent (no-data), 1..254 run along the scale's stops, so the
# colour of a cell is its interpolated scale colour to within 1/253 of the scale (display only; the values stay in
# the value grid). About four times smaller than full RGBA.
PALETTE_SIZE = 254


def palette(scale):
    """[(r, g, b)] for indexes 1..254 (index 0 is transparent); a banded scale: one per band."""
    s = stops(scale)
    if scale in STEPPED:
        return [_rgb(c) for _, c in s]
    n = len(s) - 1
    out = []
    for k in range(PALETTE_SIZE):
        pos = k / (PALETTE_SIZE - 1) * n
        i = min(int(pos), n - 1)
        out.append(_mix(_rgb(s[i][1]), _rgb(s[i + 1][1]), pos - i))
    return out


def indexes(values, scale, nodata=NODATA):
    """uint8 palette indexes (numpy) for a float array: 0 for no-data, else 1 + position along the stops."""
    import numpy as np
    s = stops(scale)
    xs = np.array([v for v, _ in s], dtype=np.float64)
    v = values.astype(np.float64)
    valid = np.isfinite(v) & (v != nodata)
    if scale in STEPPED:
        return np.where(valid, 1 + np.searchsorted(xs[1:], np.where(valid, v, xs[0]), side="right"), 0).astype(np.uint8)
    pos = np.interp(np.where(valid, v, xs[0]), xs, np.arange(len(xs), dtype=np.float64))
    idx = 1 + np.round(pos / (len(xs) - 1) * (PALETTE_SIZE - 1))
    return np.where(valid, idx, 0).astype(np.uint8)


def png_indexed(data, width, height, pal, level=9):
    """PNG bytes of 8-bit palette indexes (bytes of width*height); index 0 transparent; `pal` for 1..len(pal)."""
    if len(data) != width * height:
        raise ValueError("index data does not match the size")
    filtered = b"".join(b"\x00" + data[y * width:(y + 1) * width] for y in range(height))
    plte = bytes([0, 0, 0]) + b"".join(bytes(c) for c in pal)
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 3, 0, 0, 0)
    return (b"\x89PNG\r\n\x1a\n" + _chunk(b"IHDR", ihdr) + _chunk(b"PLTE", plte) + _chunk(b"tRNS", b"\x00")
            + _chunk(b"IDAT", zlib.compress(filtered, level)) + _chunk(b"IEND", b""))


# ---------------------------------------------------------------------------------------------------------------
# PNG (RGBA, 8 bit, no filter): enough for map tiles.
# ---------------------------------------------------------------------------------------------------------------
def _chunk(kind, data):
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)


def png_rgba(rows, width, height, level=6):
    """PNG bytes from raw RGBA rows (bytes of width*4 each, or one bytes object of height*width*4)."""
    raw = rows if isinstance(rows, (bytes, bytearray)) else b"".join(rows)
    stride = width * 4
    if len(raw) != stride * height:
        raise ValueError("RGBA data does not match the size")
    filtered = b"".join(b"\x00" + raw[y * stride:(y + 1) * stride] for y in range(height))
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + _chunk(b"IHDR", ihdr) + _chunk(b"IDAT", zlib.compress(filtered, level)) + _chunk(b"IEND", b"")


# ---------------------------------------------------------------------------------------------------------------
# Web Mercator tiles.
# ---------------------------------------------------------------------------------------------------------------
def lon_to_x(lon, z):
    return (lon + 180.0) / 360.0 * (1 << z)


def lat_to_y(lat, z):
    s = math.sin(math.radians(lat))
    return (0.5 - math.log((1 + s) / (1 - s)) / (4 * math.pi)) * (1 << z)


def y_to_lat(y, z):
    n = math.pi - 2 * math.pi * y / (1 << z)
    return math.degrees(math.atan(math.sinh(n)))


def x_to_lon(x, z):
    return x / (1 << z) * 360.0 - 180.0


def tile_range(bounds, z):
    """Tiles (x0, x1, y0, y1 inclusive) covering lon/lat bounds (w, s, e, n) at zoom z."""
    w, s, e, n = bounds
    x0, x1 = int(math.floor(lon_to_x(w, z))), int(math.floor(lon_to_x(e, z) - 1e-9))
    y0, y1 = int(math.floor(lat_to_y(n, z))), int(math.floor(lat_to_y(s, z) - 1e-9))
    last = (1 << z) - 1
    return max(0, x0), min(last, x1), max(0, y0), min(last, y1)


# ---------------------------------------------------------------------------------------------------------------
# PMTiles v3 (https://github.com/protomaps/PMTiles/blob/main/spec/v3/spec.md), raster tiles, clustered.
# ---------------------------------------------------------------------------------------------------------------
def _rotate(n, x, y, rx, ry):
    if ry == 0:
        if rx != 0:
            return n - 1 - y, n - 1 - x
        return y, x
    return x, y


def zxy_to_tileid(z, x, y):
    """Hilbert tile id, as pmtiles' zxyToTileId (JS) does it."""
    if x >= (1 << z) or y >= (1 << z):
        raise ValueError("tile x/y outside the zoom level")
    acc = ((1 << z) * (1 << z) - 1) // 3
    n = z - 1
    tx, ty = x, y
    a = 1 << n if z > 0 else 0
    while a > 0:
        rx, ry = tx & a, ty & a
        acc += ((3 * rx) ^ ry) * (1 << n)
        tx, ty = _rotate(a, tx, ty, rx, ry)
        n -= 1
        a >>= 1
    return acc


def _varint(v):
    out = bytearray()
    while True:
        b = v & 0x7F
        v >>= 7
        if v:
            out.append(b | 0x80)
        else:
            out.append(b)
            return bytes(out)


def serialise_directory(entries):
    """entries: [(tile_id, offset, length, run_length)] sorted by tile id -> uncompressed bytes."""
    out = bytearray(_varint(len(entries)))
    last = 0
    for e in entries:
        out += _varint(e[0] - last)
        last = e[0]
    for e in entries:
        out += _varint(e[3])
    for e in entries:
        out += _varint(e[2])
    for i, e in enumerate(entries):
        if i > 0 and e[1] == entries[i - 1][1] + entries[i - 1][2]:
            out += _varint(0)
        else:
            out += _varint(e[1] + 1)
    return bytes(out)


def _gzip(data):
    c = zlib.compressobj(9, zlib.DEFLATED, 31)
    return c.compress(data) + c.flush()


def _directories(entries):
    """(root bytes, leaves bytes) gzip-compressed; leaves only when the root would not fit in 16 kB."""
    root = _gzip(serialise_directory(entries))
    if len(root) <= 16384 - 127:
        return root, b""
    leaf_size = 4096
    while True:
        leaves = bytearray()
        root_entries = []
        for i in range(0, len(entries), leaf_size):
            chunk = entries[i:i + leaf_size]
            data = _gzip(serialise_directory(chunk))
            root_entries.append((chunk[0][0], len(leaves), len(data), 0))
            leaves += data
        root = _gzip(serialise_directory(root_entries))
        if len(root) <= 16384 - 127:
            return root, bytes(leaves)
        leaf_size *= 2


def write_pmtiles(path, tiles, bounds, minzoom, maxzoom, metadata):
    """Writes a PMTiles v3 file of PNG tiles. `tiles`: {(z, x, y): png bytes}. Identical tiles are stored once.
    Refuses to replace an existing file (the caller checks first; this is the last guard)."""
    import os
    if os.path.exists(path):
        raise FileExistsError(path)
    order = sorted(tiles, key=lambda k: zxy_to_tileid(*k))
    data = bytearray()
    seen = {}
    entries = []
    for key in order:
        blob = tiles[key]
        tid = zxy_to_tileid(*key)
        h = hash(blob)
        if h in seen and seen[h][2] == blob:
            off, ln, _ = seen[h]
        else:
            off, ln = len(data), len(blob)
            data += blob
            seen[h] = (off, ln, blob)
        if entries and entries[-1][1] == off and entries[-1][0] + entries[-1][3] == tid:
            last = entries[-1]
            entries[-1] = (last[0], last[1], last[2], last[3] + 1)
        else:
            entries.append((tid, off, ln, 1))
    root, leaves = _directories(entries)
    meta = _gzip(json.dumps(metadata, separators=(",", ":")).encode("utf-8"))
    root_off = 127
    meta_off = root_off + len(root)
    leaf_off = meta_off + len(meta)
    data_off = leaf_off + len(leaves)
    w, s, e, n = bounds
    header = b"PMTiles" + bytes([3]) + struct.pack(
        "<QQQQQQQQQQQ", root_off, len(root), meta_off, len(meta), leaf_off, len(leaves), data_off, len(data),
        len(tiles), len(entries), len(seen)) + bytes([1, 2, 1, 2, minzoom, maxzoom]) + struct.pack(
        "<iiii", round(w * 1e7), round(s * 1e7), round(e * 1e7), round(n * 1e7)) + bytes([minzoom]) + struct.pack(
        "<ii", round((w + e) / 2 * 1e7), round((s + n) / 2 * 1e7))
    assert len(header) == 127
    tmp = path + ".part"
    with open(tmp, "wb") as f:
        f.write(header)
        f.write(root)
        f.write(meta)
        f.write(leaves)
        f.write(data)
    os.replace(tmp, path)
    return {"tiles": len(tiles), "entries": len(entries), "contents": len(seen), "bytes": 127 + len(root) + len(meta) + len(leaves) + len(data)}


# ---------------------------------------------------------------------------------------------------------------
# Value grid.
# ---------------------------------------------------------------------------------------------------------------
MAGIC = b"WGRID001"


def shuffle(raw):
    """Byte shuffle of float32 data: all first bytes, then all second bytes, ... (compresses far better)."""
    return b"".join(raw[i::4] for i in range(4))


def unshuffle(data):
    n = len(data) // 4
    planes = [data[i * n:(i + 1) * n] for i in range(4)]
    out = bytearray(len(data))
    for i in range(4):
        out[i::4] = planes[i]
    return bytes(out)


def encode_block(raw_le_float32, nodata_block):
    """Compressed bytes of one block (raw little-endian float32), or b"" when the block is all no-data."""
    if nodata_block:
        return b""
    return zlib.compress(shuffle(raw_le_float32), 6)


def write_value_grid(path, header, blocks):
    """header: dict (width, height, geotransform, nodata, block, blocksX, blocksY, ...); blocks: list of compressed
    block bytes in row-major order (b"" = all no-data). Refuses to replace an existing file."""
    import os
    if os.path.exists(path):
        raise FileExistsError(path)
    if len(blocks) != header["blocksX"] * header["blocksY"]:
        raise ValueError("block count does not match the header")
    head = json.dumps({**header, "dtype": "float32", "compression": "deflate-shuffle"}, separators=(",", ":")).encode("utf-8")
    start = 8 + 4 + len(head) + 8 * len(blocks)
    index = bytearray()
    offset = start
    for b in blocks:
        index += struct.pack("<II", offset if b else 0, len(b))
        offset += len(b)
    tmp = path + ".part"
    with open(tmp, "wb") as f:
        f.write(MAGIC)
        f.write(struct.pack("<I", len(head)))
        f.write(head)
        f.write(index)
        for b in blocks:
            f.write(b)
    os.replace(tmp, path)
    return offset


def write_value_grid_stream(path, header, blocks):
    """As write_value_grid, but `blocks` is an iterable of compressed blocks written as they come (for grids too big
    to hold in memory: the index is written last, over a placeholder). Refuses to replace an existing file; offsets
    are 32-bit, so the file must stay under 4 GB."""
    import os
    if os.path.exists(path):
        raise FileExistsError(path)
    n = header["blocksX"] * header["blocksY"]
    head = json.dumps({**header, "dtype": "float32", "compression": "deflate-shuffle"}, separators=(",", ":")).encode("utf-8")
    start = 8 + 4 + len(head) + 8 * n
    index = bytearray()
    offset = start
    tmp = path + ".part"
    try:
        with open(tmp, "wb") as f:
            f.write(MAGIC)
            f.write(struct.pack("<I", len(head)))
            f.write(head)
            f.write(b"\0" * (8 * n))
            count = 0
            for b in blocks:
                if offset + len(b) >= 2 ** 32:
                    raise ValueError("the value grid would pass 4 GB (32-bit offsets); use coarser cells")
                index += struct.pack("<II", offset if b else 0, len(b))
                offset += len(b)
                f.write(b)
                count += 1
            if count != n:
                raise ValueError("block count does not match the header")
            f.seek(12 + len(head))
            f.write(index)
        os.replace(tmp, path)
    except BaseException:
        if os.path.exists(tmp):
            os.remove(tmp)
        raise
    return offset


def read_value(path, lon, lat):
    """The source value at a point from a value grid file (pure Python; the server does the same in Node)."""
    with open(path, "rb") as f:
        if f.read(8) != MAGIC:
            raise ValueError("not a value grid")
        (hl,) = struct.unpack("<I", f.read(4))
        h = json.loads(f.read(hl).decode("utf-8"))
        x0, dx, _, y0, _, dy = h["geotransform"]
        col = math.floor((lon - x0) / dx)
        row = math.floor((lat - y0) / dy)
        if not (0 <= col < h["width"] and 0 <= row < h["height"]):
            return None
        b = h["block"]
        bi = (row // b) * h["blocksX"] + (col // b)
        f.seek(12 + hl + 8 * bi)
        off, ln = struct.unpack("<II", f.read(8))
        if ln == 0:
            return None
        f.seek(off)
        raw = unshuffle(zlib.decompress(f.read(ln)))
        (v,) = struct.unpack_from("<f", raw, 4 * ((row % b) * b + (col % b)))
        return None if v == h["nodata"] or not math.isfinite(v) else v
