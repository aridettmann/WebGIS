"""Build the private "Automated Siting Study" state (owner, 5 Dec 2026: "in the app can you show me all the finds but
in a section that only I can see").

A study testing whether wind farm AOIs can be found algorithmically rather than by eye: the design search in
south-west Victoria and the Site Finder v6 and v5 statewide runs, shown as one extra card on the start page of the
home PC's Web GIS and nowhere else.

Everything this script writes goes OUTSIDE the repo (default E:/WebGIS-data/private/siting-study/):
    data/siting-study.gpkg     the display copies (no PFIs, no owner names or groups, no landowner estimates)
    tiles/*.pmtiles            the tiles (tools/build_tiles.py, same engine and settings as the other states)
    catalog/layers.json        the catalogue (the server adds every Victorian layer, reused from the main tiles folder)
    store/aois/                the study's own AOI store (tools/load_siting_study_aois.py)
    catalog/glossary.json      what each layer is
    private-state.json         the entry the server reads (copied to <localDataDir>/private-states.json by --register)
The code is in git; the data never is. The server shows the card only when <localDataDir>/private-states.json exists
(app/server/src/privateStates.ts), and only to this computer.

It only reads the site-finder and design-search folders. The engine's land and rule indexes are not touched.

    python tools/build_siting_study.py                       # build everything into the private folder
    python tools/build_siting_study.py --register DIR        # also write DIR/private-states.json (DIR = localDataDir)
"""

import argparse
import datetime as dt
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parent
sys.path.insert(0, str(HERE))

import build_tiles as bt  # noqa: E402

STATE_ID = "auto"
NAME = "Automated Siting Study"
BLURB = ("A study testing whether wind farm AOIs can be found algorithmically rather than by eye "
         "(Site Finder v5, v6 and design search). Visible on this PC only.")
DEFAULT_ROOT = Path("E:/WebGIS-data/private/siting-study")
DESIGN = Path("E:/WebGIS-data/site-finder-design/04 Design_search_SW_Vic_2026-12-05/data")
SF6 = Path("E:/WebGIS-data/site-finder/04 Site_Finder_statewide_2026-12-05_v6/data/Site Finder candidates v6.gpkg")
SF5 = Path("E:/WebGIS-data/site-finder/04 Site_Finder_statewide_2026-12-01_v5/data/Site Finder candidates v5.gpkg")

# Never copied into the display data: property ids, owner names or groups, landowner estimates.
PRIVATE_FIELDS = {"pfi", "pfis", "owner_groups", "landowners_est", "owners", "owner", "owner_names"}

# Victorian context layers reused from the main tiles folder (not copied): their catalogue entries get base "vic".
CONTEXT = ["state-border", "transmission-lines", "energy-projects", "wind-turbines"]

SITE_FIELDS = [
    {"field": "rank", "label": "Rank"},
    {"field": "name_hint", "label": "Name hint"},
    {"field": "mw_screen", "label": "MW (screening)"},
    {"field": "mw_full", "label": "MW (full rules)"},
    {"field": "turbines_screen", "label": "Turbines (screening)"},
    {"field": "turbines_full", "label": "Turbines (full rules)"},
    {"field": "wind_ms", "label": "Wind at 150 m (m/s)"},
    {"field": "grid_to", "label": "Grid: connects to"},
    {"field": "grid_kv", "label": "Grid (kV)"},
    {"field": "grid_km", "label": "Grid distance (km)"},
    {"field": "coe_adj", "label": "Adjusted cost of energy ($/MWh)"},
    {"field": "flags", "label": "To review"},
    {"field": "verdict", "label": "Verdict"},
    {"field": "site_id", "label": "Id"},
]
TURBINE_FIELDS = [
    {"field": "rank", "label": "Site rank"},
    {"field": "name_hint", "label": "Site name hint"},
    {"field": "turbine_id", "label": "Turbine"},
    {"field": "rated_mw", "label": "Turbine MW"},
    {"field": "layout", "label": "Layout"},
    {"field": "site_id", "label": "Site id"},
]


def check_outside_repo(root):
    root = Path(root).resolve()
    if root == REPO or REPO in root.parents:
        raise SystemExit(f"{root} is inside the repo: the siting study's data must never go into git")
    return root


def _r(v, n=1):
    try:
        return None if v is None or v != v else round(float(v), n)
    except (TypeError, ValueError):
        return None


def _clean(df):
    """Drop every private field (whatever the source called it)."""
    return df.drop(columns=[c for c in df.columns if c.lower() in PRIVATE_FIELDS], errors="ignore")


def site_rows(df, *, screen_mw, full_mw, screen_t, full_t, wind, grid_to, grid_kv, grid_km, coe):
    """One site table in the shared field names the popups use."""
    import geopandas as gpd
    get = lambda c: df[c] if c and c in df.columns else None  # noqa: E731
    out = gpd.GeoDataFrame({
        "rank": df["rank"].astype("Int64"),
        "site_id": df["id"].astype(str),
        "name_hint": df["name_hint"].astype(str) if "name_hint" in df.columns else None,
        "mw_screen": [_r(v) for v in get(screen_mw)] if get(screen_mw) is not None else None,
        "mw_full": [_r(v) for v in get(full_mw)] if get(full_mw) is not None else None,
        "turbines_screen": get(screen_t).astype("Int64") if get(screen_t) is not None else None,
        "turbines_full": get(full_t).astype("Int64") if get(full_t) is not None else None,
        "wind_ms": [_r(v, 2) for v in get(wind)] if get(wind) is not None else None,
        "grid_to": get(grid_to).astype(str) if get(grid_to) is not None else None,
        "grid_kv": get(grid_kv).astype("Int64") if get(grid_kv) is not None else None,
        "grid_km": [_r(v) for v in get(grid_km)] if get(grid_km) is not None else None,
        "coe_adj": [_r(v) for v in get(coe)] if get(coe) is not None else None,
        "flags": get("flags").fillna("").astype(str) if get("flags") is not None else None,
        "verdict": get("verdict").fillna("").astype(str) if get("verdict") is not None else None,
    }, geometry=df.geometry.values, crs=df.crs)
    return out.dropna(axis=1, how="all")


def make_data(gpkg, design=DESIGN, sf6=SF6, sf5=SF5):
    """The display copies, one table per layer, in EPSG:4326. Returns {table: feature count}."""
    import geopandas as gpd
    import pandas as pd
    import pyogrio

    gpkg = Path(gpkg)
    gpkg.parent.mkdir(parents=True, exist_ok=True)
    if gpkg.exists():
        gpkg.unlink()
    counts = {}

    def write(name, df):
        df = _clean(df).to_crs("EPSG:4326")
        assert not ({c.lower() for c in df.columns} & PRIVATE_FIELDS), name
        pyogrio.write_dataframe(df, gpkg, layer=name, driver="GPKG")
        counts[name] = len(df)

    # --- Design search, south-west Victoria
    designs = gpkg_read(design / "Confirmed wind designs.gpkg", "design_boundaries").drop_duplicates("design_id")
    ranked = pd.read_csv(design / "Ranked designs.csv")
    sets = {"portfolio": pd.read_csv(design / "Non-overlapping set.csv")["id"]}
    joined = designs[["design_id", "geometry"]].merge(_clean(ranked), left_on="design_id", right_on="id", how="inner")
    joined = gpd.GeoDataFrame(joined, geometry="geometry", crs=designs.crs)
    kw = dict(screen_mw="mw_layout", full_mw="mw_full", screen_t="turbines", full_t="turbines_full", wind="full_ws150_ms",
              grid_to="full_grid_to", grid_kv="full_grid_kv", grid_km="full_grid_km", coe="full_coe_adj_per_mwh")
    ranked_sites = site_rows(joined, **kw).sort_values("rank")
    write("ds_ranked", ranked_sites)
    # The trade-off set from its own table: one of its 41 (a wind-direction variant) is not in the ranked list.
    trade = designs[["design_id", "geometry"]].merge(_clean(pd.read_csv(design / "Trade-off set.csv")),
                                                     left_on="design_id", right_on="id", how="inner")
    write("ds_tradeoff", site_rows(gpd.GeoDataFrame(trade, geometry="geometry", crs=designs.crs), **kw).sort_values("rank"))
    portfolio = ranked_sites[ranked_sites["site_id"].isin(sets["portfolio"])]
    write("ds_portfolio", portfolio)
    turbines = gpkg_read(design / "Confirmed wind designs.gpkg", "full_turbines")
    turbines = turbines[turbines["design_id"].isin(portfolio["site_id"])]
    names = portfolio.set_index("site_id")[["rank", "name_hint"]]
    t = gpd.GeoDataFrame({"site_id": turbines["design_id"].astype(str).values,
                          "rank": names.loc[turbines["design_id"], "rank"].values,
                          "name_hint": names.loc[turbines["design_id"], "name_hint"].values,
                          "turbine_id": turbines["turbine_id"].astype(str).values,
                          "rated_mw": [_r(v) for v in turbines["rated_mw"]],
                          "layout": "Full rules"}, geometry=turbines.geometry.values, crs=turbines.crs)
    write("ds_portfolio_turbines", t)
    freq = pyogrio.read_dataframe(design / "Property design frequency.gpkg", layer="property_frequency",
                                  columns=["good_designs"], where="good_designs > 0")
    write("ds_frequency", freq[["good_designs", "geometry"]])

    # --- Site Finder v6 (run 2)
    sites6 = gpkg_read(sf6, "candidate_aois")
    s6 = site_rows(sites6, screen_mw="mw_layout", full_mw="mw_full", screen_t="turbines", full_t="turbines_full",
                   wind="full_ws150_ms", grid_to="full_grid_to", grid_kv="full_grid_kv", grid_km="full_grid_km",
                   coe="full_coe_adj_per_mwh").sort_values("rank")
    write("sf6_sites", s6)
    write("sf6_turbines", turbines_of(gpkg_read(sf6, "full_default_turbines"), s6, "Full rules (default)"))

    # --- Site Finder v5
    sites5 = gpkg_read(sf5, "candidate_aois")
    s5 = site_rows(sites5, screen_mw="mw_layout", full_mw=None, screen_t="turbines", full_t=None, wind="ws150_ms",
                   grid_to="grid_to", grid_kv=None, grid_km="grid_km", coe="coe_adj_per_mwh").sort_values("rank")
    write("sf5_sites", s5)
    write("sf5_turbines", turbines_of(gpkg_read(sf5, "preliminary_turbines"), s5, "Preliminary"))
    return counts


def gpkg_read(path, layer):
    import pyogrio
    return pyogrio.read_dataframe(path, layer=layer)


def turbines_of(turbines, sites, layout):
    import geopandas as gpd
    names = sites.set_index("site_id")[["rank", "name_hint"]]
    ids = turbines["id"].astype(str)
    keep = ids.isin(names.index)
    turbines, ids = turbines[keep], ids[keep]
    return gpd.GeoDataFrame({"site_id": ids.values, "rank": names.loc[ids, "rank"].values,
                             "name_hint": names.loc[ids, "name_hint"].values,
                             "turbine_id": turbines["turbine"].astype(str).values,
                             "layout": layout}, geometry=turbines.geometry.values, crs=turbines.crs)


GROUPS = [  # above every Victorian group (the server adds those after these; lower order = higher in the list)
    {"id": "design-search", "name": "Design search — south-west Victoria", "parent": None, "order": -30},
    {"id": "sf6", "name": "Site Finder v6 (run 2)", "parent": None, "order": -20},
    {"id": "sf5", "name": "Site Finder v5", "parent": None, "order": -10},
]


def _site_layer(lid, table, name, group, order, color, visible, notes, fill=0.22, width=2.5, z=(5, 14)):
    return {"id": lid, "source": {"root": "siting", "path": "siting-study.gpkg", "layer": table},
            "minzoom": z[0], "maxzoom": z[1],
            "catalog": {"name": name, "group": group, "order": order, "kind": "fill", "defaultVisible": visible,
                        "style": {"color": color, "outlineWidth": width, "fillOpacity": fill},
                        "identify": SITE_FIELDS, "attribution": "Automated siting study (private)", "notes": notes}}


def _turbine_layer(lid, table, name, group, order, color, visible, notes):
    return {"id": lid, "source": {"root": "siting", "path": "siting-study.gpkg", "layer": table},
            "minzoom": 8, "maxzoom": 14,
            "catalog": {"name": name, "group": group, "order": order, "kind": "circle", "defaultVisible": visible,
                        "style": {"color": "#ffffff", "outline": color, "radius": 3.5},
                        "identify": TURBINE_FIELDS, "attribution": "Automated siting study (private)", "notes": notes}}


def layers():
    return [
        _site_layer("ds-portfolio", "ds_portfolio", "16-farm non-overlapping set", "design-search", 1, "#ff7a00", True,
                    "The 16 designs that do not overlap one another, chosen from the ranked designs. Boundaries; "
                    "the full-rules turbines are the layer below.", fill=0.25, width=3),
        _turbine_layer("ds-portfolio-turbines", "ds_portfolio_turbines", "16-farm set: turbines (full rules)",
                       "design-search", 2, "#b34700", True, "Full-rules turbine layout of each of the 16 designs."),
        _site_layer("ds-tradeoff", "ds_tradeoff", "41-site trade-off set", "design-search", 3, "#9b5de5", False,
                    "The designs on the trade-off (Pareto) front between size, wind, grid and cost.", fill=0.12),
        _site_layer("ds-ranked", "ds_ranked", "All ranked designs (151 passed)", "design-search", 4, "#4cc9f0", False,
                    "Every design that passed the checks, by rank. They overlap: one property can be in many.",
                    fill=0.06, width=1.5),
        {"id": "ds-frequency", "source": {"root": "siting", "path": "siting-study.gpkg", "layer": "ds_frequency"},
         "minzoom": 7, "maxzoom": 14,
         "catalog": {"name": "Property design frequency", "group": "design-search", "order": 6, "kind": "fill",
                     "defaultVisible": False,
                     "style": {"color": "#fd8d3c", "outlineWidth": 0.5, "fillOpacity": 0.6,
                               "ramp": {"field": "good_designs", "type": "step",
                                        "stops": [[1, "#fff5eb"], [2, "#fdd0a2"], [4, "#fdae6b"], [7, "#fd8d3c"],
                                                  [11, "#e6550d"], [16, "#a63603"]]}},
                     "identify": [{"field": "good_designs", "label": "Good designs using this property"}],
                     "attribution": "Automated siting study (private)",
                     "notes": "How many good designs use each property (heat map). Properties in no design are left out."}},
        _site_layer("sf6-sites", "sf6_sites", "Site Finder v6: 13 sites", "sf6", 1, "#e63946", False,
                    "Site Finder v6, statewide, run 2 (5 Dec 2026)."),
        _turbine_layer("sf6-turbines", "sf6_turbines", "Site Finder v6: turbines (full rules)", "sf6", 2, "#a4161a",
                       False, "Default full-rules turbine layout of each v6 site."),
        _site_layer("sf5-sites", "sf5_sites", "Site Finder v5: 25 sites", "sf5", 1, "#2a9d8f", False,
                    "Site Finder v5, statewide (1 Dec 2026). Screening layout only (no full-rules run)."),
        _turbine_layer("sf5-turbines", "sf5_turbines", "Site Finder v5: turbines (preliminary)", "sf5", 2, "#1d6f65",
                       False, "Preliminary turbine layout of each v5 site."),
    ]

# The borderline designs: the release's "Borderline designs.csv" has no rows, so the catalogue lists it as planned.
BORDERLINE = {"id": "ds-borderline", "name": "Borderline designs (none in this run)", "group": "design-search",
              "order": 5, "kind": "fill", "source": {"type": "pmtiles", "file": "ds-borderline.pmtiles",
                                                      "sourceLayer": "ds-borderline"},
              "notes": "The design search's borderline list is empty in the 5 Dec 2026 release, so there is nothing to show."}


def tiles_config(root):
    base = bt.with_local_settings(bt.load_config(bt.DEFAULT_CONFIG))["settings"]
    settings = {**base, "out_dir": str(root / "tiles"), "work_dir": str(root / "work"),
                "roots": {"siting": str(root / "data")}}
    return {"settings": settings, "groups": GROUPS, "layers": layers(), "rasters": [], "planned": [BORDERLINE],
            "catalog_path": str(root / "catalog" / "layers.json")}


def add_context(catalog_path, vic_catalog=REPO / "catalog" / "layers.json"):
    """Victorian context layers, reused from the main tiles folder: their entries with source base "vic"."""
    cat = json.loads(Path(catalog_path).read_text(encoding="utf-8"))
    vic = {l["id"]: l for l in json.loads(Path(vic_catalog).read_text(encoding="utf-8"))["layers"]}
    cat["layers"] = [l for l in cat["layers"] if l.get("group") != "context" and l["id"] not in CONTEXT]
    for i, lid in enumerate(CONTEXT):
        if lid not in vic:
            continue
        entry = json.loads(json.dumps(vic[lid]))
        entry["source"]["base"] = "vic"
        # The state border stays at the root (drawn on top, as in every state); the rest go in their own group.
        entry["group"] = None if lid == "state-border" else "context"
        entry["order"] = 0 if lid == "state-border" else i
        cat["layers"].append(entry)
    Path(catalog_path).write_text(json.dumps(cat, indent=2, ensure_ascii=False), encoding="utf-8")
    return cat


def write_glossary(root, cat, vic_glossary=REPO / "catalog" / "glossary.json"):
    vic = {r["id"]: r for r in json.loads(Path(vic_glossary).read_text(encoding="utf-8")).get("layers", [])}
    today = dt.date.today().isoformat()
    records = []
    for l in cat["layers"]:
        if l["id"] in vic and l.get("source", {}).get("base") == "vic":
            records.append(vic[l["id"]])
            continue
        records.append({
            "id": l["id"], "name": l["name"], "group": l.get("group") or "", "what": l.get("notes", ""),
            "kind": {"fill": "Polygon", "circle": "Point", "line": "Line"}.get(l["kind"], l["kind"]),
            "coverage": "Victoria (south-west for the design search)", "count": None, "cells": None,
            "bytes": l.get("fileBytes"), "crs": "EPSG:7855 (source); tiles EPSG:3857",
            "publisher": "Automated siting study (own work)", "dataset": "site-finder / design-search",
            "obtained": "Built on the home PC", "obtainedDate": today, "sourceFile": "", "sourceFileDate": None,
            "dataDate": "2026-12-05", "dataDateFrom": None, "builtDate": today, "rating": "Current",
            "ratingReason": "made this week", "nature": "Algorithm output (screening)",
            "rely": "Screening only: check every site by eye before acting on it.", "landRules": [], "sections": [],
            "display": "", "updates": "When the study is rerun", "refresh": "python tools/build_siting_study.py",
            "licence": "Private (not shared)", "credit": None,
            "notRecorded": ["Property ids, owner names and landowner estimates are left out on purpose."]})
    glossary = {"version": 1, "generated": dt.datetime.now().isoformat(timespec="seconds"),
                "note": "Private to this PC. Algorithm output for screening only.", "state": NAME, "layers": records}
    (root / "catalog" / "glossary.json").write_text(json.dumps(glossary, indent=2, ensure_ascii=False), encoding="utf-8")


def state_entry(root, cat):
    """The private-states.json entry: files, and what the start page needs (server privateStates.ts)."""
    vic = next(s for s in json.loads((REPO / "catalog" / "states.json").read_text(encoding="utf-8"))["states"]
               if s["id"] == "vic")
    boxes = [l["bounds"] for l in cat["layers"] if l.get("bounds") and l.get("source", {}).get("base") != "vic"]
    w, s, e, n = (min(b[0] for b in boxes), min(b[1] for b in boxes), max(b[2] for b in boxes), max(b[3] for b in boxes)) \
        if boxes else (140.96, -39.2, 149.98, -33.98)
    return {"id": STATE_ID,
            "catalogPath": (root / "catalog" / "layers.json").as_posix(),
            "glossaryPath": (root / "catalog" / "glossary.json").as_posix(),
            "tilesDir": (root / "tiles").as_posix(),
            # The study's own AOI store (tools/load_siting_study_aois.py): never the shared folder.
            "aoiStore": (root / "store").as_posix(),
            # Every Victorian layer too (the server adds them), so the AOI view's sections find what they draw.
            "withVictoria": True,
            "info": {"name": NAME, "short": "STUDY", "blurb": BLURB,
                     "bounds": [[round(w, 3), round(s, 3)], [round(e, 3), round(n, 3)]],
                     "centre": [round((w + e) / 2, 3), round((s + n) / 2, 3)],
                     "defaultCrs": vic["defaultCrs"], "addressSearch": True, "basemaps": vic["basemaps"],
                     # AOIs like Victoria's: every section (the server turns them on only with the store above).
                     "aois": True, "sections": "all",
                     "outline": vic["outline"],
                     # The home map: the 16-farm set and the context layers (not the usual grid-only selection).
                     "homeLayers": ["ds-portfolio", "ds-portfolio-turbines", *CONTEXT]}}


def register(local_data_dir, entry):
    """Writes (or updates) <localDataDir>/private-states.json with this entry."""
    path = Path(local_data_dir) / "private-states.json"
    check_outside_repo(path.parent)
    data = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {"states": []}
    data["states"] = [s for s in data.get("states", []) if s.get("id") != entry["id"]] + [entry]
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"registered: {path}")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--root", default=str(DEFAULT_ROOT), help="private folder (outside the repo)")
    ap.add_argument("--register", action="append", default=[], metavar="DIR",
                    help="a localDataDir to write private-states.json into (repeatable)")
    ap.add_argument("--skip-data", action="store_true", help="reuse data/siting-study.gpkg")
    ap.add_argument("--force", action="store_true", help="rebuild tiles even if up to date")
    a = ap.parse_args()
    root = check_outside_repo(a.root)
    if not a.skip_data:
        counts = make_data(root / "data" / "siting-study.gpkg")
        print("data:", json.dumps(counts))
    cfg = tiles_config(root)
    (root / "tiles.config.json").write_text(json.dumps(cfg, indent=2, ensure_ascii=False), encoding="utf-8")
    failed = [l["id"] for l in cfg["layers"]
              if (r := bt.build_layer(cfg, l, force=a.force)) and r["status"] != "ok"]
    bt.write_catalog(cfg)
    # The Victorian layers are not copied in: the server adds them all ("withVictoria"), always up to date.
    cat = json.loads(Path(cfg["catalog_path"]).read_text(encoding="utf-8"))
    write_glossary(root, cat)
    entry = state_entry(root, cat)
    (root / "private-state.json").write_text(json.dumps({"states": [entry]}, indent=2, ensure_ascii=False),
                                             encoding="utf-8")
    for d in a.register:
        register(d, entry)
    if failed:
        sys.exit("failed: " + ", ".join(failed))


if __name__ == "__main__":
    main()
