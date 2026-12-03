"""Build one layer's PMTiles with pyogrio (GDAL inside the Python package) instead of the GDAL command-line tools.

Used by tools/build_tiles.py when the settings say "engine": "pyogrio" (e.g. in tools/tiles.config.local.json). The
home PC has no GDAL command-line tools new enough for PMTiles (QGIS 3.32 ships GDAL 3.7; PMTiles needs 3.8), but the
pyogrio wheel carries GDAL 3.12 with the PMTiles writer. Same inputs and outputs as the ogr2ogr route: the layer's
SQL / where, the clip box (features touching it are kept, as ogr2ogr -spat does), EPSG:3857, one tile layer named
after the layer id, the same .build.json stamp and build-log.json record. Not supported here: "bands" (lighter copies
for low zooms); a layer with bands stops with a clear message (use the ogr2ogr route, or give it a higher minzoom).
It only reads the sources.
"""

import datetime as dt
import json
import shutil
import sys
import time
from pathlib import Path

import build_tiles as bt


def _read_source(cfg, layer, src, window):
    import pyogrio
    import shapely

    path = bt.source_path(cfg, src)
    if not path.exists():
        raise FileNotFoundError(f"source not found: {path}")
    table = src.get("layer")
    sql = src.get("sql") or layer.get("sql")
    kw = {}
    if sql:
        kw["sql"] = sql.replace("{table}", table or "").replace("{tag}", str(src.get("tag", "")))
        dialect = src.get("dialect") or (None if path.suffix.lower() == ".gpkg" else "SQLite")
        if dialect:
            kw["sql_dialect"] = dialect
    else:
        if table:
            kw["layer"] = table
        if layer.get("where"):
            kw["where"] = layer["where"]
    df = pyogrio.read_dataframe(path, **kw)
    if df.crs is None:
        df = df.set_crs("EPSG:4326")
    if window:
        # Keep features touching the lon/lat box (what ogr2ogr -spat does); no cutting.
        box = shapely.box(*window)
        if not df.crs.is_geographic or df.crs.to_epsg() != 4326:
            import geopandas as gpd
            box = gpd.GeoSeries([box], crs="EPSG:4326").to_crs(df.crs).iloc[0]
        idx = df.sindex.query(box, predicate="intersects")
        df = df.iloc[sorted(idx)]
    return df


def _shape(df, layer):
    """EPSG:3857, 2D, valid when asked, and the geometry type ogr2ogr would give (-nlt)."""
    import shapely
    df = df[df.geometry.notna() & ~df.geometry.is_empty].to_crs("EPSG:3857")
    geoms = shapely.force_2d(df.geometry.values)
    if layer.get("makevalid"):
        geoms = shapely.make_valid(geoms)
    want = (layer.get("geometry_type") or "PROMOTE_TO_MULTI").upper()
    types = shapely.get_type_id(geoms)
    if want in ("PROMOTE_TO_MULTI", "MULTIPOLYGON", "MULTILINESTRING", "MULTIPOINT"):
        single = {0: shapely.MultiPoint, 1: shapely.MultiLineString, 3: shapely.MultiPolygon}
        geoms = [single[t]([g]) if t in single else g for g, t in zip(geoms, types)]
    elif want in ("POINT", "LINESTRING", "POLYGON"):
        geoms = [g.geoms[0] if (t in (4, 5, 6) and len(g.geoms) == 1) else g for g, t in zip(geoms, types)]
    df = df.set_geometry(list(geoms), crs="EPSG:3857")
    if layer.get("makevalid"):
        # make_valid can return collections; keep the polygon / line parts only.
        df = df[~df.geometry.is_empty]
    return df


def _clip(df, layer, cfg):
    """Cut at the state border (layer "clip_polygon", tools/state_clip.py), as ogr2ogr -clipdst does: points outside
    are dropped, lines and polygons are cut. The data is in EPSG:3857 like the mask. Features wholly inside are kept
    untouched (fast for big layers); only those crossing the border are cut."""
    spec = layer.get("clip_polygon")
    if not spec:
        return df
    import pyogrio
    import shapely
    import state_clip
    mask_path = state_clip.mask_file(spec["file"], spec, layer["clip_bbox"], cfg["settings"]["work_dir"])
    mask = pyogrio.read_dataframe(mask_path, layer=state_clip.MASK_LAYER).geometry.iloc[0]
    shapely.prepare(mask)
    geoms = df.geometry.values
    inside = shapely.contains_properly(mask, geoms)
    touching = ~inside & shapely.intersects(mask, geoms)
    out = df[inside | touching].copy()
    sel = touching[inside | touching]
    if sel.any():
        orig = out.geometry.values[sel]
        bad = ~shapely.is_valid(orig)
        if bad.any():  # published shapes that are not valid cannot be cut: repair those first
            orig = orig.copy()
            orig[bad] = shapely.make_valid(orig[bad])
        cut = shapely.intersection(orig, mask)
        dims = shapely.get_dimensions(orig)
        # A cut can leave a collection (a polygon plus a touching line): keep the parts of the original's kind.
        for i in [i for i, g in enumerate(cut) if shapely.get_type_id(g) == 7]:
            parts = [q for q in shapely.get_parts(cut[i]) if shapely.get_dimensions(q) == dims[i]]
            cut[i] = shapely.union_all(parts) if parts else shapely.Point()
        out.loc[out.index[sel], out.geometry.name] = cut
        out = out[~out.geometry.is_empty]
    return out


def _plain_columns(df):
    """Vector tiles hold strings, numbers and booleans: dates become YYYY-MM-DD text."""
    for col in df.columns:
        if col == df.geometry.name:
            continue
        kind = str(df[col].dtype)
        if kind.startswith("datetime"):
            df[col] = df[col].dt.strftime("%Y-%m-%d").where(df[col].notna(), None)
        elif kind == "object":
            df[col] = df[col].map(lambda v: v.isoformat()[:10] if isinstance(v, (dt.date, dt.datetime)) else v)
    return df


def build_layer(cfg, layer, bbox=None, suffix="", force=False):
    """build_tiles.build_layer, with pyogrio doing steps 1 and 2."""
    import pyogrio

    s = cfg["settings"]
    out_dir = Path(s["out_dir"])
    work_root = Path(s["work_dir"])
    out_dir.mkdir(parents=True, exist_ok=True)
    lid = layer["id"]
    out_file = out_dir / (bt.file_stem(layer) + suffix + ".pmtiles")
    if not force and bt.is_up_to_date(cfg, layer, out_file, bbox):
        print(f"[{lid}] up to date, skipped")
        return None
    print(f"[{lid}] building (pyogrio, GDAL {pyogrio.__gdal_version_string__}) -> {out_file}", flush=True)
    work_dir = work_root / (bt.file_stem(layer) + suffix)
    if work_dir.exists():
        shutil.rmtree(work_dir)
    work_dir.mkdir(parents=True)
    cmds, timings = [], {}
    started = dt.datetime.now().isoformat(timespec="seconds")
    t0 = time.time()
    record = {"id": lid, "file": out_file.name, "started": started, "bbox": bbox, "engine": "pyogrio"}
    try:
        if layer.get("bands"):
            raise RuntimeError("this layer has low-zoom bands, which the pyogrio route does not build; "
                               "use GDAL 3.8+ command-line tools, or drop the bands and raise its minzoom")
        t = time.time()
        window = bbox or layer.get("clip_bbox")
        import pandas as pd
        parts = []
        for src in [layer["source"]] + layer.get("extra_sources", []):
            cmds.append(f"read {bt.source_path(cfg, src)} layer={src.get('layer')} window={window}")
            parts.append(_read_source(cfg, layer, src, window))
        df = parts[0] if len(parts) == 1 else pd.concat([p.to_crs(parts[0].crs) for p in parts], ignore_index=True)
        df = _plain_columns(_shape(_clip(df.to_crs("EPSG:3857"), layer, cfg), layer))
        if layer.get("feature_ids"):
            df[bt.ID_FIELD] = range(1, len(df) + 1)
        record["features"] = int(len(df))
        timings["prep_s"] = round(time.time() - t, 1)
        if df.empty:
            raise RuntimeError("no features inside the clip box")

        t = time.time()
        target = layer.get("tile_layer", lid)
        minzoom, maxzoom = layer["minzoom"], layer["maxzoom"]
        conf = {target: {"target_name": target, "minzoom": minzoom, "maxzoom": maxzoom}}
        opts = {"MINZOOM": minzoom, "MAXZOOM": maxzoom, "CONF": json.dumps(conf),
                "MAX_SIZE": layer.get("max_tile_bytes", s.get("default_max_tile_bytes", 500000)),
                "MAX_FEATURES": layer.get("max_tile_features", 200000),
                "NAME": lid, "DESCRIPTION": layer.get("catalog", {}).get("name", lid)}
        for key, name in (("simplification", "SIMPLIFICATION"), ("simplification_max_zoom", "SIMPLIFICATION_MAX_ZOOM"),
                          ("buffer", "BUFFER")):
            if layer.get(key) is not None:
                opts[name] = layer[key]
        tmp_out = out_dir / (bt.file_stem(layer) + suffix + ".tmp.pmtiles")
        if tmp_out.exists():
            tmp_out.unlink()
        # At most 2 GDAL threads by default (settings "gdal_threads"): the PC is shared while tiles build.
        threads = str(s.get("gdal_threads", 2))
        pyogrio.set_gdal_config_options({"CPL_TMPDIR": str(work_dir), "GDAL_NUM_THREADS": threads,
                                         "OGR_GPKG_NUM_THREADS": threads})
        cmds.append(f"pyogrio.write_dataframe(PMTiles, layer={target}, {json.dumps({k: str(v) for k, v in opts.items()})})")
        print(f"  {len(df)} features, writing z{minzoom}-{maxzoom}", flush=True)
        pyogrio.write_dataframe(df, tmp_out, layer=target, driver="PMTiles", dataset_options=opts, encoding="UTF-8")
        timings["tiles_s"] = round(time.time() - t, 1)
        tmp_out.replace(out_file)
        stats = bt.pmtiles_stats(out_file)
        record.update(status="ok", seconds=round(time.time() - t0, 1), bytes=out_file.stat().st_size,
                      mb=round(out_file.stat().st_size / 1e6, 2), **timings, **stats, commands=cmds)
        out_file.with_suffix(".build.json").write_text(
            json.dumps({"hash": bt.layer_hash(layer, bbox), "built": record["started"], "stats": stats,
                        "engine": "pyogrio", "features": record["features"],
                        **({"featureIds": bt.ID_FIELD} if layer.get("feature_ids") else {})}, indent=1), encoding="utf-8")
        print(f"[{lid}] done in {record['seconds']} s, {record['mb']} MB, z{stats['minzoom']}-{stats['maxzoom']}, "
              f"{stats['tiles']} tiles, largest tile {stats['max_tile_bytes'] / 1000:.0f} KB", flush=True)
        if not s.get("keep_work"):
            shutil.rmtree(work_dir, ignore_errors=True)
    except Exception as e:  # keep going with other layers, but record the failure
        record.update(status="failed", error=str(e), seconds=round(time.time() - t0, 1), commands=cmds)
        print(f"[{lid}] FAILED: {e}", file=sys.stderr, flush=True)
    bt.append_log(out_dir, record)
    return record
