"""Solar farm and battery sites, every state: same commands as build_wind_layouts.py (tiles, catalogue, remove).

Reads derived/solar-battery-layouts/solar-battery-layouts.gpkg, written by research/solar-battery-layouts/combine.py.
Internal prospecting data. Don't publish the source documents.
"""
import build_wind_layouts as w

DATA = "solar-battery-layouts/solar-battery-layouts.gpkg"
KINDS = [("Solar", "Solar", "#facc15", "#ca8a04"), ("Solar and battery", "Solar and battery", "#a3e635", "#65a30d"), ("Battery", "Battery", "#c084fc", "#9333ea")]
PARTS = [("panel area", "Panel area", "#facc15"), ("battery", "Battery", "#c084fc"), ("substation", "Substation", "#ef4444"), ("power line connection", "Power line connection", "#60a5fa"),
         ("access road", "Access road", "#eab308"), ("development footprint", "Development footprint", "#94a3b8")]


def src(layer):
    return {"root": "derived", "path": DATA, "layer": layer}


def ident(pairs):
    return [{"field": f, "label": l} for f, l in pairs]


def layers_for(state, present):
    where = "" if state == "aus" else f" WHERE state = '{state.upper()}'"
    out = [{
        "id": "solar-battery-layout-sites", "source": src("sites"), "minzoom": 3 if state == "aus" else 4, "maxzoom": 14,
        "sql": "SELECT project, owner, owner_note, owner_link, type, upper(substr(stage, 1, 1)) || substr(stage, 2) AS stage, mw, mwh, \"check\" AS check_result, area_km2, stated_km2, method, source, link, note, state, geom FROM {table}" + where,
        "catalog": {"name": "Solar and battery sites", "group": w.GROUP, "order": 0.8, "kind": "fill",
                    "defaultVisible": False, "defaultOpacity": 0.8,
                    "style": {"color": "#facc15", "outlineWidth": 2, "fillOpacity": 0.2,
                              "marker": {"glyph": "sun", "byValue": {"Battery": "battery", "Solar and battery": "hybrid"}, "maxzoom": 13},
                              "categories": {"field": "type", "values": [{"value": v, "label": l, "color": c, "outline": o} for v, l, c, o in KINDS if v in present["type"]]}},
                    "popupTitle": "project", "popup": ident([("type", "Type"), ("owner", "Owner"), ("stage", "Stage"), ("mw", "MW"), ("mwh", "MWh"), ("area_km2", "Area (km²)")]),
                    "identify": ident([("project", "Project"), ("owner", "Owner"), ("owner_note", "About the owner"), ("owner_link", "Owner source"), ("link", "Document link"), ("type", "Type"), ("stage", "Stage"), ("mw", "MW"), ("note", "Note"), ("source", "Source"), ("mwh", "MWh"), ("check_result", "Outline"), ("area_km2", "Area (km²)"),
                                       ("stated_km2", "Area in documents (km²)"), ("method", "How it was made")]),
                    "attribution": w.CREDIT, "notes": "Preliminary prospecting information, not survey grade. Federal referral areas are the largest area asked about, not the final footprint."}}]
    if present["parts"]:
        out.append({
            "id": "solar-battery-layout-parts", "source": src("parts"), "minzoom": 8, "maxzoom": 14,
            "sql": "SELECT project, part, method, source, accuracy_m, note, state, geom FROM {table}" + where,
            "catalog": {"name": "Solar and battery parts", "group": w.GROUP, "order": 0.9, "kind": "line",
                        "defaultVisible": False, "defaultOpacity": 1.0,
                        "style": {"color": "#facc15", "width": 2, "categories": {"field": "part", "values": [{"value": v, "label": l, "color": c} for v, l, c in PARTS if v in present["part"]]}},
                        "popupTitle": "project", "popup": ident([("part", "Part"), ("accuracy_m", "Accuracy (m)")]),
                        "identify": ident([("project", "Project"), ("part", "Part"), ("method", "How it was made"), ("accuracy_m", "Accuracy (m)"), ("source", "Source"), ("note", "Note")]),
                        "attribution": w.CREDIT, "notes": "Read off plans in planning documents. Preliminary; check the source before relying on a position."}})
    return out


def present_in(state):
    import pyogrio
    path = w.CFG["settings"]["roots"]["derived"] + "/" + DATA
    q = None if state == "aus" else f"state = '{state.upper()}'"
    s = pyogrio.read_dataframe(path, layer="sites", where=q, read_geometry=False)
    n, part = 0, set()
    if "parts" in [r[0] for r in pyogrio.list_layers(path)]:
        p = pyogrio.read_dataframe(path, layer="parts", where=q, read_geometry=False)
        n, part = len(p), set(p["part"])
    return {"type": set(s["type"]), "part": part, "parts": n > 0, "counts": {"solar-battery-layout-sites": len(s), "solar-battery-layout-parts": n}}


SPEC = {"key": "solar", "data": DATA, "layers_for": layers_for, "present_in": present_in, "dataset": "Solar and battery layouts, compiled 11 Dec 2026",
        "refresh": "Rerun research/solar-battery-layouts/combine.py, then tools/windfarms/build_solar_battery_layouts.py.",
        "what": {"solar-battery-layout-sites": "Solar farm and large battery sites, from federal environment referrals, government layers, planning documents and OpenStreetMap. Named sites show their owner or developer where one was found, with a public source.",
                 "solar-battery-layout-parts": "Panel areas, batteries, substations and power line connections read off plans in planning documents."}}

if __name__ == "__main__":
    w.main(SPEC)
