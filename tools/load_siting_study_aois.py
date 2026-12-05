"""Load the Automated Siting Study's sites as AOIs into the study's own AOI store (owner, 5 Dec 2026: "I want all the
AOIs in the AOI view with all of the layers, so I could see the Brolga and grid and airport and all this in the all
AOIs section").

The AOIs go through the app's own API (POST /api/aois with "state": "auto", then the turbines), so the engine works
out the land, the layout's problems and every section exactly as for an AOI made by hand. The server puts an "auto"
AOI in the study's store (private-states.json "aoiStore"), never in the shared folder; this script checks that after
the first AOI and stops if it is not so.

    Design search (non-overlapping)  the 16 farms, "DS 01 <name hint>" … by rank in the set
    Design search (trade-off)        the rest of the 41-site trade-off set, numbered on after them by rank
    Site Finder v6                   the 13 run-2 AOIs, COPIED from the v6 scratch store (already in app format)
    Site Finder v5                   the 25 sites, built from the v5 bundle ("SF5 01 …")

Design-search AOIs carry each design's saved full-rules settings (turbine, wind, setbacks, the rules it was laid out
with) and its full-rules turbines and keep-outs. They were laid out with physical wetlands only, so under the app's
rules some show Brolga breeding-wetland problems: that is expected and left visible.

It only reads the site-finder and design-search folders. Run it against a server on this computer whose
private-states.json names the study's store (e.g. the scratch copy):

    python tools/load_siting_study_aois.py --server http://127.0.0.1:8813 [--only ds|sf6|sf5] [--limit N]
"""

import argparse
import json
import math
import shutil
import sys
import urllib.error
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parent
sys.path.insert(0, str(HERE))

STATE = "auto"
DESIGN = Path("E:/WebGIS-data/site-finder-design/04 Design_search_SW_Vic_2026-12-05/data")
CONFIRMED = Path("E:/WebGIS-data/site-finder-design/data/work/design-search/confirmed")
SF6_STORE = Path("E:/WebGIS-data/site-finder/data/webgis-store/shared/aois")
SF5 = Path("E:/WebGIS-data/site-finder/04 Site_Finder_statewide_2026-12-01_v5/data/Site Finder candidates v5.gpkg")
DEFAULT_STORE = Path("E:/WebGIS-data/private/siting-study/store")

GROUPS = {"portfolio": ("Design search (non-overlapping)", 1), "tradeoff": ("Design search (trade-off)", 2),
          "sf6": ("Site Finder v6", 3), "sf5": ("Site Finder v5", 4)}


class Api:
    def __init__(self, base):
        if not base.startswith(("http://127.0.0.1:", "http://localhost:")):
            raise SystemExit("only a server on this computer (127.0.0.1) can see the study's AOIs")
        self.base = base.rstrip("/")

    def call(self, method, path, body=None):
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(self.base + path, data=data, method=method, headers={"content-type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=600) as r:
                return json.loads(r.read() or b"null")
        except urllib.error.HTTPError as e:
            raise RuntimeError(f"{method} {path} -> {e.code}: {e.read()!r}") from None


def study_store(api, shared_hint=None):
    """The study state must be served with AOIs (its own store); returns the store's aois folder from the entry."""
    states = api.call("GET", "/api/states")["states"]
    mine = next((s for s in states if s["id"] == STATE and s.get("private")), None)
    if not mine or not (mine.get("info") or {}).get("aois"):
        raise SystemExit(f'the server has no private "{STATE}" state with an AOI store (private-states.json "aoiStore")')
    return mine


def check_private(store_aois, aoi_id):
    """Stop at once if an AOI did not land in the study's store."""
    if not (Path(store_aois) / aoi_id / "aoi.json").exists():
        raise SystemExit(f"{aoi_id} is not in {store_aois}: stopping (the server did not use the study's store)")


def _num(v):
    try:
        f = float(v)
        return None if math.isnan(f) else f
    except (TypeError, ValueError):
        return None


def design_sites():
    """The 16 non-overlapping farms by rank, then the rest of the trade-off set by rank: (group, number, name, id)."""
    import pandas as pd
    port = pd.read_csv(DESIGN / "Non-overlapping set.csv").sort_values("rank")
    trade = pd.read_csv(DESIGN / "Trade-off set.csv")
    trade = trade[~trade["id"].isin(port["id"])].sort_values("rank", na_position="last")
    out, n = [], 0
    for group, df in (("portfolio", port), ("tradeoff", trade)):
        for _, r in df.iterrows():
            n += 1
            out.append((group, n, f"DS {n:02d} {str(r['name_hint']).strip()}".strip(), r["id"]))
    return out


def design_file(sid):
    """A design's saved result: confirmed/<id>.json, or mixed-wind/<id>.json for a wind-direction variant (…-WD240)."""
    for folder in (CONFIRMED, CONFIRMED.parent / "mixed-wind"):
        if (folder / f"{sid}.json").exists():
            return folder / f"{sid}.json"
    raise FileNotFoundError(f"no saved design for {sid}")


def turbine_rows(turbines):
    return [{"id": t["id"], "lon": round(float(t["lon"]), 7), "lat": round(float(t["lat"]), 7), "kept": bool(t.get("kept", False))}
            for t in turbines]


def load_design(api, store_aois, group, name, sid, existing):
    if name in existing:
        print("exists, skipped:", name)
        return None
    d = json.loads(design_file(sid).read_text(encoding="utf-8"))
    full = d["full"]
    s = full["settings"]
    created = api.call("POST", "/api/aois", {
        "name": name, "state": STATE, "label": "Design search: confirmed design",
        "pieces": [{"kind": "property", "pfi": str(p)} for p in d["pfis"]],
        "settings": {k: s[k] for k in ("gapJoinM", "setbacks") if k in s}})
    aid, vid, ver = ids_of(created)
    check_private(store_aois, aid)
    body = {"basedOn": ver, "turbines": turbine_rows(full["turbines"]),
            "settings": {k: s[k] for k in ("turbine", "wind", "rules") if k in s},
            "label": "Design search: full-rules layout"}
    # Keep-out ids are lowercase in the app ("sf-0"); any the app cannot read are left out (said so), never the turbines.
    keep = [{"id": str(k["id"]).lower(), "geometry": k["geometry"], **({"note": k["note"]} if k.get("note") else {})}
            for k in full.get("keepOuts") or []]
    saved = None
    for _ in range(3):
        try:
            saved = api.call("POST", f"/api/aois/{aid}/variations/{vid}/turbines", {**body, "keepOuts": keep})
            break
        except RuntimeError as e:
            text = str(e)
            bad = set(json.loads(text[text.index("b'") + 2:-1].encode().decode("unicode_escape")).get("error", {}).get("ids", []))                 if '"ids"' in text and text.endswith("'") else set()
            if not bad:
                raise
            print(f"  {len(bad)} keep-out(s) the app cannot read, left out")
            keep = [k for k in keep if k["id"] not in bad]
    if saved is None:
        saved = api.call("POST", f"/api/aois/{aid}/variations/{vid}/turbines", body)
    set_group(api, aid, group)
    print(f"{name}: {aid} {len(d['pfis'])} properties, {len(full['turbines'])} turbines -> version {saved.get('version')}")
    return aid


def ids_of(created):
    aoi = created.get("aoi") if isinstance(created.get("aoi"), dict) else created
    aid = aoi.get("id") or created.get("id")
    vid = aoi.get("activeVariationId") or created.get("variationId")
    v = created.get("version")
    ver = v.get("version") if isinstance(v, dict) else (v or 1)
    return aid, vid, ver


def set_group(api, aid, group):
    name, order = GROUPS[group]
    api.call("PATCH", f"/api/aois/{aid}", {"group": name, "groupOrder": order})


def copy_sf6(store_aois, existing_ids, only_names=None):
    """The 13 run-2 AOIs, copied folder by folder from the v6 scratch store (read only there) into the study's store."""
    name, order = GROUPS["sf6"]
    n = 0
    for src in sorted(SF6_STORE.iterdir()):
        aoi = json.loads((src / "aoi.json").read_text(encoding="utf-8"))
        if aoi["id"] in existing_ids:
            print("exists, skipped:", aoi["name"])
            continue
        dst = Path(store_aois) / src.name
        shutil.copytree(src, dst)
        aoi.update(state=STATE, group=name, groupOrder=order)
        (dst / "aoi.json").write_text(json.dumps(aoi, indent=2, ensure_ascii=False), encoding="utf-8")
        n += 1
        print(f"{aoi['name']}: {aoi['id']} copied")
    return n


def load_sf5(api, store_aois, existing, limit=None):
    import geopandas as gpd
    sites = gpd.read_file(SF5, layer="candidate_aois").sort_values("rank")
    turbines = gpd.read_file(SF5, layer="preliminary_turbines").to_crs(7844)
    n = 0
    for _, r in sites.iterrows():
        if limit and n >= limit:
            break
        name = f"SF5 {int(r['rank']):02d} {str(r['name_hint']).strip()}".strip()
        if name in existing:
            print("exists, skipped:", name)
            continue
        created = api.call("POST", "/api/aois", {
            "name": name, "state": STATE, "label": "Site Finder v5 site",
            "pieces": [{"kind": "property", "pfi": p.strip()} for p in str(r["pfis"]).split(",") if p.strip()],
            "settings": {"setbacks": {"internalM": 1000, "externalM": 2000}}})
        aid, vid, ver = ids_of(created)
        check_private(store_aois, aid)
        tt = turbines[turbines["id"] == r["id"]]
        rows = [{"id": f"T{i:03d}", "lon": round(g.x, 7), "lat": round(g.y, 7), "kept": False} for i, g in enumerate(tt.geometry, 1)]
        wind = _num(r.get("wind_from_deg"))
        settings = {"rules": {"airports": {"on": True, "m": 3000}}, **({"wind": {"fromDeg": wind, "source": "manual"}} if wind is not None else {})}
        saved = api.call("POST", f"/api/aois/{aid}/variations/{vid}/turbines",
                         {"basedOn": ver, "turbines": rows, "settings": settings, "label": "Site Finder v5 preliminary layout"})
        set_group(api, aid, "sf5")
        print(f"{name}: {aid} {len(rows)} turbines -> version {saved.get('version')}")
        n += 1
    return n


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--server", default="http://127.0.0.1:8813")
    ap.add_argument("--store", default=str(DEFAULT_STORE), help="the study's AOI store (private-states.json aoiStore)")
    ap.add_argument("--only", choices=["ds", "sf6", "sf5"], action="append")
    ap.add_argument("--limit", type=int, default=0, help="at most this many design-search / SF5 AOIs (a trial)")
    a = ap.parse_args()
    store = Path(a.store).resolve()
    if store == REPO or REPO in store.parents:
        raise SystemExit("the study's store must be outside the repo")
    aois_dir = store / "aois"
    aois_dir.mkdir(parents=True, exist_ok=True)
    api = Api(a.server)
    study_store(api)
    listed = api.call("GET", f"/api/aois?state={STATE}")["aois"]
    existing = {x["name"] for x in listed}
    only = set(a.only or ["ds", "sf6", "sf5"])
    if "ds" in only:
        for i, (group, _n, name, sid) in enumerate(design_sites()):
            if a.limit and i >= a.limit:
                break
            load_design(api, aois_dir, group, name, sid, existing)
    if "sf6" in only:
        copy_sf6(aois_dir, {x["id"] for x in listed})
    if "sf5" in only:
        load_sf5(api, aois_dir, existing, a.limit or None)
    final = api.call("GET", f"/api/aois?state={STATE}")["aois"]
    counts = {}
    for x in final:
        counts[x.get("group") or "(none)"] = counts.get(x.get("group") or "(none)", 0) + 1
    print("AOIs in the study:", json.dumps(counts))


if __name__ == "__main__":
    main()
