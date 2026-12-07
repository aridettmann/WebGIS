"""Build one PMTiles vector-tile file per map layer, using GDAL's ogr2ogr.

This is the offline data-prep step of the Web GIS (see docs/architecture.md).
It never changes the source GIS data: it only reads it.

How a layer is built (all driven by tools/tiles.config.json):

  1. "prep"  - ogr2ogr copies the source layer into a work GeoPackage in
               EPSG:3857 (web mercator), keeping only the attributes the app
               needs (an SQL SELECT per layer). Optional extra "bands" make
               lighter copies for the state-wide zooms: e.g. only properties
               of 100 ha or more, simplified to 100 m, for zooms 6-8.
  2. "tiles" - ogr2ogr writes all bands into ONE .pmtiles file, into ONE
               tile layer (the "sourceLayer" the app uses), each band only on
               its own zoom range. GDAL drops / simplifies features if a tile
               is still bigger than max_tile_bytes.
  3. "check" - the PMTiles header and tile directory are read back to record
               zoom range, tile count and the largest tile (build-log.json).

Usage (from the repo root):
    python tools/build_tiles.py                  # build every layer that is out of date
    python tools/build_tiles.py properties rez   # build only these layer ids
    python tools/build_tiles.py --force parcels  # rebuild even if up to date
    python tools/build_tiles.py --bbox 142.0,-38.3,142.4,-38.0 --suffix -test parcels
                                                 # quick test on a small window
    python tools/build_tiles.py --list           # show layers and their status
    python tools/build_tiles.py --catalog        # only rewrite catalog/layers.json
    python tools/build_tiles.py --state qld      # another state's layers (the config's "states" block): its
                                                 # tiles in <out_dir>/qld, its catalogue in catalog/qld/layers.json

Another state's layers are built from the same entries as Victoria's ("from": the Victorian layer id), clipped to
that state's box (catalog/states.json "clip") instead of Victoria's. Victorian entries, tiles and catalogue are never
touched by a --state run.

A state's block may also hold its own entries (an "id" and no "from", for a source only that state has) and
"extra_groups" (groups added to the Victorian tree for that state only). In a --state run a layer whose source file is
not on this computer is skipped with a message instead of failing the run.

Machine-specific settings (GDAL folder, out_dir, work_dir, roots) can be laid over the config's "settings" from an
untracked file: tools/tiles.config.local.json, or the file named by WEBGIS_TILES_LOCAL. "engine": "pyogrio" there
builds with pyogrio's own GDAL (tools/tiles_pyogrio.py) instead of the ogr2ogr command-line tools.

A layer is skipped when its .pmtiles exists, is newer than every source file,
and was built from the same config entry (a hash is stored next to it).
"""
import argparse
import datetime as dt
import gzip
import hashlib
import json
import os
import shutil
import sqlite3
import struct
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parent
DEFAULT_CONFIG = HERE / "tiles.config.json"


# ---------------------------------------------------------------------------
# Config and paths
# ---------------------------------------------------------------------------

SETTINGS_LOCAL = HERE / "tiles.settings.local.json"  # paths only (NSW build); tiles.config.local.json below also works


def load_config(path, local_settings=SETTINGS_LOCAL):
    """The tiles config; this computer's own paths (GDAL, tiles, work and data folders) from
    tools/tiles.settings.local.json when that file exists (not in git; e.g. the home PC), laid over "settings"."""
    with open(path, encoding="utf-8") as f:
        cfg = json.load(f)
    local = Path(local_settings) if local_settings else None
    if local and local.exists():
        cfg["settings"] = _merged(cfg["settings"], json.loads(local.read_text(encoding="utf-8")))
    return cfg


LOCAL_SETTINGS = REPO / "tools" / "tiles.config.local.json"


def with_local_settings(cfg, path=None):
    """The config with this computer's settings laid over "settings" (nested dicts merged, e.g. one root at a time).
    The file is untracked; without it the config is returned unchanged."""
    p = Path(path or os.environ.get("WEBGIS_TILES_LOCAL") or LOCAL_SETTINGS)
    if not p.exists():
        return cfg
    local = json.loads(p.read_text(encoding="utf-8"))
    return {**cfg, "settings": _merged(cfg["settings"], local.get("settings", local))}


def _merged(base, over):
    """`base` with `over` laid on top (nested dicts merged, everything else replaced)."""
    out = dict(base)
    for k, v in over.items():
        out[k] = _merged(base[k], v) if isinstance(v, dict) and isinstance(base.get(k), dict) else v
    return out


def state_config(cfg, state, states_file=None):
    """The config for another state's build (the config's "states" block), so the rest of the script runs unchanged:
    tiles into <out_dir>/<tiles>, each layer copied from its Victorian entry ("from") with the state's clip box and
    any catalogue changes, the Victorian group tree (minus "drop_groups"), and only the planned rows it names.
    Victoria's own entries are never changed."""
    block = (cfg.get("states") or {}).get(state)
    if not block:
        raise SystemExit(f'no "{state}" in the "states" block of the config')
    meta = {}
    sf = Path(states_file) if states_file else REPO / "catalog" / "states.json"
    if sf.exists():
        meta = next((x for x in json.loads(sf.read_text(encoding="utf-8")).get("states", []) if x.get("id") == state), {})
    clip = block.get("clip_bbox") or meta.get("clip")
    if not clip:
        raise SystemExit(f"no clip box for {state} (catalog/states.json \"clip\" or the config's clip_bbox)")
    sub = block.get("tiles") or meta.get("tiles") or state
    by_id = {l["id"]: l for l in cfg["layers"]}
    layers = []
    for entry in block.get("layers", []):
        if "from" not in entry:
            # A source only this state has: the entry is the whole layer.
            if not entry.get("id") or not entry.get("source"):
                raise SystemExit(f'{state}: an entry without "from" needs its own "id" and "source"')
            layer = json.loads(json.dumps(entry))
            layer["clip_bbox"] = entry.get("clip_bbox", clip)
            layer.pop("enabled", None)
            layers.append(layer)
            continue
        base = by_id.get(entry["from"])
        if base is None:
            raise SystemExit(f'{state}: "{entry["from"]}" is not a layer in the config')
        extra = {k: v for k, v in entry.items() if k != "from"}
        layer = _merged(base, extra)
        layer["clip_bbox"] = clip
        layer.pop("enabled", None)
        layers.append(layer)
    border = block.get("clip_polygon")  # cut every layer at the real state border (tools/state_clip.py)
    for layer in layers:
        if border and layer.get("clip_polygon") is not False:
            # The state's own roots are defaults here too (as for its settings below), so a computer without them can
            # still read the block (e.g. for its raster maps, which are not cut at the border).
            roots = {**block.get("roots", {}), **cfg["settings"].get("roots", {})}
            layer["clip_polygon"] = {**border, "file": str(source_path({"settings": {"roots": roots}}, border))}
        else:
            layer.pop("clip_polygon", None)
        if block.get("file_suffix"):  # a rebuild under new names: the old tiles stay until the catalogue moves on
            layer["file_before"] = file_stem(layer)  # the catalogue keeps this one until the new file is built
            layer["file"] = file_stem(layer) + block["file_suffix"]
    drop = set(block.get("drop_groups", []))
    named = {p for p in block.get("planned", []) if isinstance(p, str)}
    planned = [p for p in cfg.get("planned", []) if p["id"] in named]
    planned += [p for p in block.get("planned", []) if isinstance(p, dict)]  # state-only rows (not built yet)
    settings = {**cfg["settings"], "out_dir": str(Path(cfg["settings"]["out_dir"]) / sub),
                "work_dir": str(Path(cfg["settings"]["work_dir"]) / sub),
                # The state's own roots (e.g. where its downloads are) are defaults; this computer's settings win.
                "roots": {**block.get("roots", {}), **cfg["settings"].get("roots", {})}}
    catalog = block.get("catalog") or ("catalog/" + (meta.get("catalog") or f"{state}/layers.json"))
    ids = [l["id"] for l in layers]
    if len(ids) != len(set(ids)):
        raise SystemExit(f"{state}: a layer id is used twice: " + ", ".join(sorted({i for i in ids if ids.count(i) > 1})))
    groups = [g for g in cfg["groups"] if g["id"] not in drop] + list(block.get("extra_groups", []))
    return {"settings": settings, "groups": groups, "layers": layers,
            "rasters": state_rasters(cfg, block, state, clip), "planned": planned, "catalog_path": str(REPO / catalog),
            "state": state}


def state_rasters(cfg, block, state, clip):
    """A state's raster maps (tools/build_wind_rasters.py --state): each entry of the block's "rasters" copies a
    Victorian raster entry ("from") with the state's clip box, plus any changes it names (e.g. a coarser "values_step"
    or another catalogue name). Raster maps are cut to the box only, not at the border."""
    by_id = {r["id"]: r for r in cfg.get("rasters", [])}
    out = []
    for entry in block.get("rasters", []):
        base = by_id.get(entry.get("from"))
        if base is None:
            raise SystemExit(f'{state}: raster "{entry.get("from")}" is not in the "rasters" of the config')
        r = _merged(base, {k: v for k, v in entry.items() if k != "from"})
        r["clip_bbox"] = entry.get("clip_bbox", clip)
        r.pop("enabled", None)
        out.append(r)
    return out


def resolve_clip_polygons(cfg):
    """Victoria's own runs: a layer's "clip_polygon" may name an entry of the config's top-level "clip_polygons"
    (e.g. "victoria") to cut it at a real border, as the other states' blocks do (tools/state_clip.py). The layer
    needs a "clip_bbox": the mask is that box minus the other states when "sea" is true. Returns the config."""
    named = cfg.get("clip_polygons") or {}
    for layer in cfg["layers"]:
        spec = layer.get("clip_polygon")
        if not spec:
            layer.pop("clip_polygon", None)
            continue
        if isinstance(spec, str):
            if spec not in named:
                raise SystemExit(f'{layer["id"]}: clip_polygon "{spec}" is not in the config\'s "clip_polygons"')
            spec = named[spec]
        if not layer.get("clip_bbox"):
            raise SystemExit(f'{layer["id"]}: a clip_polygon needs a clip_bbox')
        layer["clip_polygon"] = {**spec, "file": spec.get("file") or str(source_path(cfg, spec))}
    return cfg


def source_path(cfg, source):
    """Turn {"root": "local", "path": "layer-0465.gpkg"} into a full Path."""
    roots = cfg["settings"]["roots"]
    return Path(roots[source["root"]]) / source["path"]


def gdal_env(cfg):
    """Environment for the GDAL command-line tools shipped with QGIS."""
    s = cfg["settings"]
    env = dict(os.environ)
    env["PATH"] = s["gdal_bin"] + os.pathsep + env.get("PATH", "")
    if s.get("gdal_data"):
        env["GDAL_DATA"] = s["gdal_data"]
    if s.get("proj_data"):
        env["PROJ_DATA"] = s["proj_data"]
        env["PROJ_LIB"] = s["proj_data"]
    # Let GDAL use all cores where it can, and a generous (but bounded) cache.
    env.setdefault("GDAL_NUM_THREADS", "ALL_CPUS")
    env.setdefault("GDAL_CACHEMAX", "1024")
    env.setdefault("OGR_SQLITE_CACHE", "512")
    env.setdefault("OGR_GPKG_NUM_THREADS", "ALL_CPUS")
    # The PMTiles writer keeps a temporary SQLite database; keep it off the system drive's temp.
    Path(s["work_dir"]).mkdir(parents=True, exist_ok=True)
    env["CPL_TMPDIR"] = s["work_dir"]
    return env


def tool(cfg, name):
    return str(Path(cfg["settings"]["gdal_bin"]) / (name + (".exe" if os.name == "nt" else "")))


def run(cmd, env, log_lines):
    """Run one command, echo it, and fail loudly if it fails."""
    printable = " ".join(f'"{c}"' if (" " in c or not c) else c for c in cmd)
    print("  $ " + printable[:600] + (" ..." if len(printable) > 600 else ""), flush=True)
    log_lines.append(printable)
    t = time.time()
    proc = subprocess.run(cmd, env=env, capture_output=True, text=True, errors="replace")
    # GDAL prints harmless warnings on stderr; keep only the tail for the log.
    noise = [l for l in (proc.stderr or "").splitlines() if l.strip()]
    if proc.returncode != 0:
        print("\n".join(noise[-30:]), file=sys.stderr)
        raise RuntimeError(f"command failed ({proc.returncode}): {cmd[0]}")
    warnings = [l for l in noise if "Warning" in l or "ERROR" in l]
    if warnings:
        print("    (" + str(len(warnings)) + " GDAL warnings, first: " + warnings[0][:200] + ")")
    return time.time() - t


# ---------------------------------------------------------------------------
# Up-to-date check
# ---------------------------------------------------------------------------

def layer_hash(layer, bbox):
    """Hash of the config entry (minus catalogue-only fields) so edits trigger a rebuild."""
    relevant = {k: v for k, v in layer.items() if k not in ("catalog", "reader", "file_before")}  # "reader": server-side reading only
    relevant["_bbox"] = bbox
    return hashlib.sha256(json.dumps(relevant, sort_keys=True).encode()).hexdigest()[:16]


def sources_of(cfg, layer):
    return [source_path(cfg, s) for s in [layer["source"]] + layer.get("extra_sources", [])]


def file_stem(layer):
    """Tile file name without ".pmtiles": the layer id, or the entry's "file" (a rebuild to a new file name, so the
    old file stays as a backup and the catalogue can be switched once the new one is checked)."""
    return layer.get("file") or layer["id"]


def is_up_to_date(cfg, layer, out_file, bbox):
    stamp = out_file.with_suffix(".build.json")
    if not out_file.exists() or not stamp.exists():
        return False
    try:
        info = json.loads(stamp.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return False
    if info.get("hash") != layer_hash(layer, bbox):
        return False
    out_time = out_file.stat().st_mtime
    return all(p.exists() and p.stat().st_mtime < out_time for p in sources_of(cfg, layer))


# ---------------------------------------------------------------------------
# Build steps
# ---------------------------------------------------------------------------

def bbox_in_source_crs(cfg, path, table, bbox, env):
    """Convert a lon/lat box to the source layer's CRS (box around 8 edge points)."""
    cmd = [tool(cfg, "ogrinfo"), "-ro", "-so", "-json", str(path)] + ([table] if table else [])
    info = json.loads(subprocess.run(cmd, env=env, capture_output=True, text=True, errors="replace").stdout)
    srs = info["layers"][0]["geometryFields"][0]["coordinateSystem"].get("wkt", "")
    if not srs or "GEOGCRS" in srs.split("[")[0] or srs.startswith("GEOGCS"):
        return bbox  # already lon/lat
    x0, y0, x1, y1 = bbox
    pts = [(x, y) for x in (x0, (x0 + x1) / 2, x1) for y in (y0, (y0 + y1) / 2, y1)]
    srs_file = Path(cfg["settings"]["work_dir"]) / ("srs_" + hashlib.md5(srs.encode()).hexdigest() + ".wkt")
    srs_file.write_text(srs, encoding="utf-8")
    proc = subprocess.run([tool(cfg, "gdaltransform"), "-s_srs", "EPSG:4326", "-t_srs", str(srs_file), "-output_xy"],
                          input="\n".join(f"{x} {y}" for x, y in pts), env=env, capture_output=True, text=True)
    xy = [tuple(map(float, l.split()[:2])) for l in proc.stdout.splitlines() if l.strip()]
    if len(xy) != len(pts):
        raise RuntimeError("could not convert the bbox to the source CRS: " + proc.stderr[-300:])
    xs, ys = [p[0] for p in xy], [p[1] for p in xy]
    return [min(xs), min(ys), max(xs), max(ys)]


def copy_source(cfg, layer, src, work_gpkg, bbox, env, cmds, append=False):
    """Copy one source file into the work GeoPackage (layer "full"), in EPSG:3857.

    `append=True` adds to an existing "full" layer: used by "extra_sources" to
    merge several files into one tile layer (e.g. the 25 m and 100 m VBA records).
    The layer's `sql` may use {table} (source layer name) and {tag} (the source's
    optional "tag" value, e.g. to record which file a row came from).
    """
    path = source_path(cfg, src)
    if not path.exists():
        raise FileNotFoundError(f"source not found: {path}")
    table = src.get("layer")
    sql = src.get("sql") or layer.get("sql")
    cmd = [tool(cfg, "ogr2ogr"), "-f", "GPKG", str(work_gpkg), str(path),
           "-nln", "full", "-t_srs", "EPSG:3857", "-dim", "XY",
           "-lco", "SPATIAL_INDEX=NO", "-gt", "65536"]
    if append:
        cmd.append("-append")
    if sql:
        cmd += ["-sql", sql.replace("{table}", table or "").replace("{tag}", str(src.get("tag", "")))]
        # GeoPackage sources understand SQL natively (fast); other formats
        # (shapefile, KML, GeoJSON) need GDAL's SQLite dialect.
        dialect = src.get("dialect") or (None if path.suffix.lower() == ".gpkg" else "SQLite")
        if dialect:
            cmd += ["-dialect", dialect]
    else:
        if table:
            cmd.append(table)
        if layer.get("where"):
            cmd += ["-where", layer["where"]]
    if layer.get("geometry_type"):
        cmd += ["-nlt", layer["geometry_type"]]
    else:
        cmd += ["-nlt", "PROMOTE_TO_MULTI"]
    if layer.get("makevalid"):
        cmd.append("-makevalid")
    window = bbox or layer.get("clip_bbox")
    if window:
        # ogr2ogr cannot combine -sql with -spat_srs, so the lon/lat window is
        # converted to the source layer's own coordinates first.
        cmd += ["-spat", *map(str, bbox_in_source_crs(cfg, path, table, window, env))]
    run(cmd, env, cmds)


ID_FIELD = "_id"


def add_feature_ids(work_gpkg):
    """A whole-number id on every feature (`_id`, the work GeoPackage's row number). GDAL's PMTiles writer does not
    write MVT feature ids, so the map reads this attribute as the id instead (catalogue `promoteId`): hover by
    feature-state then lights one feature (all its tile pieces) without restyling the layer."""
    con = sqlite3.connect(work_gpkg)
    try:
        cols = [r[1] for r in con.execute('PRAGMA table_info("full")')]
        if ID_FIELD not in cols:
            con.execute(f'ALTER TABLE "full" ADD COLUMN "{ID_FIELD}" INTEGER')
        con.execute(f'UPDATE "full" SET "{ID_FIELD}" = fid')
        con.commit()
    finally:
        con.close()


def prep_layer(cfg, layer, work_gpkg, bbox, env, cmds):
    """Step 1: source(s) -> work GeoPackage in EPSG:3857 with only the needed fields."""
    copy_source(cfg, layer, layer["source"], work_gpkg, bbox, env, cmds)
    for extra in layer.get("extra_sources", []):
        copy_source(cfg, layer, extra, work_gpkg, bbox, env, cmds, append=True)
    if layer.get("clip_polygon"):  # then cut at the state border (the box above stays as the fast prefilter)
        import state_clip
        spec = layer["clip_polygon"]
        mask = state_clip.mask_file(spec["file"], spec, layer["clip_bbox"], cfg["settings"]["work_dir"])
        cmds.append(f"state_clip.clip_gpkg({work_gpkg}, {mask}): " + json.dumps(state_clip.clip_gpkg(work_gpkg, "full", mask)))
    if layer.get("feature_ids"):
        add_feature_ids(work_gpkg)

    # Optional lighter copies for low zooms. A band "sql" reads the work table {table} (EPSG:3857, metres; list `_id`
    # too when the layer has feature ids) instead of "where" / "fields", e.g. to thicken tiny patches so they keep a
    # shape at that zoom instead of vanishing in the tile grid.
    for band in layer.get("bands", []):
        bcmd = [tool(cfg, "ogr2ogr"), "-f", "GPKG", str(work_gpkg.with_name(work_gpkg.stem + "_" + band["name"] + ".gpkg")),
                str(work_gpkg), *([] if band.get("sql") else ["full"]), "-nln", band["name"], "-lco", "SPATIAL_INDEX=NO",
                "-gt", "65536", "-nlt", layer.get("geometry_type") or "PROMOTE_TO_MULTI"]
        if band.get("sql"):
            bcmd += ["-sql", band["sql"].replace("{table}", "full")]
        elif band.get("where"):
            bcmd += ["-where", band["where"]]
        if band.get("fields") and not band.get("sql"):
            bcmd += ["-select", ",".join(band["fields"] + ([ID_FIELD] if layer.get("feature_ids") else []))]
        if band.get("simplify_m"):
            bcmd += ["-simplify", str(band["simplify_m"])]
        run(bcmd, env, cmds)


def write_vrt(layer, work_gpkg, vrt_path):
    """A tiny OGR VRT so one ogr2ogr call can read the full layer plus its bands."""
    parts = [f'<OGRVRTLayer name="full"><SrcDataSource>{work_gpkg}</SrcDataSource><SrcLayer>full</SrcLayer></OGRVRTLayer>']
    for band in layer.get("bands", []):
        f = work_gpkg.with_name(work_gpkg.stem + "_" + band["name"] + ".gpkg")
        parts.append(f'<OGRVRTLayer name="{band["name"]}"><SrcDataSource>{f}</SrcDataSource><SrcLayer>{band["name"]}</SrcLayer></OGRVRTLayer>')
    vrt_path.write_text("<OGRVRTDataSource>" + "".join(parts) + "</OGRVRTDataSource>", encoding="utf-8")


def tile_layer(cfg, layer, vrt_path, tmp_out, env, cmds, work_dir):
    """Step 2: work data -> one .pmtiles file with one tile layer named after the layer id."""
    s = cfg["settings"]
    lid = layer["id"]
    bands = layer.get("bands", [])
    minzoom, maxzoom = layer["minzoom"], layer["maxzoom"]
    # The full-detail layer starts where the last band stops.
    full_min = max([b["maxzoom"] + 1 for b in bands] + [minzoom])
    # "tile_layer" lets a trial build (e.g. properties-full) use the final sourceLayer
    # name, so its file can later simply be renamed to replace the live one.
    target = layer.get("tile_layer", lid)
    conf = {"full": {"target_name": target, "minzoom": full_min, "maxzoom": maxzoom}}
    for b in bands:
        conf[b["name"]] = {"target_name": target, "minzoom": b["minzoom"], "maxzoom": b["maxzoom"]}
    tmp_db = work_dir / (lid + ".tmp.db")
    if tmp_db.exists():
        tmp_db.unlink()
    cmd = [tool(cfg, "ogr2ogr"), "-f", "PMTiles", str(tmp_out), str(vrt_path),
           "-dsco", f"MINZOOM={minzoom}", "-dsco", f"MAXZOOM={maxzoom}",
           "-dsco", "CONF=" + json.dumps(conf),
           "-dsco", f"MAX_SIZE={layer.get('max_tile_bytes', s.get('default_max_tile_bytes', 500000))}",
           "-dsco", f"MAX_FEATURES={layer.get('max_tile_features', 200000)}",
           "-dsco", f"NAME={lid}",
           "-dsco", f"DESCRIPTION={layer.get('catalog', {}).get('name', lid)}"]
    if layer.get("simplification") is not None:
        cmd += ["-dsco", f"SIMPLIFICATION={layer['simplification']}"]
    if layer.get("simplification_max_zoom") is not None:
        cmd += ["-dsco", f"SIMPLIFICATION_MAX_ZOOM={layer['simplification_max_zoom']}"]
    if layer.get("buffer") is not None:
        cmd += ["-dsco", f"BUFFER={layer['buffer']}"]
    run(cmd, env, cmds)
    if tmp_db.exists():
        tmp_db.unlink()


# ---------------------------------------------------------------------------
# PMTiles reader (just enough to report tile counts and sizes)
# ---------------------------------------------------------------------------

def _varint(buf, pos):
    result = shift = 0
    while True:
        b = buf[pos]
        pos += 1
        result |= (b & 0x7F) << shift
        if not b & 0x80:
            return result, pos
        shift += 7


def _decompress(data, kind):
    return gzip.decompress(data) if kind == 2 else data  # 1 = none, 2 = gzip


def _directory(data):
    n, pos = _varint(data, 0)
    ids, runs, lengths, offsets = [], [], [], []
    last = 0
    for _ in range(n):
        d, pos = _varint(data, pos); last += d; ids.append(last)
    for _ in range(n):
        v, pos = _varint(data, pos); runs.append(v)
    for _ in range(n):
        v, pos = _varint(data, pos); lengths.append(v)
    for i in range(n):
        v, pos = _varint(data, pos)
        offsets.append(offsets[i - 1] + lengths[i - 1] if (v == 0 and i > 0) else v - 1)
    return list(zip(ids, runs, lengths, offsets))


def _zoom_of(tile_id):
    z, acc = 0, 0
    while True:
        n = 4 ** z
        if tile_id < acc + n:
            return z
        acc += n
        z += 1


def pmtiles_stats(path):
    """Read header + directories: zoom range, bounds, tile count, largest tiles per zoom."""
    with open(path, "rb") as f:
        head = f.read(127)
        if head[:7] != b"PMTiles":
            raise ValueError("not a PMTiles file")
        (root_off, root_len, meta_off, meta_len, leaf_off, leaf_len, data_off, data_len,
         addressed, entries, contents) = struct.unpack("<11Q", head[8:96])
        internal_comp = head[97]
        min_zoom, max_zoom = head[100], head[101]
        min_lon, min_lat, max_lon, max_lat = (v / 1e7 for v in struct.unpack("<4i", head[102:118]))
        per_zoom = {}

        def walk(offset, length):
            f.seek(offset)
            for tid, run_len, ln, off in _directory(_decompress(f.read(length), internal_comp)):
                if run_len == 0:
                    walk(leaf_off + off, ln)
                else:
                    z = _zoom_of(tid)
                    zs = per_zoom.setdefault(z, {"tiles": 0, "max_bytes": 0, "total_bytes": 0})
                    zs["tiles"] += run_len
                    zs["max_bytes"] = max(zs["max_bytes"], ln)
                    zs["total_bytes"] += ln * run_len

        walk(root_off, root_len)
    return {
        "minzoom": min_zoom, "maxzoom": max_zoom,
        "bounds": [round(min_lon, 5), round(min_lat, 5), round(max_lon, 5), round(max_lat, 5)],
        "tiles": addressed, "max_tile_bytes": max((z["max_bytes"] for z in per_zoom.values()), default=0),
        "per_zoom": {str(k): per_zoom[k] for k in sorted(per_zoom)},
    }


# ---------------------------------------------------------------------------
# Build log (shared by parallel runs, so writes are guarded by a lock file)
# ---------------------------------------------------------------------------

def append_log(out_dir, record):
    log = out_dir / "build-log.json"
    lock = out_dir / "build-log.lock"
    for _ in range(600):
        try:
            fd = os.open(lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
            break
        except FileExistsError:
            time.sleep(0.1)
    else:
        fd = None  # stale lock: write anyway
    try:
        data = {"runs": []}
        if log.exists():
            try:
                data = json.loads(log.read_text(encoding="utf-8"))
            except ValueError:
                pass
        data.setdefault("runs", []).append(record)
        data["latest"] = data.get("latest", {})
        data["latest"][record["file"]] = record
        tmp = log.with_suffix(".tmp")
        tmp.write_text(json.dumps(data, indent=1), encoding="utf-8")
        tmp.replace(log)
    finally:
        if fd is not None:
            os.close(fd)
            os.unlink(lock)


# ---------------------------------------------------------------------------
# One layer, start to finish
# ---------------------------------------------------------------------------

def build_layer(cfg, layer, bbox=None, suffix="", force=False):
    s = cfg["settings"]
    if s.get("engine") == "pyogrio":
        import tiles_pyogrio  # GDAL inside the pyogrio package (tools/tiles_pyogrio.py)
        return tiles_pyogrio.build_layer(cfg, layer, bbox=bbox, suffix=suffix, force=force)
    out_dir = Path(s["out_dir"])
    work_root = Path(s["work_dir"])
    out_dir.mkdir(parents=True, exist_ok=True)
    lid = layer["id"]
    out_file = out_dir / (file_stem(layer) + suffix + ".pmtiles")
    if not force and is_up_to_date(cfg, layer, out_file, bbox):
        print(f"[{lid}] up to date, skipped")
        return None
    print(f"[{lid}] building -> {out_file}", flush=True)
    env = gdal_env(cfg)
    work_dir = work_root / (file_stem(layer) + suffix)
    if work_dir.exists():
        shutil.rmtree(work_dir)
    work_dir.mkdir(parents=True)
    work_gpkg = work_dir / "work.gpkg"
    cmds, timings = [], {}
    started = dt.datetime.now().isoformat(timespec="seconds")
    t0 = time.time()
    record = {"id": lid, "file": out_file.name, "started": started, "bbox": bbox}
    try:
        t = time.time(); prep_layer(cfg, layer, work_gpkg, bbox, env, cmds); timings["prep_s"] = round(time.time() - t, 1)
        vrt = work_dir / "layers.vrt"
        write_vrt(layer, work_gpkg, vrt)
        tmp_out = out_dir / (file_stem(layer) + suffix + ".pmtiles.tmp")
        if tmp_out.exists():
            tmp_out.unlink()
        t = time.time(); tile_layer(cfg, layer, vrt, tmp_out, env, cmds, work_dir); timings["tiles_s"] = round(time.time() - t, 1)
        tmp_out.replace(out_file)
        stats = pmtiles_stats(out_file)
        record.update(status="ok", seconds=round(time.time() - t0, 1), bytes=out_file.stat().st_size,
                      mb=round(out_file.stat().st_size / 1e6, 2), **timings, **stats, commands=cmds)
        out_file.with_suffix(".build.json").write_text(
            json.dumps({"hash": layer_hash(layer, bbox), "built": record["started"], "stats": stats,
                        **({"featureIds": ID_FIELD} if layer.get("feature_ids") else {})}, indent=1), encoding="utf-8")
        print(f"[{lid}] done in {record['seconds']} s, {record['mb']} MB, z{stats['minzoom']}-{stats['maxzoom']}, "
              f"{stats['tiles']} tiles, largest tile {stats['max_tile_bytes'] / 1000:.0f} KB", flush=True)
        if not s.get("keep_work"):
            shutil.rmtree(work_dir, ignore_errors=True)
    except Exception as e:  # keep going with other layers, but record the failure
        record.update(status="failed", error=str(e), seconds=round(time.time() - t0, 1), commands=cmds)
        print(f"[{lid}] FAILED: {e}", file=sys.stderr, flush=True)
    append_log(out_dir, record)
    return record


# ---------------------------------------------------------------------------
# Catalogue (catalog/layers.json, contract in docs/architecture.md)
# ---------------------------------------------------------------------------

def raster_catalog_entry(r, out_dir):
    """The catalogue entry of one raster map (tools/build_wind_rasters.py): built when its .pmtiles and .build.json
    are in `out_dir`; `values` only when its value grid is there too."""
    c = r["catalog"]
    f = Path(out_dir) / (r["id"] + ".pmtiles")
    built = f.exists() and r.get("enabled", True)
    entry = {"id": r["id"], "oldId": r.get("old_id"), "name": c["name"], "group": c.get("group"),
             "order": c.get("order"), "kind": "raster",
             "source": {"type": "pmtiles", "file": r["id"] + ".pmtiles", "sourceLayer": r["id"]}}
    if built:
        try:
            stamp = f.with_suffix(".build.json")
            st = json.loads(stamp.read_text(encoding="utf-8"))["stats"]
            entry["minzoom"], entry["maxzoom"], entry["bounds"] = st["minzoom"], st["maxzoom"], st["bounds"]
            entry["fileBytes"] = f.stat().st_size
        except (OSError, ValueError, KeyError):
            built = False
    values = c.get("values")
    if values and not (Path(out_dir) / values["file"]).exists():
        values = None  # no value grid: the map shows, but values cannot be read on click
    for key, value in c.items():
        if key not in entry and key != "values":
            entry[key] = value
    if values:
        entry["values"] = values
    entry["built"] = built
    return entry


def merge_raster_entries(cfg, ids, path=None):
    """Add or replace only these raster maps' entries in an existing catalogue, leaving every other entry, the groups
    and `tilesDir` exactly as they are (a computer that has the raster maps but not all of a state's other tiles).
    Returns the catalogue path."""
    path = Path(path) if path else Path(cfg["catalog_path"]) if cfg.get("catalog_path") else REPO / "catalog" / "layers.json"
    text = path.read_text(encoding="utf-8")
    catalog = json.loads(text)
    out_dir = Path(cfg["settings"]["out_dir"])
    by_id = {r["id"]: r for r in cfg.get("rasters", [])}
    unknown = [i for i in ids if i not in by_id]
    if unknown:
        raise SystemExit("not a raster map of this catalogue: " + ", ".join(unknown))
    layers = [l for l in catalog["layers"] if l.get("id") not in ids]
    layers += [raster_catalog_entry(by_id[i], out_dir) for i in ids]
    layers.sort(key=lambda l: (str(l.get("group")), l.get("order") or 0))  # the order write_catalog uses
    catalog["layers"] = layers
    end = "\n" if text.endswith("\n") else ""
    path.write_text(json.dumps(catalog, indent=2, ensure_ascii=False) + end, encoding="utf-8")
    print(f"catalog updated: {path} ({', '.join(ids)})")
    return path


def write_catalog(cfg, path=None):
    """Write catalog/layers.json (contract: docs/architecture.md).

    Groups form a tree (`parent`), copied from the config. Each layer's `group` and
    `order` come from its catalog block; within one parent, child groups and layers
    share one `order` sequence (lower = higher in the list = drawn on top).
    Every other key in a catalog block is copied through unchanged.
    """
    out_dir = Path(cfg["settings"]["out_dir"])
    layers = []
    for layer in cfg["layers"]:
        c = layer.get("catalog")
        if not c:
            continue
        f = out_dir / (file_stem(layer) + ".pmtiles")
        if not f.exists() and layer.get("file_before") and (out_dir / (layer["file_before"] + ".pmtiles")).exists():
            f = out_dir / (layer["file_before"] + ".pmtiles")  # a rebuild under a new name is not finished yet
        built = f.exists() and layer.get("enabled", True)
        entry = {"id": layer["id"], "oldId": layer.get("old_id"), "name": c["name"], "group": c.get("group"),
                 "order": c.get("order"), "kind": c["kind"],
                 "source": {"type": "pmtiles", "file": f.name,
                            "sourceLayer": layer.get("tile_layer", layer["id"])},
                 "minzoom": layer.get("minzoom"), "maxzoom": layer.get("maxzoom")}
        if built:
            try:
                # Stats saved at build time are reused (reading a big file's directory is slow).
                stamp = f.with_suffix(".build.json")
                st = None
                if stamp.exists() and stamp.stat().st_mtime >= f.stat().st_mtime:
                    st = json.loads(stamp.read_text(encoding="utf-8")).get("stats")
                ids = json.loads(stamp.read_text(encoding="utf-8")).get("featureIds") if stamp.exists() else None
                if ids:
                    entry["promoteId"] = ids  # the map uses this attribute as the feature id (hover by feature-state)
                st = st or pmtiles_stats(f)
                entry["minzoom"], entry["maxzoom"] = st["minzoom"], st["maxzoom"]
                entry["bounds"] = st["bounds"]
                entry["fileBytes"] = f.stat().st_size
            except (OSError, ValueError):
                built = False
        for key, value in c.items():
            if key not in entry:
                entry[key] = value
        entry.setdefault("defaultOpacity", 0.7 if c["kind"] == "fill" else 1.0)
        entry["built"] = built
        layers.append(entry)
    for r in cfg.get("rasters", []):  # wind maps etc. (tools/build_wind_rasters.py): PNG tiles + value grid
        layers.append(raster_catalog_entry(r, out_dir))
    for p in cfg.get("planned", []):  # layers with no build entry yet
        layers.append({**p, "built": False})
    layers.sort(key=lambda l: (str(l.get("group")), l.get("order") or 0))
    catalog = {"version": 2, "generated": dt.datetime.now().isoformat(timespec="seconds"),
               "tilesDir": str(out_dir), "groups": cfg["groups"], "layers": layers}
    path = Path(path) if path else Path(cfg["catalog_path"]) if cfg.get("catalog_path") else REPO / "catalog" / "layers.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    try:
        os.chmod(path, 0o666)
    except OSError:
        pass
    path.write_text(json.dumps(catalog, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"catalog written: {path} ({sum(l['built'] for l in layers)} built / {len(layers)} layers)")


# ---------------------------------------------------------------------------

def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("ids", nargs="*", help="layer ids to build (default: all enabled layers)")
    ap.add_argument("--config", default=str(DEFAULT_CONFIG))
    ap.add_argument("--force", action="store_true", help="rebuild even if up to date")
    ap.add_argument("--bbox", help="test window lon,lat,lon,lat (EPSG:4326)")
    ap.add_argument("--suffix", default="", help="added to the output file name, e.g. -test")
    ap.add_argument("--list", action="store_true")
    ap.add_argument("--catalog", action="store_true", help="only rewrite catalog/layers.json")
    ap.add_argument("--no-catalog", action="store_true", help="do not rewrite the catalogue after building")
    ap.add_argument("--catalog-path", help="with --catalog: write the catalogue here instead (e.g. a scratch copy)")
    ap.add_argument("--state", help="another state's layers (e.g. qld): the config's \"states\" block")
    ap.add_argument("--feature-ids", action="store_true",
                    help="write a feature id (_id) into every layer built in this run (hover by feature-state)")
    a = ap.parse_args()
    cfg = with_local_settings(load_config(a.config))
    if a.state and a.state != "vic":
        cfg = state_config(cfg, a.state)
    else:
        cfg = resolve_clip_polygons(cfg)
    if a.catalog:
        write_catalog(cfg, a.catalog_path)
        return
    by_id = {l["id"]: l for l in cfg["layers"]}
    unknown = [i for i in a.ids if i not in by_id]
    if unknown:
        sys.exit("unknown layer id(s): " + ", ".join(unknown))
    chosen = [by_id[i] for i in a.ids] if a.ids else [l for l in cfg["layers"] if l.get("enabled", True)]
    if a.feature_ids:
        chosen = [{**l, "feature_ids": True} for l in chosen]
    bbox = [float(v) for v in a.bbox.split(",")] if a.bbox else None
    if a.list:
        out_dir = Path(cfg["settings"]["out_dir"])
        for l in cfg["layers"]:
            f = out_dir / (file_stem(l) + ".pmtiles")
            state = "up to date" if is_up_to_date(cfg, l, f, None) else ("built (stale)" if f.exists() else "not built")
            print(f"{l['id']:<28} z{l['minzoom']}-{l['maxzoom']:<3} {state}{'' if l.get('enabled', True) else '  [disabled]'}")
        return
    failed = []
    if cfg.get("state"):
        missing = [l for l in chosen if not all(p.exists() for p in sources_of(cfg, l))]
        for l in missing:
            print(f"[{l['id']}] skipped: source not on this computer ({', '.join(str(p) for p in sources_of(cfg, l) if not p.exists())})")
        chosen = [l for l in chosen if l not in missing]
    for layer in chosen:
        r = build_layer(cfg, layer, bbox=bbox, suffix=a.suffix, force=a.force)
        if r and r["status"] != "ok":
            failed.append(layer["id"])
        elif r and not a.no_catalog and not a.suffix:
            write_catalog(cfg)  # flip "built" as soon as each layer lands
    if not a.no_catalog and not a.suffix:
        write_catalog(cfg)
    if failed:
        sys.exit("failed: " + ", ".join(failed))


if __name__ == "__main__":
    main()
