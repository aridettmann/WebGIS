"""Clip a state's layers to the real state border (not just its box), for tools/build_tiles.py --state.

A state's block in tools/tiles.config.json may name a border file:

    "clip_polygon": {"root": "downloads", "path": "national/abs-state-boundaries-2021-2026-12-03/0-ste.gpkg",
                     "layer": "ste", "field": "state_code_2021", "value": "1", "sea": true}

build_tiles.py then passes every layer of that state (both "from" copies and state-only entries) through ogr2ogr's
-clipdst with a mask made here, after the usual box prefilter (-spat). Points outside the mask are dropped; lines and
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
    """ogr2ogr arguments that cut the output to the mask (the work GeoPackages are EPSG:3857, as the mask)."""
    return ["-clipdst", str(mask), "-clipdstlayer", MASK_LAYER]
