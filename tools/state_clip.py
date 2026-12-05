"""Clip a state's layers to the real state border (not just its box), for tools/build_tiles.py --state.

A state's block in tools/tiles.config.json may name a border file:

    "clip_polygon": {"root": "downloads", "path": "national/abs-state-boundaries-2021-2026-12-03/0-ste.gpkg",
                     "layer": "ste", "field": "state_code_2021", "value": "1", "sea": true}

build_tiles.py then cuts every layer of that state (both "from" copies and state-only entries) at a mask made here
(clip_gpkg, on the work GeoPackage), after the usual box prefilter (-spat). Points outside the mask are dropped; lines and
polygons are cut at the border. A layer can opt out with "clip_polygon": false (the state border line itself).

The mask is the state's box with the OTHER states and territories in the file taken out ("sea": true, the default), so
the land borders are exact while coastal and offshore features (estuaries, sea claims, fish habitat) are kept. With
"sea": false it is the state's own polygon (cut at the coastline too). No buffer. It is made once per border file, box
and settings, in EPSG:3857 (the work GeoPackages' CRS), and reused (<work_dir>/state-clip-<hash>.gpkg). Needs shapely,
pyogrio and pyproj (the home PC's E:/WebGIS-data/.venv). Reads only; preliminary prospecting information only.

Along the Murray the ABS border (ASGS 2021 STE) follows the river's south bank, so the river itself is in NSW.
"""
import hashlib
import json
from pathlib import Path

MASK_LAYER = "mask"


def mask_key(border_file, spec, box):
    st = Path(border_file).stat()
    data = {k: spec.get(k) for k in ("layer", "field", "value", "sea")}
    data.update(file=str(Path(border_file).resolve()), size=st.st_size, mtime=int(st.st_mtime), box=list(box))
    return hashlib.sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()[:12]


def mask_polygon(border_file, spec, box):
    """The mask in EPSG:4326 (a shapely geometry)."""
    import pyogrio
    import shapely
    df = pyogrio.read_dataframe(str(border_file), layer=spec.get("layer"), columns=[spec["field"]])
    df = df[~df.geometry.isna()]
    if df.crs is not None and df.crs.to_epsg() not in (4326, 7844, 4283):
        df = df.to_crs(4326)
    frame = shapely.box(*box)
    mine = df[df[spec["field"]].astype(str) == str(spec["value"])]
    if mine.empty:
        raise SystemExit(f'state clip: no feature with {spec["field"]} = {spec["value"]} in {border_file}')
    if spec.get("sea", True):
        others = df[df[spec["field"]].astype(str) != str(spec["value"])]
        others = others[others.geometry.intersects(frame)]
        mask = frame.difference(shapely.union_all(shapely.make_valid(others.geometry.values))) if len(others) else frame
    else:
        mask = shapely.union_all(shapely.make_valid(mine.geometry.values)).intersection(frame)
    return shapely.make_valid(mask)


def to_web_mercator(geom):
    import numpy as np
    import shapely
    from pyproj import Transformer
    tr = Transformer.from_crs("EPSG:4326", "EPSG:3857", always_xy=True)
    return shapely.transform(geom, lambda a: np.column_stack(tr.transform(a[:, 0], a[:, 1])))


def mask_file(border_file, spec, box, work_dir):
    """The mask GeoPackage (EPSG:3857, layer "mask", one feature), made if it is not there yet."""
    import geopandas as gpd
    import pyogrio
    work_dir = Path(work_dir)
    work_dir.mkdir(parents=True, exist_ok=True)
    out = work_dir / f"state-clip-{mask_key(border_file, spec, box)}.gpkg"
    if out.exists():
        return out
    geom = to_web_mercator(mask_polygon(border_file, spec, box))
    tmp = out.with_suffix(".tmp.gpkg")
    if tmp.exists():
        tmp.unlink()
    pyogrio.write_dataframe(gpd.GeoDataFrame({"state": [str(spec["value"])]}, geometry=[geom], crs=3857), str(tmp),
                            layer=MASK_LAYER, driver="GPKG")
    tmp.replace(out)
    return out


def clip_args(mask):
    """ogr2ogr arguments that cut the output to the mask (the work GeoPackages are EPSG:3857, as the mask).
    Correct but very slow on big layers (GDAL intersects every feature with the whole mask); clip_gpkg is used."""
    return ["-clipdst", str(mask), "-clipdstlayer", MASK_LAYER]


def clip_gpkg(gpkg, layer, mask):
    """Cuts table `layer` of a work GeoPackage (EPSG:3857) at the mask, in place (written beside it, then swapped).
    Features wholly inside are kept as they are, features wholly outside are dropped (points outside the border go),
    and only those crossing the border are cut (against the mask clipped to their own box, so it stays fast).
    Returns counts: {"in": ..., "cut": ..., "dropped": ...}."""
    import numpy as np
    import pyogrio
    import shapely
    gpkg = Path(gpkg)
    m = pyogrio.read_dataframe(str(mask), layer=MASK_LAYER).geometry.iloc[0]
    df = pyogrio.read_dataframe(str(gpkg), layer=layer)
    g = df.geometry.values
    ok = ~shapely.is_missing(g) & ~shapely.is_empty(g)
    shapely.prepare(m)
    inside = np.zeros(len(g), bool)
    touch = np.zeros(len(g), bool)
    inside[ok] = shapely.contains_properly(m, g[ok])
    rest = ok & ~inside
    touch[rest] = shapely.intersects(m, g[rest])
    out = np.array(g, dtype=object)
    dims = shapely.get_dimensions(g[touch]) if touch.any() else []
    for k, (i, dim) in enumerate(zip(np.flatnonzero(touch), dims)):
        x0, y0, x1, y1 = shapely.bounds(g[i])
        piece = shapely.intersection(g[i], shapely.clip_by_rect(m, x0 - 1, y0 - 1, x1 + 1, y1 + 1))
        parts = [p for p in shapely.get_parts(piece) if shapely.get_dimensions(p) == dim and not p.is_empty]
        out[i] = shapely.multipolygons(parts) if dim == 2 else (shapely.multilinestrings(parts) if dim == 1 else
                                                                 (shapely.multipoints(parts) if parts else None))
        if not parts:
            touch[i] = False
    keep = inside | touch
    res = df[keep].copy()
    res.geometry = shapely.from_wkb(shapely.to_wkb(out[keep]))  # one geometry array (no object mix)
    tmp = gpkg.with_name(gpkg.stem + ".clipped.gpkg")
    if tmp.exists():
        tmp.unlink()
    pyogrio.write_dataframe(res, str(tmp), layer=layer, driver="GPKG", promote_to_multi=True,
                            layer_options={"SPATIAL_INDEX": "NO"})
    tmp.replace(gpkg)
    return {"in": int(inside.sum()), "cut": int(touch.sum()), "dropped": int(ok.sum() - keep.sum()), "empty": int((~ok).sum())}


def border_lines(border_file, field, out, name_field=None):
    """The land borders between states (no coastline) as lines, EPSG:4326, one row per pair of neighbours:
    `python tools/state_clip.py borders <border file> <out.gpkg> [--field F] [--name-field N]`. Never overwrites."""
    import geopandas as gpd
    import pyogrio
    import shapely
    out = Path(out)
    if out.exists():
        raise SystemExit(f"{out} exists; remove or rename it first")
    df = pyogrio.read_dataframe(str(border_file), columns=[c for c in (field, name_field) if c])
    df = df[~df.geometry.isna()].reset_index(drop=True)
    if df.crs is not None and df.crs.to_epsg() not in (4326, 7844, 4283):
        df = df.to_crs(4326)
    names = df[name_field or field].astype(str).tolist()
    bounds = [shapely.boundary(g) for g in df.geometry.values]
    rows, geoms = [], []
    tol = 1e-6  # neighbouring ABS states share their edge vertices exactly; the box test allows about 0.1 m
    for i in range(len(df)):
        for j in range(i + 1, len(df)):
            gi, gj = df.geometry.iloc[i], df.geometry.iloc[j]
            x0, y0, x1, y1 = gi.bounds
            u0, v0, u1, v1 = gj.bounds
            if x0 > u1 + tol or u0 > x1 + tol or y0 > v1 + tol or v0 > y1 + tol:
                continue
            near = shapely.box(max(x0, u0) - tol, max(y0, v0) - tol, min(x1, u1) + tol, min(y1, v1) + tol)
            bi = shapely.clip_by_rect(bounds[i], *near.bounds)
            bj = shapely.clip_by_rect(bounds[j], *near.bounds)
            shared = shapely.intersection(bi, bj)  # the shared edge
            parts = [g for g in shapely.get_parts(shared) if g.geom_type in ("LineString", "MultiLineString")]
            if not parts:
                continue
            line = shapely.line_merge(shapely.union_all(parts))
            if line.length < 1e-4:
                continue
            rows.append(f"{names[i]} / {names[j]}")
            geoms.append(line)
    tmp = out.with_suffix(".tmp.gpkg")
    if tmp.exists():
        tmp.unlink()
    pyogrio.write_dataframe(gpd.GeoDataFrame({"border": rows}, geometry=geoms, crs=4326), str(tmp), layer="features", driver="GPKG")
    tmp.replace(out)
    return rows


def outline_geometry(geom, min_part_km2=1.0):
    """One state's full outline (coast and land borders) as lines: the rings of its polygon parts, without the parts
    and holes smaller than `min_part_km2` (rocks, islets and slivers that read as noise; the largest part is always
    kept). `geom` in EPSG:4326; areas are measured in EPSG:3577 (Australian Albers, equal area)."""
    import numpy as np
    import shapely
    from pyproj import Transformer
    tr = Transformer.from_crs("EPSG:4326", "EPSG:3577", always_xy=True)

    def km2(g):
        return shapely.area(shapely.transform(g, lambda a: np.column_stack(tr.transform(a[:, 0], a[:, 1])))) / 1e6

    parts = list(shapely.get_parts(shapely.make_valid(geom)))
    parts = [p for p in parts if p.geom_type == "Polygon" and not p.is_empty]
    if not parts:
        return None, 0, 0
    areas = [km2(p) for p in parts]
    biggest = int(np.argmax(areas))
    rings = []
    kept = 0
    for i, (p, a) in enumerate(zip(parts, areas)):
        if a < min_part_km2 and i != biggest:
            continue
        kept += 1
        rings.append(shapely.LineString(p.exterior.coords))
        rings += [shapely.LineString(h.coords) for h in p.interiors if km2(shapely.Polygon(h)) >= min_part_km2]
    return shapely.multilinestrings(rings), kept, len(parts) - kept


def split_lines(multiline, piece_vertices=500):
    """The lines cut into pieces of at most `piece_vertices` vertices (consecutive pieces share their end vertex, so
    the drawn line has no gaps). A tile then only touches the pieces near it: one 350,000-vertex outline made GDAL's
    vector-tile writer take many minutes per zoom."""
    import shapely
    out = []
    for ln in shapely.get_parts(multiline):
        c = list(ln.coords)
        step = max(2, piece_vertices) - 1
        for i in range(0, len(c) - 1, step):
            out.append(shapely.LineString(c[i:i + step + 1]))
    return out


def outline_lines(border_file, field, out, name_field=None, min_part_km2=1.0, piece_vertices=500):
    """Each state's full outline (coast and land borders, islands of at least `min_part_km2`) as lines, EPSG:4326,
    in pieces of at most `piece_vertices` vertices ("state" = its name, "code"): `python tools/state_clip.py outlines
    <border file> <out.gpkg> [--min-km2 1]`. Neighbouring outlines share their land-border vertices exactly (the same
    ABS polygons), so the coast and the land borders join cleanly. Never overwrites."""
    import geopandas as gpd
    import pyogrio
    out = Path(out)
    if out.exists():
        raise SystemExit(f"{out} exists; remove or rename it first")
    df = pyogrio.read_dataframe(str(border_file), columns=[c for c in (field, name_field) if c])
    df = df[~df.geometry.isna()].reset_index(drop=True)
    if df.crs is not None and df.crs.to_epsg() not in (4326, 7844, 4283):
        df = df.to_crs(4326)
    rows, names, codes, geoms = [], [], [], []
    for code, name, geom in zip(df[field].astype(str), df[name_field or field].astype(str), df.geometry.values):
        line, kept, dropped = outline_geometry(geom, min_part_km2)
        if line is None:
            continue
        pieces = split_lines(line, piece_vertices)
        rows.append({"state": name, "code": code, "parts_kept": kept, "parts_dropped": dropped, "pieces": len(pieces)})
        names += [name] * len(pieces)
        codes += [code] * len(pieces)
        geoms += pieces
    tmp = out.with_suffix(".tmp.gpkg")
    if tmp.exists():
        tmp.unlink()
    frame = gpd.GeoDataFrame({"state": names, "code": codes}, geometry=geoms, crs=4326)
    pyogrio.write_dataframe(frame, str(tmp), layer="features", driver="GPKG")
    tmp.replace(out)
    return rows


if __name__ == "__main__":
    import argparse
    p = argparse.ArgumentParser(description="State border lines for the map: land borders only (borders) or each "
                                            "state's full outline, coast included (outlines).")
    p.add_argument("cmd", choices=["borders", "outlines"])
    p.add_argument("border_file")
    p.add_argument("out")
    p.add_argument("--field", default="state_code_2021")
    p.add_argument("--name-field", default="state_name_2021")
    p.add_argument("--min-km2", type=float, default=1.0, help="outlines: drop islands and holes smaller than this")
    a = p.parse_args()
    if a.cmd == "outlines":
        print(json.dumps(outline_lines(a.border_file, a.field, a.out, a.name_field, a.min_km2), indent=1))
    else:
        print(json.dumps(border_lines(a.border_file, a.field, a.out, a.name_field), indent=1))
