"""Draws the decoded State border tile lines (before / after) per check window, over the ABS state polygons in grey,
and prints numeric checks. Args: borders.json ste.gpkg out_dir"""
import json, sys
from pathlib import Path
from PIL import Image, ImageDraw
import pyogrio, shapely
data = json.load(open(sys.argv[1], encoding="utf-8"))
ste = pyogrio.read_dataframe(sys.argv[2])
ste = ste[~ste.geometry.isna()]
out = Path(sys.argv[3]); out.mkdir(parents=True, exist_ok=True)
W = H = 420
panels = [("vic", "old"), ("vic", "new"), ("qld", "old"), ("qld", "new"), ("nsw", "old"), ("nsw", "new")]
windows = sorted({k.split("-", 2)[2] for k in data})
colors = {"vic": (37, 99, 235), "qld": (217, 119, 6), "nsw": (220, 38, 38)}
def lines_of(geom):
    t = geom["type"]; c = geom["coordinates"]
    return [c] if t == "LineString" else c if t == "MultiLineString" else []
for win in windows:
    any_key = next(k for k in data if k.endswith(win))
    w, s, e, n = data[any_key]["window"]
    sx = W / (e - w); sy = H / (n - s); k = min(sx, sy)
    tx = lambda x, y: ((x - w) * k, (n - y) * k)
    img = Image.new("RGB", (W * len(panels) + 10 * (len(panels) - 1), H + 24), "white")
    box = shapely.box(w, s, e, n)
    for i, (st, when) in enumerate(panels):
        pane = Image.new("RGB", (W, H), "white"); d = ImageDraw.Draw(pane); ox = 0
        for g in ste.geometry:
            gg = shapely.clip_by_rect(g, w, s, e, n)
            for p in shapely.get_parts(gg):
                if p.geom_type != "Polygon": continue
                d.polygon([(ox + a, b) for a, b in (tx(x, y) for x, y in p.exterior.coords)], fill=(236, 236, 236), outline=(190, 190, 190))
        key = f"{st}-{when}-{win}"
        label = f"{st.upper()} {'before' if when == 'old' else 'after'}"
        if key not in data:
            label += " (no layer)"
        else:
            for f in data[key]["features"]:
                for ln in lines_of(f["geometry"]):
                    pts = [(ox + a, b) for a, b in (tx(x, y) for x, y in ln)]
                    if len(pts) > 1: d.line(pts, fill=colors[st], width=3)
        d.rectangle([0, 0, W - 1, H - 1], outline=(120, 120, 120))
        img.paste(pane, (i * (W + 10), 0))
        ImageDraw.Draw(img).text((i * (W + 10) + 4, H + 6), f"{label} - {win} z{data.get(key, data[any_key])['zoom']}", fill="black")
    img.save(out / f"tiles-{win}.png")
# Numeric checks on the new tiles: no vertex outside the state's own side of the land borders.
def verts(key):
    for f in data.get(key, {"features": []})["features"]:
        for ln in lines_of(f["geometry"]):
            yield from ln
res = {}
for when in ("old", "new"):
    res[f"nsw-{when}: vertices west of 140.99 (QLD-SA or VIC-SA lines)"] = sum(1 for win in ("cameron-corner", "vic-sa-nsw-corner") for x, y in verts(f"nsw-{when}-{win}") if x < 140.99)
    res[f"qld-{when}: vertices south of -29.2 (not Queensland)"] = sum(1 for win in ("cameron-corner", "australia-se") for x, y in verts(f"qld-{when}-{win}") if y < -29.2)
res["vic-new: vertices north of -33.97 (not Victoria)"] = sum(1 for win in ("vic-sa-nsw-corner", "australia-se") for x, y in verts(f"vic-new-{win}") if y > -33.97)
res["vic-new: vertices west of 140.95 (SA side)"] = sum(1 for win in ("vic-sa-nsw-corner",) for x, y in verts(f"vic-new-{win}") if x < 140.95)
for st in ("vic", "qld", "nsw"):
    for win in ("port-phillip", "moreton-bay", "kgari", "sydney"):
        res[f"{st}-new {win}: features / vertices"] = (len(data.get(f"{st}-new-{win}", {"features": []})["features"]), sum(1 for _ in verts(f"{st}-new-{win}")))
print(json.dumps(res, indent=1))
json.dump(res, open(out / "tile-checks.json", "w"), indent=1)
