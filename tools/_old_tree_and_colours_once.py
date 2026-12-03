"""One-off (19 Nov 2026): put every catalogue layer back into the OLD web GIS (v6.12)
layer tree and give it the OLD colours. Kept for the record; edit tiles.config.json
directly afterwards.

Sources (read-only):
- Tree: Web_Data_Package_2026-10-20_v1/layer-catalogue.json (`groups` per layer) as
  arranged by v6.12 web/layer-order.js `legendTree` (child groups first, in order of first
  appearance, then layers in catalogue order), filtered by v6.12 runtime/aoi_source_scope.py
  (`hidden_map_layers` removed; grid 446-449 kept on home; telecom 389 AOI-only) plus the
  v6.12 additions (custom local sources 10000+ in "Local files" from projects.sqlite).
- Colours: v6.12 web code where it overrides (grid-network.js, web-vectors.js,
  ordinary-reference-style.js, brolga-records.js, airport-layers.js, map-palette.js,
  native-vegetation-legend.js, solid-boundaries.js, opacity-style.js, telecom-corridor-
  outline.js, runtime/thematic_styles.py, runtime/wind_value_style.py); otherwise the
  QGIS project renderer the old app rendered with (1 Prospecting/Wind Prospecting Vic.qgz).
"""
import colorsys
import json
import re
from pathlib import Path

P = Path(__file__).with_name("tiles.config.json")
CAT = Path(r"C:\Users\ari.dettmann_bec\OneDrive - ACCIONA S.A\Documents\Wind Farm Prospecting\01 Projects"
           r"\16 Local Web Prospecting Workbench\04 Data and outputs\Web_Data_Package_2026-10-20_v1\layer-catalogue.json")
cfg = json.loads(P.read_text(encoding="utf-8"))
old = json.loads(CAT.read_text(encoding="utf-8"))["layers"]

OLD = "old-v6.12"
NEW = "new"


def darken(hex_, f=0.55):
    """v6.12 solid-boundaries.js: polygon outline = fill colour x 0.55 (same hue, darker)."""
    return "#" + "".join(f"{round(int(hex_[i:i + 2], 16) * f):02x}" for i in (1, 3, 5))


def hsl(h, s, l):
    r, g, b = colorsys.hls_to_rgb((h % 360) / 360, l / 100, s / 100)
    return "#%02x%02x%02x" % (round(r * 255), round(g * 255), round(b * 255))


# ---------------------------------------------------------------- tree ----------
# Where a new layer stands for old layer(s), the tree position of this old id is used.
TREE_ID = {"mining-licences": 421, "birds-bats": 393, "brolga-breeding-records": 403,
           "brolga-sighting-records": 405, "grid-connections-research": 10002,
           "willatook-brolga-setbacks": 10009, "golden-plains-brolga-buffers": 10001,
           "hvp-forestry": 10000, "satellite-imagery": 549}
HIDDEN = {385, 386, 388, 407, 412, 413, 428, 429}          # hidden in v6.12 / removed in spec 01
LOCAL = list(range(10000, 10017))                          # v6.12 custom sources, group "Local files"

rows = [r for r in old if not any(str(g).strip() == "AOI's" for g in r.get("groups") or [])]
rows += [{"number": 475, "groups": ["Local files"]}, {"number": 6025, "groups": ["Constraints ", "Environmental ", "Bird and Bat Sightings ", "Non Brolga "]},
         {"number": 6100, "groups": ["Constraints ", "Environmental ", "Bird and Bat Sightings ", "Non Brolga "]}]
rows += [{"number": n, "groups": ["Local files"]} for n in LOCAL]
rows = [r for r in rows if r["number"] not in HIDDEN]
path_of = {r["number"]: [g.strip() for g in r.get("groups") or [] if g.strip() and g.strip() != "(root)"] for r in rows}
num_order = {r["number"]: i for i, r in enumerate(rows)}

# Which old ids are represented by a layer in our catalogue?
entries = []  # (catalog dict, old id used for position)
for l in cfg["layers"]:
    if l.get("catalog"):
        entries.append((l["catalog"], TREE_ID.get(l["id"], l.get("old_id")), l["id"]))
for p in cfg["planned"]:
    entries.append((p, TREE_ID.get(p["id"], p.get("oldId")), p["id"]))

# Build the group tree in v6.12 order: groups in order of first appearance.
group_children = {None: []}   # parent id -> ordered child group ids
group_name, group_parent = {}, {}
def gid(path):
    return re.sub(r"[^a-z0-9]+", "-", "/".join(path).lower()).strip("-") or None
used_paths = set()
for _, n, _id in entries:
    p = path_of.get(n)
    if p is None:
        raise SystemExit(f"{_id}: old id {n} not in the v6.12 home tree")
    for k in range(1, len(p) + 1):
        used_paths.add(tuple(p[:k]))
for r in rows:  # walk in catalogue order so groups appear in first-appearance order
    p = path_of[r["number"]]
    for k in range(1, len(p) + 1):
        t = tuple(p[:k])
        if t in used_paths and gid(t) not in group_name:
            g, parent = gid(t), gid(t[:-1]) if k > 1 else None
            group_name[g], group_parent[g] = t[-1], parent
            group_children.setdefault(parent, []).append(g)

# Shared ordering within each parent: child groups first, then layers in catalogue order.
order, groups = {}, [{"id": "aois", "name": "AOI's", "parent": None, "order": 1}]
counter = {None: 1}
for parent, kids in group_children.items():
    for k in kids:
        counter[parent] = counter.get(parent, 0) + 1
        groups.append({"id": k, "name": group_name[k], "parent": parent, "order": counter[parent]})
for cat, n, _id in sorted(entries, key=lambda e: num_order[e[1]]):
    g = gid(tuple(path_of[n]))
    counter[g] = counter.get(g, 0) + 1
    cat["group"], cat["order"] = g, counter[g]
groups.sort(key=lambda g: (str(g["parent"]), g["order"]))
cfg["groups"] = groups
cfg.pop("order", None)

# ---------------------------------------------------------------- colours -------
def poly(fill, outline=None, width=2.2, fill_opacity=None, src=OLD, **more):
    s = {"color": fill, "outline": outline or darken(fill), "outlineWidth": width}
    if fill_opacity is not None:
        s["fillOpacity"] = fill_opacity
    s.update(more)
    return s, src


def cats(field, values, other=None, polygon=True, **more):
    vals = []
    for v, label, c, *extra in values:
        d = {"value": v, "label": label, "color": c}
        if polygon:
            d["outline"] = darken(c)
        if extra:
            d.update(extra[0])
        vals.append(d)
    s = {"field": field, "values": vals}
    if other:
        s["other"] = {"label": other[0], "color": other[1]}
    return s


VOLT = [(11, "#f7fbff"), (22, "#e8f2fa"), (33, "#dae8f6"), (44, "#cbdff1"), (66, "#b7d5ea"), (88, "#a0cbe2"), (110, "#82bbdb"),
        (132, "#65aad4"), (220, "#4d99ca"), (275, "#3787c0"), (330, "#2474b6"), (400, "#135fa7"), (500, "#084991")]
PROP_CLASSES = ["#fff5f0", "#ffece4", "#fee4d8", "#fed8c7", "#fdc9b4", "#fcbaa0", "#fca98d", "#fc997a", "#fc8868", "#fb7858",
                "#fa6849", "#f6553c", "#f14230", "#e63228", "#d72422", "#c8171c", "#b71319", "#a70f15", "#880811", "#67000d"]
PROP_BOUNDS = [10 ** (1 + 0.2 * k) for k in range(21)]
OVERLAY = {"FO": "#1766b5", "LSIO": "#338aca", "SBO": "#65aee0", "UFZ": "#114a96", "ESO": "#267548", "VPO": "#3d9553", "SLO": "#6b993f",
           "BMO": "#df6b20", "HO": "#d43f68", "EMO": "#aa763a", "SCO": "#9c6b35", "LSO": "#a97648", "EAO": "#9e573d", "SMO": "#9a6f24",
           "DDO": "#4149c7", "DPO": "#656ed8", "IPO": "#383c9e", "BFO": "#4c57ba", "DCPO": "#4e7889", "PAO": "#697980", "IO": "#556d8d",
           "CLPO": "#487c82", "AEO": "#bf8b24", "MAEO": "#b69c38", "BAO": "#b98537"}
ZONES = [("Rural & agriculture", "#89a73e", ("FZ", "RAZ", "RLZ", "GWZ", "GWAZ", "RUZ")),
         ("Conservation & recreation", "#a84b8e", ("PCRZ", "PPRZ", "RCZ")),
         ("Residential", "#d78b3d", ("GRZ", "NRZ", "RGZ", "LDRZ", "R1Z", "R2Z", "R3Z", "TZ")),
         ("Commercial & activity centres", "#be526d", ("C1Z", "C2Z", "C3Z", "B1Z", "B2Z", "B3Z", "B4Z", "B5Z", "ACZ")),
         ("Industrial", "#8761b9", ("IN1Z", "IN2Z", "IN3Z")),
         ("Public use & transport", "#537e99", ("PUZ", "TRZ", "TRZ1", "TRZ2", "TRZ3", "RDZ1", "RDZ2")),
         ("Development & special use", "#9d6fa4", ("UGZ", "CDZ", "SUZ", "PDZ", "DZ", "MUZ", "PZ")),
         ("Flooding", "#1766b5", ("UFZ",))]
NV = {"Presumed extinct": (352.5, 75, 27), "Endangered": (359, 80, 51), "Vulnerable": (31.5, 87.5, 54.5), "Depleted": (49, 81, 52.5),
      "Rare (restricted distribution)": (275, 66.5, 52.5), "Least concern": (127.5, 57.5, 44), "Unknown / not assessed": (0, 0, 51.5)}
NV_FAMILIES = {"Presumed extinct": {"h": [345, 360], "s": [65, 85], "l": [22, 32]}, "Endangered": {"h": [350, 368], "s": [72, 88], "l": [38, 64]},
               "Vulnerable": {"h": [25, 38], "s": [80, 95], "l": [47, 62]}, "Depleted": {"h": [44, 54], "s": [70, 92], "l": [44, 61]},
               "Rare (restricted distribution)": {"h": [265, 285], "s": [55, 78], "l": [42, 63]},
               "Least concern": {"h": [110, 145], "s": [45, 70], "l": [32, 56]}, "Unknown / not assessed": {"h": [0, 0], "s": [0, 0], "l": [45, 58]}}
BIRDS = {393: ("Southern bent-wing bat · VBA 100", "#a47158"), 394: ("Southern bent-wing bat · VBA 25", "#7d8b8f"),
         395: ("Flying fox · VBA 100", "#beb297"), 396: ("Flying fox · VBA 25", "#e5b636"),
         397: ("Orange-bellied parrot · VBA 100", "#e77148"), 398: ("Orange-bellied parrot · VBA 25", "#ff9e17"),
         399: ("Swift parrot · VBA 100", "#8d5a99"), 400: ("Swift parrot · VBA 25", "#729b6f"),
         401: ("Wedge-tailed eagle · VBA 100", "#a47158"), 402: ("Wedge-tailed eagle · VBA 25", "#7d8b8f")}
WIND_RAMP = ["#30213f", "#7462a2", "#5ba8ce", "#4aa4aa", "#79ac56", "#e7e570", "#f6bc50", "#e58339", "#c54431", "#d99891", "#fff7e5"]

S = {}  # id -> (style, colorSource, extra catalog keys)
S["substation-outlines"] = ({"color": "#fff700", "width": 2.4}, OLD, {})
S["terminal-stations"] = ({"color": "#0f766e", "outline": "#ffffff", "outlineWidth": 1.8, "radius": 8, "symbol": "grid-station"}, OLD, {})
S["transmission-lines"] = ({"color": "#8b9298", "width": 2, "categories": cats("capacitykv", [(kv, f"{kv} kV", c) for kv, c in VOLT],
                            other=("Unknown voltage", "#8b9298"), polygon=False)}, OLD, {})
S["transmission-projects"] = ({"color": "#d96164", "outlineWidth": 2.2, "categories": cats("name", [
    ("Offshore wind - draft preferred route", "Offshore wind - draft preferred route", "#ffff00", {"outline": "#ffff00"}),
    ("Offshore wind - corridor", "Offshore wind - corridor", "#b4d9a5", {"outline": darken("#b4d9a5")}),
    ("Offshore wind - proposed Giffard Terminal Station area", "Offshore wind - proposed Giffard Terminal Station area", "#15487a", {"outline": "#6e6e6e"}),
    ("VNI West", "VNI West", "#d96164", {"outline": "#d96164", "fillOpacity": 0}),
    ("WRL", "WRL", "#d96164", {"outline": "#d96164", "fillOpacity": 0})])}, OLD, {})
S["wind-turbines"] = ({"color": "#f3ff00", "symbol": "triangle", "radius": 5, "outline": None, "categories": cats("project_status", [
    ("Abandoned", "Abandoned", "#ff00e8"), ("Commissioning", "Commissioning", "#06ff00"), ("Construction", "Construction", "#00ff12"),
    ("Development", "Development", "#fa3137"), ("Operating", "Operating", "#f3ff00")], polygon=False)}, OLD, {"defaultOpacity": 1.0})
S["energy-projects"] = ({"color": "#60d468", "outlineWidth": 3, "fillOpacity": 0.28, "categories": cats("type", [
    ("Battery", "Battery", "#ff001c", {"outline": darken("#ff001c", .75)}), ("Solar", "Solar", "#e9ff00", {"outline": darken("#e9ff00", .75)}),
    ("Waste-to-Energy", "Waste-to-Energy", "#e37ea0", {"outline": darken("#e37ea0", .75)}), ("Wind", "Wind", "#00fdff", {"outline": darken("#00fdff", .75)})],
    other=("Other", "#60d468"))}, OLD, {})
S["wind-farm-cables"] = ({"color": "#987db7", "width": 1}, OLD, {})
S["data-centres"] = ({"color": "#ffff00", "outline": "#373737", "outlineWidth": 0.8, "radius": 5, "categories": cats("project_status", [
    ("Abandoned", "Abandoned", "#ff00ff"), ("Construction", "Construction", "#39ff14"), ("Development", "Development", "#ff3030"),
    ("Operating", "Operating", "#ffff00")], polygon=False)}, OLD, {})
S["rez-2026"] = ({"color": "#ce01fe", "outline": "#a522d5", "outlineWidth": 3.5, "fillOpacity": 0.18}, OLD, {})
S["properties"] = ({"color": "#fc8868", "outline": "#a70f15", "outlineWidth": 0.6, "categories": cats("area_band", [
    (-3, "< 1 ha", "#fffaf7"), (-2, "1–4 ha", "#fff8f4"), (-1, "4–10 ha", "#fff7f2")] + [
    (k, f"{PROP_BOUNDS[k]:,.0f}–{PROP_BOUNDS[k + 1]:,.0f} ha", PROP_CLASSES[k]) for k in range(20)])}, OLD,
    {"notes": "Old QGIS 'Property Size With WF's' graduated renderer: 20 log classes from 10 ha (10^0.2 steps), Reds ramp (area_band 0-19). Bands -3..-1 (< 10 ha) are new, only for the full layer. v6.12 drew this layer with no outline; the thin outline (fill x 0.55) follows the owner's 19 Nov decision."})
S["parcels"] = ({"color": "#e15989", "outline": darken("#e15989"), "outlineWidth": 1}, OLD, {"notes": "QGIS fill #e15989 (old). Outline = fill x 0.55 (v6.12 solid-boundary rule)."})
S["planning-zones"] = ({"color": "#81868b", "fillOpacity": 0.22, "categories": cats("family", [(n, n, c, {"fillOpacity": 0} if n == "Rural & agriculture" else {}) for n, c, _ in ZONES],
                        other=("Other / unclassified zone", "#81868b")), "shadeBy": "zone_code",
                        "shadeNote": "v6.12 shifts lightness per zone code within the family (thematic_styles._shade)."}, OLD, {})
S["land-use"] = (None, OLD, {})  # categories already from thematic_styles LAND_USE; fix opacity below
S["planning-overlays"] = ({"color": "#81868b", "fillOpacity": 0.22, "outlineWidth": 1.5, "categories": cats("overlay_prefix", [(k, k, c) for k, c in OVERLAY.items()],
                           other=("Other / unclassified overlay", "#81868b")), "shadeBy": "overlay_code",
                           "shadeNote": "v6.12 ordinary-reference-style.js: base colour per overlay prefix, lightness shifted per schedule code; outline = same colour."}, OLD, {})
S["planning-scheme-boundaries"] = ({"color": "#7d8b8f", "fillOpacity": 0.09, "outlineWidth": 1.8, "colorByHash": "scheme",
                                    "hashNote": "v6.12 thematic_styles.py: hue from sha256(scheme), lightness .40-.52, saturation .55-.73, fill .09, line 1.8."}, OLD, {})
S["crown-land-areas"] = poly("#e8718d") + ({},)
S["crown-land-lines"] = ({"color": "#b7484b", "width": 1}, OLD, {})
S["easements"] = ({"color": "#f3a6b2", "width": 1}, OLD, {})
S["road-corridors"] = poly("#becf50") + ({},)
S["government-roads"] = poly("#e5b636") + ({},)
nv_vals = [("Endangered", "Endangered", hsl(*NV["Endangered"])), ("Vulnerable", "Vulnerable", hsl(*NV["Vulnerable"])),
           ("Rare", "Rare (restricted distribution)", hsl(*NV["Rare (restricted distribution)"])), ("Depleted", "Depleted", hsl(*NV["Depleted"])),
           ("Least Concern", "Least concern", hsl(*NV["Least concern"])), ("Not applicable", "Unknown / not assessed", hsl(*NV["Unknown / not assessed"]))]
S["native-vegetation"] = ({"color": "#999999", "categories": cats("status", nv_vals), "communityShade": {
    "fields": ["evc", "evc_name", "bioregion"], "families": {v: NV_FAMILIES[l] for v, l, _ in nv_vals},
    "note": "v6.12 native-vegetation-legend.js: status picks the HSL family, an FNV-1a hash of evc|evc name|bioregion picks h/s/l inside it. Outline = fill x 0.55."}}, OLD, {})
S["birds-bats"] = ({"color": "#a47158", "outline": "#232323", "outlineWidth": 0, "radius": 3, "categories": cats("old_layer", [(n, l, c) for n, (l, c) in BIRDS.items()], polygon=False)},
                   OLD, {"notes": "Colours per old layer 393-402 (QGIS single symbols, 2 mm points). The v6.12 raw-fauna Probable/Precautionary ranking is not in these tiles."})
S["brolga-breeding-records"] = ({"color": "#ff1493", "outline": "#172c25", "outlineWidth": 1.6, "halo": "#ffffff", "haloWidth": 2.2, "radius": 6.5}, OLD, {})
S["brolga-sighting-records"] = ({"color": "#ffdf00", "outline": "#172c25", "outlineWidth": 1.6, "halo": "#ffffff", "haloWidth": 2.2, "radius": 6.5}, OLD, {})
S["brolga-breeding-wetlands"] = poly("#ff00e6") + ({},)
S["wetlands-international"] = poly("#ff9e17") + ({},)
S["wetlands-national"] = poly("#7d8b8f") + ({},)
S["wetlands-state"] = poly("#ff0000") + ({},)
S["brolga-flocking-areas"] = poly("#f3a6b2", outline="#6f2f5f") + ({},)
S["brolga-screening"] = poly("#0006fd") + ({},)
S["restricted-biodiversity"] = poly("#becf50") + ({},)
S["key-biodiversity-areas"] = poly("#8d5a99") + ({},)
S["heritage-register"] = poly("#729b6f", outline="#232323", width=1.4) + ({},)
S["heritage-inventory"] = poly("#a47158", outline="#232323", width=1.4) + ({},)
S["cultural-heritage-sensitivity"] = poly("#000dff", outline="#232323", width=1.4) + ({"defaultOpacity": 0.26, "notes": "QGIS layer opacity .412 x symbol alpha .628 = .26."},)
S["airports"] = ({"color": "#39ff14", "outline": "#0c5e25", "outlineWidth": 1.2, "radius": 6}, OLD, {})
S["airport-buffers-5km"] = ({"color": "#22d3ee", "outline": "#00d9ff", "outlineWidth": 3, "fillOpacity": 0.12}, OLD,
                            {"notes": "v6.12 airport-layers.js: ring #00d9ff weight 3, interior #22d3ee at 12%; runway lines were #ff0006."})
S["mining-licences"] = ({"color": "#85b66f", "fillOpacity": 0.14, "outlineWidth": 1.5, "categories": cats("layer", [
    ("min", "Mining licences - current", "#d23737", {"outline": "#d23737"}), ("rl", "Retention licences - current", "#914bb4", {"outline": "#914bb4"}),
    ("pl", "Prospecting licences - current", "#2878cd", {"outline": "#2878cd"}), ("el", "Exploration licences - current", "#d79b14", {"outline": "#d79b14"}),
    ("ewa", "Quarry work authorities - current", "#61758d", {"outline": "#35404e", "outlineWidth": 2.2})])}, OLD,
    {"notes": "Old 421-425 (QGIS: fill 14%, same-colour outline); quarry #61758d/#35404e from v6.12 web-vectors.js."})
S["mineral-sands"] = poly("#85b66f") + ({},)
S["road-buffers-250m"] = ({"color": "#ff9e17", "width": 500, "widthUnits": "metres", "lineOpacity": 0.28}, OLD, {"defaultOpacity": 0.28})
S["watercourses"] = ({"color": "#beb297", "width": 200, "widthUnits": "metres"}, OLD, {"defaultOpacity": 0.52})
S["wind-farm-exclusion-areas"] = poly("#e77148", fill_opacity=0.35) + ({},)
S["elevation-contours"] = ({"color": "#e5b636", "width": 1}, OLD, {})
S["reference-areas-refined"] = poly("#ff0012", outline="#ff0012", width=1.5, fill_opacity=0) + ({},)
S["reference-areas-all"] = poly("#a47158") + ({},)
S["reference-areas-broad"] = poly("#ffffff", outline="#ffffff", width=1.5, fill_opacity=0) + ({},)
S["building-points"] = ({"color": "#3f7ca6", "outline": "#3f7ca6", "radius": 3}, OLD, {})
S["building-cluster-centres"] = ({"color": "#3f7ca6", "outline": "#3f7ca6", "radius": 4}, OLD, {})
S["building-buffers-1km"] = ({"color": "#3c78dc", "outline": "#3c78dc", "outlineWidth": 1, "fillOpacity": 0.28, "ramp": {"field": "count_150m", "type": "step", "stops": [
    [2, "#f7fbff"], [3, "#e2edf8"], [4, "#cde0f1"], [5, "#afd1e7"], [6, "#89bedc"], [7, "#60a6d2"], [8, "#3e8ec4"], [9, "#2272b5"], [10, "#0a549e"], [11, "#08306b"], [12, "#3c78dc"]]}},
    OLD, {"notes": "QGIS categories on count_150m (Blues 2-11, then #3c78dc), symbol alpha .28, outline #3c78dc at 71%; class 2 was switched off in QGIS."})

PLANNED = {"wind-value-power-price": {"ramp": WIND_RAMP, "opacity": 0.377}, "wind-speed-blended-150m": {"ramp": WIND_RAMP, "opacity": 0.516},
           "wind-speed-day-150m": {"ramp": WIND_RAMP}, "wind-speed-night-150m": {"ramp": WIND_RAMP}, "wind-shear-alpha": {"ramp": WIND_RAMP},
           "telecom-buffer": {"color": "#e81414"}}

nold = nnew = 0
for l in cfg["layers"]:
    c = l.get("catalog")
    if not c:
        continue
    if l["id"] in S:
        style, src, extra = S[l["id"]]
        if style is not None:
            c["style"] = style
        c.update(extra)
        c["colorSource"] = src
    else:
        c["colorSource"] = NEW
    c.setdefault("defaultOpacity", 0.7 if c["kind"] == "fill" else 1.0)
    if l["id"] == "land-use":
        c["style"]["fillOpacity"] = 0.22
        c["style"]["shadeBy"] = "lu_category"
    nold += c["colorSource"] == OLD
    nnew += c["colorSource"] == NEW
for p in cfg["planned"]:
    if p["id"] in PLANNED:
        p["style"] = PLANNED[p["id"]]
        p["colorSource"] = OLD
        nold += 1
    else:
        p["colorSource"] = NEW
        nnew += 1

# Tile changes needed for the old styling (rebuilds pick these up through the config hash).
for l in cfg["layers"]:
    if l["id"] == "birds-bats":
        l["sql"] = l["sql"].replace("'{tag}' AS source_grid", "CAST('{tag}' AS INTEGER) AS old_layer")
        l["source"]["tag"] = "393"
        for e in l["extra_sources"]:
            e["tag"] = re.search(r"layer-0(\d+)", e["path"]).group(1)
        for i in l["catalog"]["identify"]:
            if i["field"] == "source_grid":
                i.update(field="old_layer", label="Old layer id")
    if l["id"] in ("brolga-breeding-records", "brolga-sighting-records"):
        l["sql"] = l["sql"].replace("'{tag}' AS source_grid", "CAST('{tag}' AS INTEGER) AS old_layer")
        l["source"]["tag"] = str(l["old_id"])
        for e in l["extra_sources"]:
            e["tag"] = re.search(r"layer-0(\d+)", e["path"]).group(1)
        for i in l["catalog"]["identify"]:
            if i["field"] == "source_grid":
                i.update(field="old_layer", label="Old layer id")
    if l["id"] == "planning-overlays" and "overlay_prefix" not in l["sql"]:
        prefix = "CASE " + " ".join(f"WHEN zone_code LIKE '{k}%' THEN '{k}'" for k in sorted(OVERLAY, key=len, reverse=True)) + " ELSE 'OTHER' END AS overlay_prefix, "
        l["sql"] = l["sql"].replace("SELECT zone_code AS overlay_code,", "SELECT zone_code AS overlay_code, " + prefix)
        for b in l.get("bands", []):
            b["fields"] = ["overlay_code", "overlay_prefix", "family"]
    if l["id"] == "planning-zones":
        case = "CASE " + " ".join("WHEN CODE_PARENT IN (" + ",".join(f"'{c}'" for c in codes) + f") THEN '{name}'" for name, _, codes in ZONES) + " ELSE 'Other / unclassified zone' END AS family"
        l["sql"] = re.sub(r"CASE WHEN CODE_PARENT.*?END AS family", case, l["sql"])
    if l["id"] in ("properties", "properties-full"):
        area = "property_area_ha" if l["id"] == "properties" else "(ST_Area(geom) / 10000.0)"
        band = "CASE WHEN {a} < 1 THEN -3 WHEN {a} < 4 THEN -2 WHEN {a} < 10 THEN -1 ".format(a=area) + " ".join(
            f"WHEN {area} < {PROP_BOUNDS[k + 1]:.6f} THEN {k}" for k in range(19)) + " ELSE 19 END AS area_band"
        l["sql"] = re.sub(r"CASE WHEN .*? END AS area_band", band, l["sql"])

P.write_text(json.dumps(cfg, indent=2, ensure_ascii=False), encoding="utf-8")
print("groups:", len(groups), " old colours:", nold, " new colours:", nnew)


def show(parent, depth):
    items = [("g", g["order"], g) for g in groups if g["parent"] == parent]
    items += [("l", c["order"], c) for c, _, _ in entries if c.get("group") == parent]
    for kind, o, x in sorted(items, key=lambda t: t[1]):
        print("  " * depth + ("[" + x["name"] + "]" if kind == "g" else x["name"] + "  (" + x.get("colorSource", "") + ")"))
        if kind == "g":
            show(x["id"], depth + 1)
show(None, 0)
