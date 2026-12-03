"""Inventory the source GIS layers that the old app (v6.12) used.

Reads (read-only) the old app's catalogue, the layer licensing audit (which
records each layer's original file / service), the local data snapshot list,
the 9 Nov naming proposal and the old app's hidden-layer list, then opens every
source file with ogrinfo / gdalinfo to record geometry, feature count, CRS,
size and fields.

Writes:
    docs/data/layer-inventory.json    (machine-readable, one row per layer)
    docs/data/layer-inventory-table.md (the big table, included in layer-inventory.md)

Usage:  python tools/inventory_sources.py
GDAL paths come from tools/tiles.config.json (settings).
"""
import csv
import json
import re
import subprocess
from pathlib import Path

from build_tiles import DEFAULT_CONFIG, gdal_env, load_config, tool

REPO = Path(__file__).resolve().parent.parent
W = Path(r"C:\Users\ari.dettmann_bec\OneDrive - ACCIONA S.A\Documents\Wind Farm Prospecting\01 Projects"
         r"\16 Local Web Prospecting Workbench\04 Data and outputs")
CATALOGUE = W / "Web_Data_Package_2026-10-20_v1" / "layer-catalogue.json"
PACKAGE_DATA = W / "Web_Data_Package_2026-10-20_v1"
AUDIT = W / "Layer_Licensing_Audit_2026-11-08_v1" / "layer-inventory.json"
LOCAL = W / "Local_GIS_Workspace_2026-10-21_v6" / "Local data"
APP_CONFIG = W / "Local_GIS_Workspace_2026-11-04_v6_12" / "app-config.json"
NAMES = W / "Layer_Naming_Proposal_2026-11-09_v2" / "Layer naming review.csv"
LAYERS_DIR = Path(r"C:\Users\ari.dettmann_bec\OneDrive - ACCIONA S.A\Documents\1 Prospecting")

# Reference (non-AOI) layers start at 377 in the old catalogue; below that are AOI outputs.
FIRST_REFERENCE_ID = 377

# Owner corrections to the naming proposal and names fixed in docs/spec/01-home-map.md.
NAME_OVERRIDES = {
    389: "Telecom buffer", 446: "Substation outlines", 492: "REZ - 2026",
    408: "Wetlands — Brolga breeding wetlands (modelled suitability)",
    409: "Wetlands — international significance", 410: "Wetlands — national significance",
    411: "Wetlands — state significance", 412: "Wetlands — 1788 extent (historic)",
    413: "Wetlands — 1994 extent (historic)", 548: "Property boundaries",
}

# Internal / bulky fields not worth listing as "key fields".
SKIP_FIELDS = re.compile(r"^(_|fid$|ufi|pfi_created|ufi_created|.*_created$|.*task_id$|shape_|st_length|objectid$|vdpid$)", re.I)


def run_json(cmd, env):
    p = subprocess.run(cmd, env=env, capture_output=True, text=True, errors="replace")
    try:
        return json.loads(p.stdout)
    except ValueError:
        return None


def resolve_file(row, audit_row, local_files):
    """Return (path, layer_name) of the file the old app actually read for this layer."""
    n = row["number"]
    if n in local_files:
        return LOCAL / local_files[n]["file"], None
    if row.get("data_url") and row.get("mode") in ("geojson", "table"):
        return PACKAGE_DATA / row["data_url"].lstrip("/"), None
    uri = (audit_row or {}).get("source_uri") or ""
    if uri.startswith("file:"):
        uri = uri[5:].split("?")[0]
    if uri.startswith("./Layers/"):
        parts = uri.split("|")
        layer = next((p.split("=", 1)[1] for p in parts[1:] if p.startswith("layername=")), None)
        return LAYERS_DIR / parts[0][2:], layer
    return None, None


def describe(path, layer, env, cfg):
    info = {"file": str(path), "bytes": None}
    if path is None or not path.exists():
        info["missing"] = True
        return info
    info["bytes"] = path.stat().st_size
    if path.suffix.lower() == ".shp":  # add companion files to the size
        info["bytes"] = sum(p.stat().st_size for p in path.parent.glob(path.stem + ".*"))
    if path.suffix.lower() in (".tif", ".tiff", ".asc"):
        g = run_json([tool(cfg, "gdalinfo"), "-json", "-nomd", "-norat", "-noct", str(path)], env) or {}
        wkt = (g.get("coordinateSystem") or {}).get("wkt", "")
        info.update(kind="raster", size=g.get("size"), bands=len(g.get("bands", [])),
                    band_type=(g.get("bands") or [{}])[0].get("type"), crs=crs_name(wkt),
                    pixel=g.get("geoTransform", [None, None])[1])
        return info
    j = run_json([tool(cfg, "ogrinfo"), "-ro", "-so", "-json", str(path)] + ([layer] if layer else []), env) or {}
    lyr = (j.get("layers") or [{}])[0]
    gf = (lyr.get("geometryFields") or [{}])[0]
    info.update(kind="vector", layer=lyr.get("name"), geometry=gf.get("type"),
                features=lyr.get("featureCount"), crs=crs_name((gf.get("coordinateSystem") or {}).get("wkt", "")),
                fields=[f["name"] for f in lyr.get("fields", [])])
    return info


def crs_name(wkt):
    m = re.findall(r'ID\["EPSG",(\d+)\]\]?\s*$', wkt.strip())
    if m:
        return "EPSG:" + m[-1]
    m = re.match(r'\w+\["([^"]+)"', wkt)
    return m.group(1) if m else ""


def main():
    cfg = load_config(DEFAULT_CONFIG)
    env = gdal_env(cfg)
    cat = json.loads(CATALOGUE.read_text(encoding="utf-8"))
    audit = {r["number"]: r for r in json.loads(AUDIT.read_text(encoding="utf-8"))["layers"]}
    hidden = set(json.loads(APP_CONFIG.read_text(encoding="utf-8")).get("hidden_map_layers", []))
    with open(LOCAL / "local-layer-files.csv", encoding="utf-8-sig") as f:
        local_files = {int(r["number"]): r for r in csv.DictReader(f) if r["layer_type"] == "vector" or r["file"]}
    names = {}
    with open(NAMES, encoding="utf-8-sig") as f:
        for r in csv.DictReader(f):
            if r["id"].isdigit():
                names[int(r["id"])] = r
    built = {l.get("old_id"): l["id"] for l in cfg["layers"]}

    rows = []
    for row in cat["layers"]:
        n = row["number"]
        if n < FIRST_REFERENCE_ID:
            continue
        path, layer = resolve_file(row, audit.get(n), local_files)
        info = describe(path, layer, env, cfg)
        nm = names.get(n, {})
        rows.append({
            "old_id": n, "old_name": row["name"].strip(), "old_group": row.get("group_path", "").strip(),
            "proposed_name": NAME_OVERRIDES.get(n) or nm.get("proposed_name") or "",
            "family": nm.get("group", ""), "hidden": n in hidden or "hidden" in row["name"].lower(),
            "old_provider": row.get("provider"), "online_source": (audit.get(n) or {}).get("service_url"),
            "tile_layer": built.get(n), **info,
        })
        print(n, info.get("features"), info.get("crs"), path)

    out = REPO / "docs" / "data"
    out.mkdir(parents=True, exist_ok=True)
    (out / "layer-inventory.json").write_text(json.dumps(rows, indent=1, ensure_ascii=False), encoding="utf-8")

    def mb(b):
        return "" if b is None else (f"{b / 1e9:.2f} GB" if b > 1e9 else f"{b / 1e6:.1f} MB")

    lines = ["| Old id | Old name | Proposed name | Family | Geometry | Features | CRS | File (size) | Key fields | Hidden | Tiles |",
             "|---|---|---|---|---|---|---|---|---|---|---|"]
    for r in rows:
        fields = [f for f in r.get("fields", []) if not SKIP_FIELDS.match(f)][:10]
        geom = r.get("geometry") or (f"raster {r['size'][0]}×{r['size'][1]} {r.get('band_type', '')}" if r.get("size") else "")
        file_cell = ("MISSING " if r.get("missing") else "") + (Path(r["file"]).name if r.get("file") and r["file"] != "None" else "(online only)")
        lines.append("| {old_id} | {old} | {prop} | {fam} | {geom} | {feat} | {crs} | {file} ({size}) | {fields} | {hid} | {tiles} |".format(
            old_id=r["old_id"], old=r["old_name"].replace("|", "/"), prop=r["proposed_name"], fam=r["family"], geom=geom,
            feat="" if r.get("features") is None else f"{r['features']:,}", crs=r.get("crs", ""), file=file_cell,
            size=mb(r.get("bytes")), fields=", ".join(fields), hid="yes" if r["hidden"] else "",
            tiles=r["tile_layer"] or ""))
    table = "\n".join(lines) + "\n"
    (out / "layer-inventory-table.md").write_text(table, encoding="utf-8")
    # Also refresh the table at the end of the hand-written layer-inventory.md (after the marker).
    doc = out / "layer-inventory.md"
    marker = "<!-- the table below is generated by tools/inventory_sources.py"
    if doc.exists():
        text = doc.read_text(encoding="utf-8")
        i = text.find(marker)
        if i >= 0:
            j = text.find("\n", i)
            doc.write_text(text[: j + 1] + "\n" + table, encoding="utf-8")
    print("wrote", out / "layer-inventory.json")


if __name__ == "__main__":
    main()
