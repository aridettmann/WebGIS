"""Wind map raster helpers (tools/wind_rasters.py): scales, PNG, PMTiles ids and directories, value grid."""
import math
import os
import struct
import sys
import tempfile
import unittest
import zlib
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import wind_rasters as wr  # noqa: E402

try:
    import numpy as np
except ImportError:  # plain python without numpy: the numpy parts are tested under QGIS's python
    np = None


def read_varint(buf, pos):
    shift = value = 0
    while True:
        b = buf[pos]
        pos += 1
        value |= (b & 0x7F) << shift
        if b < 0x80:
            return value, pos
        shift += 7


def parse_directory(data):
    n, pos = read_varint(data, 0)
    ids, last = [], 0
    for _ in range(n):
        d, pos = read_varint(data, pos)
        last += d
        ids.append(last)
    runs, lens, offs = [], [], []
    for _ in range(n):
        v, pos = read_varint(data, pos)
        runs.append(v)
    for _ in range(n):
        v, pos = read_varint(data, pos)
        lens.append(v)
    for i in range(n):
        v, pos = read_varint(data, pos)
        offs.append(offs[i - 1] + lens[i - 1] if v == 0 and i > 0 else v - 1)
    return list(zip(ids, offs, lens, runs))


class Scales(unittest.TestCase):
    def test_speed_scale_is_the_wind_pioneers_bands(self):
        s = wr.stops("speed")
        self.assertEqual(len(s), 27)
        self.assertEqual(s[0], (3.0, "#3b2c4d"))
        self.assertEqual(s[-1], (10.0, "#fbf3df"))
        self.assertEqual([v for v, _ in s][:3], [3.0, 3.25, 3.5])
        self.assertEqual([v for v, _ in s][-3:], [9.0, 9.5, 10.0])
        self.assertEqual(wr.legend_ticks("speed")[:3], [3.5, 4.0, 4.5])
        self.assertEqual(wr.legend_ticks("speed")[-1], 10.0)
        self.assertEqual(wr.legend_ticks("speed")[-2:], [9.0, 10.0])
        self.assertEqual(len(wr.legend_ticks("speed")), 13)

    def test_other_scales(self):
        self.assertEqual(len(wr.stops("shear")), 15)
        self.assertEqual(wr.stops("shear")[0][0], -0.2)
        self.assertEqual(wr.stops("shear")[-1][0], 0.5)
        self.assertEqual(len(wr.stops("value")), 41)
        self.assertEqual(len(wr.legend_ticks("value")), 21)

    def test_colour_for_value(self):
        self.assertIsNone(wr.colour_for_value(-9999, "speed"))
        self.assertIsNone(wr.colour_for_value("x", "speed"))
        self.assertEqual(wr.colour_for_value(1, "speed"), "#3b2c4d")
        self.assertEqual(wr.colour_for_value(3.2, "speed"), "#3b2c4d")
        self.assertEqual(wr.colour_for_value(99, "speed"), "#fbf3df")
        self.assertEqual(wr.colour_for_value(3.25, "speed"), "#4b3460")
        # Solid bands: anywhere in 5.0-5.25 is the 5.0 colour.
        self.assertEqual(wr.colour_for_value(5.2, "speed"), "#679fce")
        self.assertEqual(wr.colour_for_value(5.0, "speed"), "#679fce")

    def test_palette(self):
        p = wr.palette("speed")
        self.assertEqual(len(p), 27)
        self.assertEqual(wr._hex(p[0]), "#3b2c4d")
        self.assertEqual(wr._hex(p[-1]), "#fbf3df")
        self.assertEqual(len(wr.palette("shear")), 254)

    @unittest.skipIf(np is None, "numpy not available")
    def test_indexes(self):
        v = np.array([[-9999, 3.0, 3.25, 5.1, 10.0, 50.0]], dtype=np.float32)
        self.assertEqual(wr.indexes(v, "speed").tolist(), [[0, 1, 2, 9, 27, 27]])
        rgba = wr.colourise(v, "speed")
        self.assertEqual(wr._hex(tuple(int(x) for x in rgba[0, 3, :3])), "#679fce")
        self.assertEqual(int(rgba[0, 0, 3]), 0)


class Png(unittest.TestCase):
    def test_indexed_png_round_trip(self):
        data = bytes([0, 1, 2, 3])
        png = wr.png_indexed(data, 2, 2, [(1, 2, 3), (4, 5, 6), (7, 8, 9)])
        self.assertTrue(png.startswith(b"\x89PNG"))
        idat = png[png.index(b"IDAT") + 4:]
        raw = zlib.decompressobj().decompress(idat)
        self.assertEqual(raw[:6], b"\x00\x00\x01\x00\x02\x03")
        self.assertIn(b"tRNS\x00", png)


class PMTiles(unittest.TestCase):
    def test_tile_ids_follow_the_spec(self):
        # From the PMTiles v3 spec / JS reader: z0 is 0; z1 tiles are 1-4 along the Hilbert curve.
        self.assertEqual(wr.zxy_to_tileid(0, 0, 0), 0)
        self.assertEqual([wr.zxy_to_tileid(1, x, y) for x, y in [(0, 0), (0, 1), (1, 1), (1, 0)]], [1, 2, 3, 4])
        self.assertEqual(wr.zxy_to_tileid(2, 0, 0), 5)
        ids = {wr.zxy_to_tileid(3, x, y) for x in range(8) for y in range(8)}
        self.assertEqual(ids, set(range(21, 85)))

    def test_directory_round_trip(self):
        entries = [(5, 0, 10, 1), (6, 10, 20, 2), (9, 0, 10, 1)]
        self.assertEqual(parse_directory(wr.serialise_directory(entries)), entries)

    def test_write_file(self):
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "t.pmtiles")
            png = wr.png_indexed(bytes([1]), 1, 1, [(9, 9, 9)])
            st = wr.write_pmtiles(path, {(1, 0, 0): png, (1, 1, 0): png, (1, 0, 1): b"other"}, (140, -39, 150, -34), 1, 1, {"name": "t"})
            self.assertEqual(st["contents"], 2)
            with open(path, "rb") as f:
                raw = f.read()
            self.assertEqual(raw[:8], b"PMTiles\x03")
            root_off, root_len = struct.unpack_from("<QQ", raw, 8)
            entries = parse_directory(zlib.decompress(raw[root_off:root_off + root_len], 31))
            self.assertEqual(sum(e[3] for e in entries), 3)
            with self.assertRaises(FileExistsError):
                wr.write_pmtiles(path, {}, (0, 0, 1, 1), 1, 1, {})


class ValueGrid(unittest.TestCase):
    def test_round_trip_returns_the_exact_float32(self):
        w = h = 3
        block = 2
        cells = [[1.1, 2.2, -9999.0], [4.4, 5.5, 6.6], [7.7, -9999.0, 9.9]]
        blocks = []
        for by in range(2):
            for bx in range(2):
                vals = []
                for r in range(block):
                    for c in range(block):
                        y, x = by * block + r, bx * block + c
                        vals.append(cells[y][x] if y < h and x < w else -9999.0)
                raw = struct.pack("<%df" % len(vals), *vals)
                blocks.append(wr.encode_block(raw, all(v == -9999.0 for v in vals)))
        header = {"width": w, "height": h, "geotransform": [140.0, 0.1, 0, -34.0, 0, -0.1], "nodata": -9999.0,
                  "block": block, "blocksX": 2, "blocksY": 2}
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "g.values")
            wr.write_value_grid(path, header, blocks)
            f32 = lambda v: struct.unpack("<f", struct.pack("<f", v))[0]  # noqa: E731
            self.assertEqual(wr.read_value(path, 140.05, -34.05), f32(1.1))
            self.assertEqual(wr.read_value(path, 140.15, -34.15), f32(5.5))
            self.assertEqual(wr.read_value(path, 140.25, -34.25), f32(9.9))
            self.assertIsNone(wr.read_value(path, 140.25, -34.05))  # no-data cell
            self.assertIsNone(wr.read_value(path, 139.0, -34.05))  # outside
            with self.assertRaises(FileExistsError):
                wr.write_value_grid(path, header, blocks)

    def test_streamed_grid_matches_the_whole_one(self):
        # tools/build_terrain.py writes the elevation grid block by block (the index last).
        block = 2
        blocks = []
        for k in range(4):
            vals = [100.0 + 4 * k + i for i in range(4)] if k != 3 else [-9999.0] * 4
            blocks.append(wr.encode_block(struct.pack("<4f", *vals), k == 3))
        header = {"width": 4, "height": 4, "geotransform": [143.0, 0.1, 0, -37.0, 0, -0.1], "nodata": -9999.0,
                  "block": block, "blocksX": 2, "blocksY": 2}
        with tempfile.TemporaryDirectory() as d:
            a, b = os.path.join(d, "a.values"), os.path.join(d, "b.values")
            wr.write_value_grid(a, header, blocks)
            wr.write_value_grid_stream(b, header, iter(blocks))
            self.assertEqual(Path(a).read_bytes(), Path(b).read_bytes())
            self.assertEqual(wr.read_value(b, 143.15, -37.05), 101.0)  # block 0, row 0, column 1
            self.assertEqual(wr.read_value(b, 143.25, -37.15), 106.0)  # block 1, row 1, column 0
            self.assertIsNone(wr.read_value(b, 143.35, -37.35))
            with self.assertRaises(FileExistsError):
                wr.write_value_grid_stream(b, header, iter(blocks))
            with self.assertRaises(ValueError):
                wr.write_value_grid_stream(os.path.join(d, "c.values"), header, iter(blocks[:3]))
            self.assertFalse(os.path.exists(os.path.join(d, "c.values.part")))

    def test_slope_scale(self):
        self.assertEqual([v for v, _ in wr.stops("slope")], [5, 10, 15, 20, 30])
        self.assertEqual(wr.legend_ticks("slope"), [5, 10, 15, 20, 30])
        self.assertEqual(len(wr.palette("slope")), wr.PALETTE_SIZE)

    def test_shuffle_round_trip(self):
        raw = bytes(range(16))
        self.assertEqual(wr.unshuffle(wr.shuffle(raw)), raw)


if __name__ == "__main__":
    unittest.main()


class PartOfASource(unittest.TestCase):
    """Clip box, block means and rounded values (the Global Wind Atlas maps, 7 Dec 2026)."""

    GT = (109.21125, 0.0025, 0.0, -8.86125, 0.0, -0.0025)  # the atlas's Australia file

    def test_clip_window_covers_the_box_and_stays_inside_the_raster(self):
        c0, r0, cols, rows = wr.clip_window(self.GT, 21601, 18374, [140.9, -37.6, 153.7, -28.0])
        self.assertEqual((c0, r0), (math.floor((140.9 - 109.21125) / 0.0025), math.floor((-28.0 + 8.86125) / -0.0025)))
        self.assertLessEqual(self.GT[0] + c0 * 0.0025, 140.9)
        self.assertGreaterEqual(self.GT[0] + (c0 + cols) * 0.0025, 153.7)
        self.assertLessEqual(self.GT[3] - (r0 + rows) * 0.0025, -37.6)
        self.assertEqual(wr.clip_window(self.GT, 21601, 18374, None), (0, 0, 21601, 18374))
        self.assertEqual(wr.clip_window(self.GT, 21601, 18374, [100, -60, 200, 0]), (0, 0, 21601, 18374))  # clamped
        with self.assertRaises(SystemExit):
            wr.clip_window(self.GT, 21601, 18374, [0, 10, 5, 20])

    @unittest.skipIf(np is None, "numpy not available")
    def test_block_mean_ignores_empty_cells_and_keeps_partial_edges(self):
        a = np.array([[1, 3, 5], [np.nan, 5, 7], [9, np.nan, np.nan]], dtype=np.float32)
        m = wr.block_mean(a, 2)
        self.assertEqual(m.shape, (2, 2))
        self.assertAlmostEqual(float(m[0, 0]), 3.0)  # (1 + 3 + 5) / 3
        self.assertAlmostEqual(float(m[0, 1]), 6.0)
        self.assertAlmostEqual(float(m[1, 0]), 9.0)
        self.assertTrue(np.isnan(m[1, 1]))
        self.assertIs(wr.block_mean(a, 1), a)

    @unittest.skipIf(np is None, "numpy not available")
    def test_keep_bits_rounds_within_the_stated_error_and_leaves_no_data(self):
        a = np.array([3.1833324, 8.89304733, 10.988275, 15.999, wr.NODATA], dtype=np.float32)
        r = wr.keep_bits(a, 10)
        self.assertEqual(float(r[-1]), wr.NODATA)
        self.assertTrue(np.all(np.abs(r[:-1] - a[:-1]) <= 0.0039063))  # below 16 m/s: within 0.004
        self.assertTrue(np.all((r[:-1].view(np.uint32) & np.uint32((1 << 13) - 1)) == 0))
        self.assertIs(wr.keep_bits(a, None), a)
