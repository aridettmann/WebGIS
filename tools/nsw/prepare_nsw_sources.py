"""NSW: turn the local downloads into the work GeoPackages the NSW tiles are built from (reads only; no network).

Some NSW downloads are already one GeoPackage per layer in EPSG:4326 and go straight into tools/build_tiles.py.
The rest are zipped shapefiles / file geodatabases in GDA94 or NSW Lambert, or one file per service layer with
different fields. This script writes one GeoPackage per map layer into <derived>/nsw/ (EPSG:4326, table "features",
only the fields the map shows; no personal fields):

    sepp-zoning               16 SEPP land-zoning layers merged (Planning Portal SEPP service)
    transport-corridors       SEPP Transport and Infrastructure corridors and rail protection zones merged
    strategic-ag-land         SRLUP layers: biophysical SAL, equine and viticulture clusters (+ 2 SEPP overlays)
    threatened-fish           25 DPIRD Fisheries species ranges merged (polygon ranges kept as their outlines)
    nsw-wetlands              NSW Wetlands (DCCEEW), "Non-Wetland" polygons left out
    land-soil-capability      Land and Soil Capability classes v4.6 (most limiting hazard)
    gde-high                  Probable vegetation GDEs, the "High" probability polygons of all 15 regional packs

Usage (from the repo root; paths from tools/tiles.config.json + tools/tiles.settings.local.json, roots "downloads"
and "derived"):
    python tools/nsw/prepare_nsw_sources.py              # every output that does not exist yet
    python tools/nsw/prepare_nsw_sources.py gde-high     # only these
    python tools/nsw/prepare_nsw_sources.py --replace X  # rebuild X: written to a new file first, the old one kept
                                                         # as <name>.previous.gpkg
Outputs are never overwritten silently. Preliminary prospecting information only.
"""
import argparse
import datetime as dt
import glob
import json
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))

import build_tiles as bt  # noqa: E402

D = "2026-12-03"


def roots():
    cfg = bt.load_config(bt.DEFAULT_CONFIG)
    r = cfg["settings"]["roots"]
    return Path(r["downloads"]), Path(r["derived"]) / "nsw"


def _gpd():
    import geopandas as gpd
    import pandas as pd
    return gpd, pd


def _read(path, layer=None, columns=None, where=None):
    import pyogrio
    return pyogrio.read_dataframe(str(path), layer=layer, columns=columns, where=where)


def _files(folder, pattern="*.gpkg"):
    return sorted(f for f in glob.glob(str(folder / pattern)) if not f.endswith(".done"))


def _nonempty(path):
    import pyogrio
    try:
        return pyogrio.read_info(path)["features"] > 0
    except Exception:  # an empty service layer is saved without a table
        return False


def _layer_name(path):
    """'121-land-zoning.gpkg' -> '121'; '3-salequine.gpkg' -> 'salequine'."""
    stem = Path(path).stem
    return stem.split("-", 1)[1] if "-" in stem else stem


def _pick(df, names, default=None):
    for n in names:
        if n in df.columns:
            return df[n]
    return default


def sepp_zoning(dl):
    gpd, pd = _gpd()
    parts = []
    for f in _files(dl / "nsw" / f"sepp-zoning-{D}"):
        if not _nonempty(f):
            continue
        df = _read(f)
        out = gpd.GeoDataFrame({
            "epi_name": df["EPI_NAME"], "lga": _pick(df, ["LGA_NAME"]), "zone": df["SYM_CODE"],
            "zone_class": df["LAY_CLASS"], "purpose": _pick(df, ["PURPOSE"]),
            "published": _pick(df, ["PUBLISHED_DATE"]), "service_layer": Path(f).stem.split("-")[0]},
            geometry=df.geometry, crs=df.crs)
        parts.append(out)
    return pd.concat(parts, ignore_index=True)


def transport_corridors(dl):
    gpd, pd = _gpd()
    parts = []
    for f in _files(dl / "nsw" / f"transport-infrastructure-corridors-{D}"):
        if not _nonempty(f):
            continue
        df = _read(f)
        kind = _layer_name(f).replace("-", " ")
        name = _pick(df, ["LABEL", "Label", "LAY_CLASS", "agency"])
        out = gpd.GeoDataFrame({
            "kind": kind[:1].upper() + kind[1:], "name": name if name is not None else kind,
            "epi_name": _pick(df, ["EPI_NAME", "defining_legislation"]), "layer_class": _pick(df, ["LAY_CLASS"])},
            geometry=df.geometry, crs=df.crs)
        parts.append(out)
    return pd.concat(parts, ignore_index=True)


def strategic_ag_land(dl):
    gpd, pd = _gpd()
    labels = {"salbiophysical": "Biophysical Strategic Agricultural Land", "salequine": "Critical industry cluster: equine",
              "salviticulture": "Critical industry cluster: viticulture",
              "additional-rural-village-land": "Additional rural village land",
              "future-residential-growth-area": "Future residential growth area"}
    parts = []
    for f in _files(dl / "nsw" / f"agricultural-clusters-{D}"):
        if not _nonempty(f):
            continue
        df = _read(f)
        key = _layer_name(f)
        out = gpd.GeoDataFrame({"category": labels.get(key, key), "sepp_name": df["SEPP_NAME"],
                                "feature": df["FEATURE_DESC"], "gazetted": df["GAZETTED_DATE"]},
                               geometry=df.geometry, crs=df.crs)
        parts.append(out)
    return pd.concat(parts, ignore_index=True)


def threatened_fish(dl):
    gpd, pd = _gpd()
    parts = []
    for f in _files(dl / "nsw" / f"threatened-freshwater-fish-{D}"):
        if not _nonempty(f):
            continue
        df = _read(f)
        geom = df.geometry
        if geom.geom_type.str.contains("Polygon").any():
            geom = geom.boundary  # a range drawn as an area: kept as its outline (one line layer for the map)
        geom = geom.force_2d()
        common = _layer_name(f).replace("-", " ")
        out = gpd.GeoDataFrame({"species": df["Species"], "common_name": common[:1].upper() + common[1:],
                                "stream": _pick(df, ["StreamName", "hydronamestring", "hydronames"])},
                               geometry=geom, crs=df.crs)
        parts.append(out)
    return pd.concat(parts, ignore_index=True)


def nsw_wetlands(dl):
    gpd, _ = _gpd()
    z = dl / "nsw" / f"nsw-wetlands-{D}" / "biodiversitywetlandsnsw.zip"
    df = _read(f"/vsizip/{z.as_posix()}/WetlandsNSW/Data/WetlandsNSW.shp")
    df = df[df["GROUP_"] != "Non-Wetland"]
    out = gpd.GeoDataFrame({"group": df["GROUP_"], "subgroup": df["SUBGROUP"], "name": df["NAME"],
                            "sepp14": df["SEPP14"], "hectares": df["HECTARES"].round(1),
                            "important": df["DIR_IMP_WE"], "ramsar": df["RAMSAR"]}, geometry=df.geometry, crs=df.crs)
    return out.to_crs(4326)


def land_soil_capability(dl):
    gpd, _ = _gpd()
    z = dl / "nsw" / f"land-soil-capability-{D}" / "landsoilcapability_nsw_v4_6_251010.zip"
    df = _read(f"/vsizip/{z.as_posix()}/NSW_LandSoilCapability_v4_6.gdb", layer="LSC_MstLmt_NSW_v4_6_251010")
    out = gpd.GeoDataFrame({"lsc_class": df["LSC_MstLmt"].astype(int), "lsc_name": df["LSCMstLmtN"],
                            "limitation": df["LimitnHazN"], "version": df["Version"]}, geometry=df.geometry, crs=df.crs)
    return out.to_crs(4326)


def gde_high(dl):
    import pyogrio
    gpd, pd = _gpd()
    parts = []
    for z in sorted(glob.glob(str(dl / "nsw" / f"gde-probable-vegetation-*-{D}" / "*.gdb.zip"))):
        src = f"/vsizip/{Path(z).as_posix()}"
        region = Path(z).parent.name.replace("gde-probable-vegetation-", "").replace(f"-{D}", "")
        for layer, _ in pyogrio.list_layers(src):
            t = time.time()
            df = _read(src, layer=layer, where="GDE_Probability = 'High'",
                       columns=["PCT_ID", "PCT_Name", "GDE_Type", "Veg_Structure", "GDE_Probability"])
            print(f"  {region} / {layer}: {len(df)} high-probability polygons ({time.time() - t:.0f} s)", flush=True)
            if not len(df):
                continue
            parts.append(gpd.GeoDataFrame({"pct_id": df["PCT_ID"], "pct_name": df["PCT_Name"], "gde_type": df["GDE_Type"],
                                           "structure": df["Veg_Structure"], "probability": df["GDE_Probability"],
                                           "region": region}, geometry=df.geometry, crs=df.crs).to_crs(4326))
    return pd.concat(parts, ignore_index=True)


OUTPUTS = {"sepp-zoning": sepp_zoning, "transport-corridors": transport_corridors,
           "strategic-ag-land": strategic_ag_land, "threatened-fish": threatened_fish, "nsw-wetlands": nsw_wetlands,
           "land-soil-capability": land_soil_capability, "gde-high": gde_high}


def write(df, out, replace=False):
    """Writes `df` to out (table "features"). An existing file is kept unless `replace`; then the new file is written
    beside it first and the old one becomes <name>.previous.gpkg."""
    import pyogrio
    if out.exists() and not replace:
        print(f"  {out.name} exists, kept (use --replace to rebuild it)")
        return False
    tmp = out.with_name(out.stem + ".new.gpkg")
    if tmp.exists():
        tmp.unlink()
    df = df[~df.geometry.isna() & ~df.geometry.is_empty]
    pyogrio.write_dataframe(df, str(tmp), layer="features", driver="GPKG")
    if out.exists():
        prev = out.with_name(out.stem + ".previous.gpkg")
        if prev.exists():
            prev.unlink()
        out.replace(prev)
    tmp.replace(out)
    meta = {"written": dt.datetime.now().isoformat(timespec="seconds"), "features": int(len(df)),
            "crs": "EPSG:4326", "by": "tools/nsw/prepare_nsw_sources.py"}
    out.with_suffix(".json").write_text(json.dumps(meta, indent=1), encoding="utf-8")
    return True


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("names", nargs="*", help="outputs to make (default: all): " + ", ".join(OUTPUTS))
    p.add_argument("--replace", action="store_true", help="rebuild outputs that exist (the old file is kept as .previous)")
    a = p.parse_args(argv)
    unknown = [n for n in a.names if n not in OUTPUTS]
    if unknown:
        raise SystemExit("unknown: " + ", ".join(unknown))
    dl, out_dir = roots()
    out_dir.mkdir(parents=True, exist_ok=True)
    for name in a.names or list(OUTPUTS):
        out = out_dir / f"{name}.gpkg"
        if out.exists() and not a.replace:
            print(f"[{name}] exists, kept: {out}")
            continue
        t = time.time()
        print(f"[{name}] reading ...", flush=True)
        df = OUTPUTS[name](dl)
        write(df, out, a.replace)
        print(f"[{name}] {len(df)} features -> {out} ({time.time() - t:.0f} s)", flush=True)


if __name__ == "__main__":
    main()
