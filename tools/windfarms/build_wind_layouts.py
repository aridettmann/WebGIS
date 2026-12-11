"""Wind farm layouts from planning documents and official maps, every state (11 Dec 2026).

Builds three layers per state map (and one Australia-wide set) from derived/wind-farm-layouts/wind-farm-layouts.gpkg,
then adds or replaces only those entries in each catalogue and glossary; every other entry is left as it is.

    <web-gis-data>/.venv/Scripts/python.exe tools/windfarms/build_wind_layouts.py tiles      # tiles only
    ... build_wind_layouts.py catalogue                                                       # entries only
    ... build_wind_layouts.py remove                                                          # take the entries out again

Internal prospecting data: positions are traced or read from third-party documents. Don't publish the source documents.
"""
import datetime as dt
import json
import sys
from pathlib import Path

TOOLS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(TOOLS))
import build_tiles as bt  # noqa: E402

REPO = TOOLS.parent
DATA = "wind-farm-layouts/wind-farm-layouts.gpkg"
STATES = ["vic", "qld", "nsw", "sa", "wa", "aus"]
GROUP = "infrastructure-energy-generation"
CREDIT = ("Planning documents; NSW Spatial Services lots and Queensland DCDB (CC BY 4.0); EPBC referrals, DCCEEW (CC BY); "
          "State of Victoria (CC BY 4.0); OpenStreetMap contributors (ODbL)")
NOTE = "Preliminary prospecting information, not survey grade. Click a farm for its source and what to watch out for."

CHECKS = [("Checked", "Checked", "#22d3a6", "#0f9f7a"), ("Nothing to check against", "Nothing to check against", "#60a5fa", "#2563eb"),
          ("Needs a look", "Needs a look", "#fb923c", "#ea580c"), ("Investigation area", "Investigation area only", "#94a3b8", "#64748b")]
# How sure each turbine position is, in three words for the map; the full wording stays in the popup's details.
POS = [("Built", "Built", "#ffffff"), ("Planned", "Planned", "#22d3a6"), ("Planned, approximate", "Planned, approximate position", "#fb923c")]
STATUS = ("CASE WHEN position LIKE 'Built%' THEN 'Built' WHEN position = 'Planned: read from a map' THEN 'Planned, approximate' ELSE 'Planned' END")
PARTS = [("Access track", "#eab308"), ("Cable", "#f472b6"), ("Power line", "#a78bfa"), ("Substation", "#ef4444"), ("Battery", "#22c55e"), ("Compound", "#94a3b8"), ("Met mast", "#38bdf8"), ("Other", "#d1d5db")]


def layers_for(state, present):
    where = "" if state == "aus" else f" WHERE state = '{state.upper()}'"
    src = lambda layer: {"root": "derived", "path": DATA, "layer": layer}
    out = [{
        "id": "wind-farm-layout-turbines", "source": src("turbines"), "geometry_type": "POINT", "minzoom": 3 if state == "aus" else 6, "maxzoom": 14,
        "sql": "SELECT farm, turbine_id, " + STATUS + " AS status, position, source, layout_date, state, geom FROM {table}" + where,
        "catalog": {"name": "Wind farm turbines", "group": GROUP, "order": 0.2, "kind": "circle",
                    "defaultVisible": False, "defaultOpacity": 1.0,
                    "style": {"color": "#22d3a6", "outline": "#111827", "outlineWidth": 1.2, "radius": 4, "symbol": "turbine",
                              "categories": {"field": "status", "values": [{"value": v, "label": l, "color": c} for v, l, c in POS if v in present["pos"]]}},
                    "popupTitle": "farm", "popup": [{"field": "turbine_id", "label": "Turbine"}, {"field": "status", "label": "Status"}],
                    "identify": [{"field": f, "label": l} for f, l in [("farm", "Wind farm"), ("turbine_id", "Turbine"), ("status", "Status"), ("position", "Position from"), ("source", "Source"), ("layout_date", "Date")]],
                    "attribution": CREDIT, "notes": NOTE}}, {
        "id": "wind-farm-layout-boundaries", "source": src("boundaries"), "minzoom": 3 if state == "aus" else 4, "maxzoom": 14,
        "sql": "SELECT farm, owner, owner_note, owner_link, \"check\" AS check_result, upper(substr(stage, 1, 1)) || substr(stage, 2) AS stage, area_km2, stated_km2, NULLIF(n_turbines, 0) AS n_turbines, turbines_inside_pct, method, source, link, note, state, geom FROM {table}" + where,
        "catalog": {"name": "Wind farm boundaries", "group": GROUP, "order": 0.5, "kind": "fill",
                    "defaultVisible": True, "defaultOpacity": 0.8,
                    "style": {"color": "#22d3a6", "outlineWidth": 2, "fillOpacity": 0.15, "marker": {"glyph": "turbine", "maxzoom": 10},
                              "categories": {"field": "check_result", "values": [{"value": v, "label": l, "color": c, "outline": o} for v, l, c, o in CHECKS if v in present["check"]]}},
                    "popupTitle": "farm", "popup": [{"field": f, "label": l} for f, l in [("owner", "Owner"), ("stage", "Stage"), ("n_turbines", "Turbines"), ("area_km2", "Area (km²)"), ("check_result", "Boundary")]],
                    "identify": [{"field": f, "label": l} for f, l in [("farm", "Wind farm"), ("owner", "Owner"), ("owner_note", "About the owner"), ("owner_link", "Owner source"), ("link", "Document link"), ("stage", "Stage"), ("check_result", "Boundary check"), ("note", "Note"), ("source", "Source"), ("area_km2", "Area (km²)"), ("stated_km2", "Area in documents (km²)"), ("n_turbines", "Turbine points held"), ("turbines_inside_pct", "Turbines inside (%)"), ("method", "How it was made")]],
                    "attribution": CREDIT, "notes": NOTE}}]
    if present["parts"]:
        out.append({
            "id": "wind-farm-layout-parts", "source": src("parts"), "minzoom": 8, "maxzoom": 14,
            "sql": "SELECT farm, part, layout_stage, layout_date, confidence, source, state, geom FROM {table}" + where,
            "catalog": {"name": "Wind farm tracks and cables", "group": GROUP, "order": 0.7, "kind": "line",
                        "defaultVisible": False, "defaultOpacity": 1.0,
                        "style": {"color": "#eab308", "width": 1.5, "categories": {"field": "part", "values": [{"value": v, "label": v, "color": c} for v, c in PARTS if v in present["part"]]}},
                        "popupTitle": "farm", "popup": [{"field": "part", "label": "Part"}, {"field": "confidence", "label": "Confidence"}],
                        "identify": [{"field": f, "label": l} for f, l in [("farm", "Wind farm"), ("part", "Part"), ("confidence", "Confidence"), ("layout_stage", "Layout stage"), ("layout_date", "Date"), ("source", "Source")]],
                        "attribution": CREDIT, "notes": "Read off plans in planning documents, mostly automatically. Many positions are low confidence and unchecked: see Confidence. Substations given as a point are drawn as a 60 m ring."}})
    return out


def present_in(state):
    import pyogrio
    path = CFG["settings"]["roots"]["derived"] + "/" + DATA
    w = None if state == "aus" else f"state = '{state.upper()}'"
    b = pyogrio.read_dataframe(path, layer="boundaries", where=w, read_geometry=False)
    t = pyogrio.read_dataframe(path, layer="turbines", where=w, read_geometry=False)
    r = pyogrio.read_dataframe(path, layer="parts", where=w, read_geometry=False)
    return {"check": set(b["check"]), "pos": {"Built" if x.startswith("Built") else "Planned, approximate" if x == "Planned: read from a map" else "Planned" for x in t["position"]}, "parts": len(r) > 0, "part": set(r["part"]),
            "counts": {"wind-farm-layout-boundaries": len(b), "wind-farm-layout-turbines": len(t), "wind-farm-layout-parts": len(r)}}


CFG = bt.with_local_settings(bt.load_config(bt.DEFAULT_CONFIG))


def state_cfg(state, spec):
    p = spec["present_in"](state)
    s = json.loads(json.dumps(CFG["settings"]))
    s["out_dir"] = "E:/WebGIS-data/vic/tiles" if state == "vic" else f"{s['out_dir']}/{state}"
    s["work_dir"] = f"{s['work_dir']}/{state}"
    layers = spec["layers_for"](state, p)
    for l in layers:
        l["clip_bbox"] = [112, -44.5, 154.5, -9]
    return {"settings": s, "groups": CFG["groups"], "layers": layers, "state": state}, p


def save(path, data, old):
    nl = "\r\n" if b"\r\n" in old else "\n"
    second = old.decode("utf-8").splitlines()[1]
    text = json.dumps(data, indent=len(second) - len(second.lstrip()) or 2, ensure_ascii=False) + ("\n" if old.rstrip(b" ").endswith(b"\n") else "")
    path.write_bytes(text.replace("\n", nl).encode("utf-8"))


def main(spec):
    what = sys.argv[1] if len(sys.argv) > 1 else ""
    if what not in ("tiles", "catalogue", "remove"):
        sys.exit(__doc__)
    what_is, mine = spec["what"], set(spec["what"])
    today = dt.date.today().isoformat()
    for state in STATES:
        cfg, p = state_cfg(state, spec)
        if what == "tiles":
            for layer in cfg["layers"]:
                r = bt.build_layer(cfg, layer, force=True)
                if r and r["status"] != "ok":
                    sys.exit(f"{state} {layer['id']} failed: {r}")
            continue
        folder = REPO / "catalog" / ("" if state == "vic" else state)
        tmp = Path(CFG["settings"]["work_dir"]) / f"{spec['key']}-{state}.json"
        bt.write_catalog(cfg, tmp)
        new = json.loads(tmp.read_text(encoding="utf-8"))["layers"] if what == "catalogue" else []
        f = folder / "layers.json"
        old = f.read_bytes()
        c = json.loads(old)
        c["layers"] = sorted([l for l in c["layers"] if l["id"] not in mine] + new, key=lambda l: (str(l.get("group")), l.get("order") or 0))
        save(f, c, old)
        g = folder / "glossary.json"
        old = g.read_bytes()
        c = json.loads(old)
        rec = [{"id": l["id"], "name": l["name"], "group": "Infrastructure / Energy Generation", "what": what_is[l["id"]],
                "kind": {"fill": "Polygon", "circle": "Point", "line": "Line"}[l["kind"]], "coverage": "Australia" if state == "aus" else state.upper(),
                "count": p["counts"][l["id"]], "cells": None, "bytes": l.get("fileBytes"), "crs": "EPSG:4326", "publisher": "Compiled for this project from public documents and open data",
                "dataset": spec["dataset"], "obtained": "compiled on the home PC, 8 to 11 Dec 2026", "obtainedDate": "2026-12-11", "sourceFile": "derived/" + spec["data"],
                "sourceFileDate": today, "dataDate": "2026-12-11", "dataDateFrom": "the day it was compiled", "newestInData": None, "builtDate": today, "rating": "Current",
                "ratingReason": "compiled 11 Dec 2026", "nature": "compiled", "rely": NOTE + " Project areas from federal referrals are the largest area a developer asked about, not the final footprint.",
                "landRules": [], "sections": [], "display": "built", "updates": "No", "refresh": spec["refresh"],
                "licence": "Mixed: CC BY 4.0, ODbL, and facts read from third-party planning documents. Internal use; don't republish the documents.", "credit": CREDIT, "notRecorded": []} for l in new]
        c["layers"] = [l for l in c["layers"] if l["id"] not in mine] + rec
        save(g, c, old)
        print(state, "entries:", len(new))


WIND = {"key": "wind", "data": DATA, "layers_for": layers_for, "present_in": present_in, "dataset": "Wind farm layouts, compiled 11 Dec 2026",
        "refresh": "Rerun research/windfarm-layouts-aus/combine.py, then tools/windfarms/build_wind_layouts.py.",
        "what": {"wind-farm-layout-boundaries": "Project boundaries of wind farms, from planning documents, federal environment referrals and government layers. Each farm names its owner or developer, with a public source.",
                 "wind-farm-layout-turbines": "Turbine positions: built ones from OpenStreetMap, planned ones from coordinate tables and maps in planning documents.",
                 "wind-farm-layout-parts": "Tracks, cables, power lines, substations and batteries read off plans in planning documents."}}

if __name__ == "__main__":
    main(WIND)
