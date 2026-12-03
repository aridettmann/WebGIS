"""Check a .pmtiles vector file: do its features carry ids (needed for hover by feature-state), and how many features
does it hold in a lon/lat box at a zoom (to compare coverage with the source, e.g. inner-city property tiles).

    python tools/check_tiles.py <file.pmtiles> --zoom 13 --bbox 144.94,-37.83,145.0,-37.79

Reads the file only. Standard library (MVT protobuf decoded here; gzip tiles).
"""
import argparse
import gzip
import json
import math
import struct
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_tiles import _decompress, _directory  # noqa: E402


def _varint(b, p):
    r = s = 0
    while True:
        x = b[p]
        p += 1
        r |= (x & 0x7F) << s
        if not x & 0x80:
            return r, p
        s += 7


def _fields(b):
    """(field number, wire type, value) of a protobuf message; length-delimited values as bytes."""
    p = 0
    while p < len(b):
        key, p = _varint(b, p)
        fn, wt = key >> 3, key & 7
        if wt == 0:
            v, p = _varint(b, p)
        elif wt == 2:
            n, p = _varint(b, p)
            v = b[p:p + n]
            p += n
        elif wt == 1:
            v = b[p:p + 8]
            p += 8
        elif wt == 5:
            v = b[p:p + 4]
            p += 4
        else:
            raise ValueError("bad wire type")
        yield fn, wt, v


def tile_id(z, x, y):
    """PMTiles tile id (Hilbert curve order)."""
    acc = sum(4 ** i for i in range(z))
    n = 2 ** z
    rx = ry = 0
    d = 0
    s = n // 2
    tx, ty = x, y
    while s > 0:
        rx = 1 if tx & s else 0
        ry = 1 if ty & s else 0
        d += s * s * ((3 * rx) ^ ry)
        if ry == 0:
            if rx == 1:
                tx = s - 1 - tx
                ty = s - 1 - ty
            tx, ty = ty, tx
        s //= 2
    return acc + d


class PMTiles:
    def __init__(self, path):
        self.f = open(path, "rb")
        head = self.f.read(127)
        if head[:7] != b"PMTiles":
            raise ValueError("not a PMTiles file")
        (self.root_off, self.root_len, _mo, _ml, self.leaf_off, _ll, self.data_off, _dl, _a, _e, _c) = struct.unpack("<11Q", head[8:96])
        self.internal = head[97]
        self.tile_comp = head[98]

    def get(self, tid):
        off, ln = self.root_off, self.root_len
        for _ in range(4):
            self.f.seek(off)
            entries = _directory(_decompress(self.f.read(ln), self.internal))
            hit = None
            for eid, run, elen, eoff in entries:
                if eid <= tid:
                    hit = (eid, run, elen, eoff)
                else:
                    break
            if not hit:
                return None
            eid, run, elen, eoff = hit
            if run == 0:
                off, ln = self.leaf_off + eoff, elen
                continue
            if tid < eid + run:
                self.f.seek(self.data_off + eoff)
                data = self.f.read(elen)
                return gzip.decompress(data) if self.tile_comp == 2 else data
            return None
        return None


def tile_xy(lon, lat, z):
    n = 2 ** z
    x = int((lon + 180) / 360 * n)
    y = int((1 - math.log(math.tan(math.radians(lat)) + 1 / math.cos(math.radians(lat))) / math.pi) / 2 * n)
    return x, y


def _value(v):
    for fn, _wt, x in _fields(v):
        if fn == 1:
            return x.decode("utf-8", "replace")
        if fn in (4, 5, 6):
            return x
        if fn == 3:
            return struct.unpack("<d", x)[0]
        if fn == 2:
            return struct.unpack("<f", x)[0]
    return None


def _packed(b):
    out, p = [], 0
    while p < len(b):
        v, p = _varint(b, p)
        out.append(v)
    return out


def check(path, zoom, bbox, distinct=None, collect=False):
    pm = PMTiles(path)
    values = set()
    x0, y1 = tile_xy(bbox[0], bbox[1], zoom)
    x1, y0 = tile_xy(bbox[2], bbox[3], zoom)
    tiles = feats = with_id = 0
    ids = set()
    biggest = 0
    for x in range(x0, x1 + 1):
        for y in range(y0, y1 + 1):
            data = pm.get(tile_id(zoom, x, y))
            if not data:
                continue
            tiles += 1
            biggest = max(biggest, len(data))
            for fn, _wt, layer in _fields(data):
                if fn != 3:
                    continue
                parts = list(_fields(layer))
                keys = [v.decode() for f, _w, v in parts if f == 3]
                vals = [_value(v) for f, _w, v in parts if f == 4]
                for lfn, _lwt, feat in parts:
                    if lfn != 2:
                        continue
                    feats += 1
                    for ffn, _fwt, v in _fields(feat):
                        if ffn == 1:
                            with_id += 1
                            ids.add(v)
                        elif ffn == 2 and distinct:
                            tags = _packed(v)
                            for k, vi in zip(tags[::2], tags[1::2]):
                                if keys[k] == distinct:
                                    values.add(vals[vi])
    out = {"tiles": tiles, "features": feats, "features_with_id": with_id, "distinct_ids": len(ids), "largest_tile_bytes": biggest}
    if distinct:
        out["distinct_" + distinct] = len(values)
        if collect:
            out["values"] = {str(v) for v in values}
    return out


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("file")
    ap.add_argument("--zoom", type=int, default=13)
    ap.add_argument("--bbox", default="144.94,-37.83,145.0,-37.79", help="lon,lat,lon,lat")
    ap.add_argument("--distinct", help="count distinct values of this attribute (e.g. prop_pfi)")
    a = ap.parse_args()
    print(json.dumps(check(a.file, a.zoom, [float(v) for v in a.bbox.split(",")], a.distinct), indent=1))
