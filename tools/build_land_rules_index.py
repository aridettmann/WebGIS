"""Build the land rules index (web-gis-data/index/land-rules.sqlite): the source shapes of the rules that cut
the land available for turbines (docs/aoi-model.md, "Turbines and available land contract").

    features(key TEXT, id TEXT, kind TEXT, cx INTEGER, cy INTEGER,
             minx REAL, miny REAL, maxx REAL, maxy REAL, g TEXT)
    INDEX features_cell(key, cx, cy)            -- the bbox lookup
    meta(key TEXT PRIMARY KEY, value TEXT)

One row per source shape, or per piece of it: a shape larger than one 0.05° cell is cut at the cell lines
(buffering the pieces and joining them gives exactly the buffer of the whole shape, so nothing is lost),
which keeps every row smaller than a cell. `cx, cy` is the cell of the row's lower-left corner, so a box query
reads the cells of the box plus one cell to the left and below. `g` is a GeoJSON geometry (lon/lat GDA2020,
EPSG:7844, 6 decimals, about 10 cm), stored as text so the server can send it without parsing it.

Rules (key: what, source, old app layer):
  wetlands            wetland polygons: modelled Brolga breeding wetlands (408) and wetlands of international /
                      national / state significance (409, 410, 411). The row id starts with the old layer number
                      ("408:17", "411:5:2" for a piece), so the two families (and the three significances) can be
                      told apart; a wetland cut into pieces shares the "<layer>:<fid>" part.
  watercourses        mapped watercourse lines, major and high hierarchy (431)
  transmission        electricity transmission lines (448), clipped to Victoria and its borders
  roads               named road centre-lines (430). The old layer is called "Road 250m buffer" but holds the
                      centre-lines; the old app buffered them by the rule's distance (200 m).
  airports            airport centres: the middle vertex of each runway (384, as the 5 km display layer) and
                      each airport point (387). Points; the app draws circles of the rule's distance.
  brolgaGoldenPlains  Golden Plains 2023 Brolga buffers (old local layer 10001), polygons used as drawn
  brolgaWillatook     Willatook Brolga published 2026 areas (old local layers 10009-10011), polygons as drawn

Reference shapes (shown in the Brolga & wetlands section; they never cut land):
  brolgaBreeding      Brolga breeding records, Breeding 100 and 25 as one category (403, 404), points; column `a`
                      keeps {year, date, accM} (start_year, startdate, max_acc_km x 1000); "25"/"100" are the
                      source's accuracy classes (under / at least 500 m), not ages
  brolgaSightings     Brolga sighting records, Sighting 100 and 25 as one category (405, 406), points
  brolgaFlocking      Brolga flocking areas (420), polygons (a land rule since 21 Nov 2026)
  substationOutlines  existing substation footprints (446, KML lines), with {name}
Transmission rows keep {name, kv} in column `a` (capacitykv) for the Grid section's "Nearest line: 220 kV, 4.2 km".

    python tools/build_land_rules_index.py                  # all rules, default sources
    python tools/build_land_rules_index.py --force          # replace an existing index
    python tools/build_land_rules_index.py --out <scratch>/land-rules.sqlite --only airports,wetlands

Queensland (7 Dec 2026): `--state qld` builds the same keys from Queensland and national downloads into a separate
file, land-rules-qld.sqlite beside Victoria's (the server reads it for boxes inside its meta `bounds`). Victoria's
file is never touched. The mapping from Victoria's sources is in QLD_NOTES below and in docs/decisions.md
("Queensland land rules"):

    python tools/build_land_rules_index.py --state qld                       # default downloads folder
    python tools/build_land_rules_index.py --state qld --downloads <dir> --out <scratch>/land-rules-qld.sqlite

Sources are only read. The index is written to a temporary file next to the target and renamed into place at
the end; an existing index is replaced only with --force. Runs under QGIS's Python (GDAL `osgeo`); started
with ordinary `python` it re-starts itself there (see qgis_python.py). No network access.
"""
import argparse
import json
import math
import os
import sqlite3
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from qgis_python import ensure_osgeo  # noqa: E402

REPO = Path(__file__).resolve().parent.parent
CELL = 0.05
DECIMALS = 6
SCHEMA = """
CREATE TABLE features(key TEXT NOT NULL, id TEXT NOT NULL, kind TEXT NOT NULL, cx INTEGER NOT NULL, cy INTEGER NOT NULL,
                      minx REAL NOT NULL, miny REAL NOT NULL, maxx REAL NOT NULL, maxy REAL NOT NULL, g TEXT NOT NULL,
                      a TEXT);
CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT);
"""
PROJECTS = Path(r"C:\Users\ari.dettmann_bec\OneDrive - ACCIONA S.A\Documents\Wind Farm Prospecting\01 Projects")
# Old app custom sources (projects.sqlite `sources`, numbers 10001 and 10009-10011), read only.
GOLDEN_PLAINS = PROJECTS / "03 Brolga Wetlands Editor" / "04 Data and outputs" / \
    "Golden_Plains_2023_Brolga_Polygons_2026-10-27_v3" / "Golden Plains 2023 Brolga buffers.gpkg"
WILLATOOK = PROJECTS / "16 Local Web Prospecting Workbench" / "04 Data and outputs" / \
    "Willatook_Brolga_Published_Setbacks_2026-11-10_v1" / "data"
WILLATOOK_FILES = [
    (10009, "Willatook Brolga - Breeding wetland buffers - published 2026.geojson"),
    (10010, "Willatook Brolga - Foraging movement corridors - published 2026.geojson"),
    (10011, "Willatook Brolga - Potential breeding buffers 300m - published 2026.geojson"),
]
#: Same box the transmission tiles are clipped to (Victoria plus border regions).
VIC_BOX = (139.5, -39.6, 150.6, -33.4)
#: Queensland's clip box in catalog/states.json plus about 50 km, so lines and wetlands just over the border count.
QLD_BOX = (137.4, -29.9, 154.3, -8.5)
BOXES = {"vic-box": VIC_BOX, "qld-box": QLD_BOX}
#: Where the Queensland and national downloads are (laid out <state>/<dataset>-<date>/), read only.
DEFAULT_DOWNLOADS = r"C:\Users\ari.dettmann_bec\code\web-gis-data\downloads"
#: Vegetation polygons are simplified by this much (degrees, about 2 m): far below the mapping's own accuracy.
VEG_SIMPLIFY_DEG = 0.00002


def tiles_source(cfg, layer_id):
    entry = next(layer for layer in cfg["layers"] if layer.get("id") == layer_id)
    root = cfg["settings"]["roots"][entry["source"]["root"]]
    return str(Path(root) / entry["source"]["path"]), entry["source"].get("layer")


def sources():
    """[(key, old layer number, path, layer name or None, kind, how)] in build order."""
    cfg = json.loads((REPO / "tools" / "tiles.config.json").read_text(encoding="utf-8"))
    out = []
    for number, lid in ((408, "brolga-breeding-wetlands"), (409, "wetlands-international"), (410, "wetlands-national"),
                        (411, "wetlands-state")):
        path, layer = tiles_source(cfg, lid)
        out.append(("wetlands", number, path, layer, "polygon", "as-is"))
    path, layer = tiles_source(cfg, "watercourses")
    out.append(("watercourses", 431, path, layer, "line", "as-is"))
    path, layer = tiles_source(cfg, "transmission-lines")
    out.append(("transmission", 448, path, layer, "line", "vic-box"))
    path, layer = tiles_source(cfg, "road-buffers-250m")
    out.append(("roads", 430, path, layer, "line", "as-is"))
    path, layer = tiles_source(cfg, "airport-buffers-5km")
    out.append(("airports", 384, path, layer, "point", "runway-middle"))
    path, layer = tiles_source(cfg, "airports")
    out.append(("airports", 387, path, layer, "point", "as-is"))
    out.append(("brolgaGoldenPlains", 10001, str(GOLDEN_PLAINS), "brolga_buffers_2023_p38", "polygon", "as-is"))
    for number, name in WILLATOOK_FILES:
        out.append(("brolgaWillatook", number, str(WILLATOOK / name), None, "polygon", "as-is"))
    # Brolga records (403/404 breeding, 405/406 sightings): the 25 and 100 layers sit beside 403/405 locally.
    path403, layer403 = tiles_source(cfg, "brolga-breeding-records")
    path405, layer405 = tiles_source(cfg, "brolga-sighting-records")
    for key, numbers, path, layer in (("brolgaBreeding", (403, 404), path403, layer403), ("brolgaSightings", (405, 406), path405, layer405)):
        for number in numbers:
            p = Path(path).with_name(f"layer-{number:04d}.gpkg")
            out.append((key, number, str(p), layer, "point", "as-is"))
    path, layer = tiles_source(cfg, "brolga-flocking-areas")
    out.append(("brolgaFlocking", 420, path, layer, "polygon", "as-is"))
    path, layer = tiles_source(cfg, "substation-outlines")
    out.append(("substationOutlines", 446, path, layer, "line", "as-is"))
    return out


def qld_sources(downloads):
    """Queensland's sources for the same rule keys (7 Dec 2026), as (key, id prefix, path or page list, layer, kind,
    how, attribute filter). The prefixes are not Victorian layer numbers, so the two files' ids never meet. Paths that
    are not on this computer leave their rule without data (reported, as for Victoria)."""
    d = Path(downloads)
    qld, au = d / "qld", d / "au"

    def pages(folder):
        return [f"/vsigzip/{p.as_posix()}" for p in sorted(Path(folder).glob("raw/page-*.geojson.gz"))] or [str(Path(folder) / "raw")]

    wim = str(qld / "watercourse-identification-map-2026-12-03" / "watercourse-identification-map.gpkg")
    airports = str(qld / "airports-qld-2026-12-03" / "airports-qld.gpkg")
    return [
        # Watercourses: the Water Act watercourses of the Watercourse Identification Map (drainage features, which the
        # map says are not watercourses, are left out), standing in for Victoria's major and high hierarchy streams.
        ("watercourses", "qld-wim", wim, "watercourse", "line", "as-is", None),
        # Roads: state-controlled roads (TMR) and the heavy-vehicle critical roads, types A and B (TMR), which add the
        # council roads on the freight network. Victoria uses every named road; the app has no centre-lines for the
        # other council roads in Queensland, so they are missing (decisions.md).
        ("roads", "qld-scr", str(qld / "state-controlled-roads-2026-12-03" / "state-controlled-roads.gpkg"),
         "state_controlled_roads", "line", "as-is", None),
        ("roads", "qld-cra", str(qld / "heavy-vehicle-routes-2026-12-03" / "heavy-vehicle-routes.gpkg"),
         "critical_roads", "line", "as-is", None),
        ("roads", "qld-crb", str(qld / "heavy-vehicle-routes-2026-12-03" / "heavy-vehicle-routes.gpkg"),
         "major_roads", "line", "as-is", None),
        # Transmission: Geoscience Australia's lines (national; Victoria's file is an older copy of the same dataset).
        ("transmission", "ga-tx", str(au / "ga-electricity-infrastructure-2026-12-03" / "ga-electricity.gpkg"),
         "transmission_lines", "line", "qld-box", None),
        # Airports: the middle of each airport area (Victoria: airport points), of each runway (Victoria: the middle
        # vertex of each runway) and of each landing ground (mostly station airstrips). Abandoned ones are left out.
        ("airports", "qld-apt", airports, "airport_areas", "point", "centroid", "operational_status <> 'Abandoned'"),
        ("airports", "qld-rwy", airports, "runways", "point", "centroid",
         "feature_type = 'Runway' AND operational_status = 'Operational'"),
        # Station landing grounds (owner, 8 Dec 2026: count them, same score), abandoned ones left out.
        ("airports", "qld-lg", airports, "landing_grounds", "point", "centroid", "operational_status <> 'Abandoned'"),
        # Wetlands: Ramsar sites (international), the Directory of Important Wetlands (national), the wetlands of
        # high ecological significance and the natural palustrine and lacustrine wetlands of the Queensland wetland
        # mapping (both "state", as Victoria's Wetland Inventory). Riverine wetlands are left to the watercourses
        # rule; modified or artificial ones (dams) and mosaics that only "contain" a wetland are left out.
        # See wetlands.ts familyOf for the prefixes.
        ("wetlands", "qld-ramsar", str(au / "ramsar-wetlands-2026-12-03" / "ramsar-wetlands.gpkg"), None, "polygon", "qld-box", None),
        ("wetlands", "qld-diwa", str(qld / "diwa-qld-2026-12-03" / "diwa-qld.gpkg"), "diwa_qld", "polygon", "as-is", None),
        ("wetlands", "qld-hes", str(qld / "wetland-protection-areas-2026-12-03" / "wetland-protection-areas.gpkg"),
         "wetland_protection_areas", "polygon", "as-is", None),
        ("wetlands", "qld-wet", pages(qld / "wetlands-qld-2026-12-03" / "wetland-areas"), None, "polygon", "as-is",
         "eco_wsys_h IN ('PAL', 'LAC') AND hyd_mod_h = 'H1'"),
        # Native vegetation: remnant regional ecosystems with their biodiversity status (Victoria: EVCs with their
        # bioregional conservation status). A category rule: the status is the category. The download also holds
        # non-remnant polygons; they are left out.
        ("vegetation", "qld-re", pages(qld / "regional-ecosystems-remnant-2026-12-03"), None, "polygon", "as-is",
         "vm_poly <> 'non-remnant'"),
        # Cultural heritage: Queensland heritage register places (Victoria: register, inventory and sensitivity).
        ("heritage", "qld-hr", str(qld / "heritage-register-2026-12-03" / "heritage-register.gpkg"), "heritage_register",
         "polygon", "as-is", None),
    ]


def default_output():
    try:
        cfg = json.loads((REPO / "webgis.config.json").read_text(encoding="utf-8"))
        return cfg["landRulesIndexPath"]
    except (OSError, KeyError, ValueError):
        return r"C:\Users\ari.dettmann_bec\code\web-gis-data\index\land-rules.sqlite"


def parse_args(argv):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--state", default="vic", choices=["vic", "qld"], help="vic (land-rules.sqlite) or qld (land-rules-qld.sqlite)")
    p.add_argument("--downloads", default=DEFAULT_DOWNLOADS, help="Queensland and national downloads (--state qld)")
    p.add_argument("--out", default=None)
    p.add_argument("--force", action="store_true", help="replace an existing index")
    p.add_argument("--only", default="", help="comma-separated rule keys (testing, or with --update)")
    p.add_argument("--update", action="store_true",
                   help="rebuild only the --only keys and swap them into the existing --out file in one transaction")
    p.add_argument("--version", default=None, help="land_rules_version for meta; default land-rules-<today>")
    args = p.parse_args(argv)
    if args.out is None:
        base = Path(default_output())
        args.out = str(base if args.state == "vic" else base.with_name(f"land-rules-{args.state}.sqlite"))
    return args


# ---------------------------------------------------------------------------------------------
# Geometry helpers (pure Python where possible, so they are unit-tested without GDAL).
# ---------------------------------------------------------------------------------------------
def r6(v):
    return round(v, DECIMALS)


def clean_line(points):
    """Rounded points without consecutive repeats; None when fewer than two remain."""
    out = []
    for x, y in points:
        p = [r6(x), r6(y)]
        if not out or out[-1] != p:
            out.append(p)
    return out if len(out) >= 2 else None


def clean_ring(points):
    """Rounded closed ring without consecutive repeats; None when it has no area left."""
    out = clean_line(points)
    if not out:
        return None
    if out[0] != out[-1]:
        out.append(list(out[0]))
    return out if len(out) >= 4 else None


def cell_of(minx, miny):
    return math.floor(minx / CELL), math.floor(miny / CELL)


def cells_needed(minx, miny, maxx, maxy):
    """Cell boxes a shape is cut into, or None when it fits in one cell's size already."""
    if maxx - minx <= CELL and maxy - miny <= CELL:
        return None
    boxes = []
    for i in range(math.floor(minx / CELL), math.floor(maxx / CELL) + 1):
        for j in range(math.floor(miny / CELL), math.floor(maxy / CELL) + 1):
            boxes.append((i * CELL, j * CELL, (i + 1) * CELL, (j + 1) * CELL))
    return boxes


def middle_vertex(points):
    """The runway centre the 5 km display layer uses: ST_PointN(geom, (n + 1) / 2), 1-based."""
    return points[(len(points) + 1) // 2 - 1]


# ---------------------------------------------------------------------------------------------
# GDAL part.
# ---------------------------------------------------------------------------------------------
def geojson_parts(g, ogr):
    """(kind, GeoJSON geometry dict) for one OGR geometry, flattened to simple parts; [] when empty."""
    t = ogr.GT_Flatten(g.GetGeometryType())
    if t == ogr.wkbPoint:
        return [("point", {"type": "Point", "coordinates": [r6(g.GetX()), r6(g.GetY())]})]
    if t == ogr.wkbLineString:
        line = clean_line(g.GetPoints() or [])
        return [("line", {"type": "LineString", "coordinates": line})] if line else []
    if t == ogr.wkbPolygon:
        rings = []
        for k in range(g.GetGeometryCount()):
            ring = clean_ring(g.GetGeometryRef(k).GetPoints() or [])
            if ring is None:
                if k == 0:
                    return []
                continue
            rings.append(ring)
        return [("polygon", {"type": "Polygon", "coordinates": rings})] if rings else []
    if t in (ogr.wkbMultiPoint, ogr.wkbMultiLineString, ogr.wkbMultiPolygon, ogr.wkbGeometryCollection):
        out = []
        for k in range(g.GetGeometryCount()):
            out.extend(geojson_parts(g.GetGeometryRef(k), ogr))
        return out
    return []


def bbox_of(geometry):
    xs, ys = [], []

    def walk(c):
        if c and isinstance(c[0], (int, float)):
            xs.append(c[0]); ys.append(c[1])
        else:
            for x in c:
                walk(x)
    walk(geometry["coordinates"])
    return min(xs), min(ys), max(xs), max(ys)


def record_attributes(feat):
    """What a Brolga record row keeps besides its point (column `a`, JSON): the year and date it was made
    (`start_year`, `startdate`) and its stated location accuracy in metres (`max_acc_km`), when the source has them.
    Nothing personal (no observer, no notes)."""
    names = {feat.GetFieldDefnRef(i).GetName() for i in range(feat.GetFieldCount())}
    out = {}
    if "start_year" in names and feat.IsFieldSetAndNotNull("start_year"):
        out["year"] = int(feat.GetField("start_year"))
    if "startdate" in names and feat.IsFieldSetAndNotNull("startdate"):
        out["date"] = str(feat.GetField("startdate"))[:10]
    if "max_acc_km" in names and feat.IsFieldSetAndNotNull("max_acc_km"):
        out["accM"] = round(float(feat.GetField("max_acc_km")) * 1000)
    return json.dumps(out, separators=(",", ":")) if out else None


def line_attributes(feat):
    """Transmission lines and substation outlines keep their name and voltage (column `a`): {name, kv}."""
    names = {feat.GetFieldDefnRef(i).GetName().lower(): feat.GetFieldDefnRef(i).GetName() for i in range(feat.GetFieldCount())}
    out = {}
    if "name" in names and feat.IsFieldSetAndNotNull(names["name"]):
        out["name"] = str(feat.GetField(names["name"])).strip()[:120]
    elif "feature_name" in names and feat.IsFieldSetAndNotNull(names["feature_name"]):  # Geoscience Australia's own names
        out["name"] = str(feat.GetField(names["feature_name"])).strip()[:120]
    kv = names.get("capacitykv") or names.get("capacity_kv")
    if kv and feat.IsFieldSetAndNotNull(kv):
        try:
            out["kv"] = float(feat.GetField(kv))
        except (TypeError, ValueError):
            pass
    return json.dumps(out, separators=(",", ":")) if out else None


def field_map(feat):
    return {feat.GetFieldDefnRef(i).GetName().lower(): feat.GetFieldDefnRef(i).GetName() for i in range(feat.GetFieldCount())}


def text_field(feat, names, *candidates):
    for c in candidates:
        if c in names and feat.IsFieldSetAndNotNull(names[c]):
            v = str(feat.GetField(names[c])).strip()
            if v:
                return v[:160]
    return None


#: Queensland's category layers (catalogue ids in catalog/qld/layers.json), as @webgis/geometry/rules names them.
QLD_VEGETATION_LAYER = "qld-regional-ecosystems"
QLD_HERITAGE_LAYER = "qld-heritage-register"


def re_status(value):
    """A remnant regional ecosystem polygon's biodiversity status in plain words, from the source's code. A polygon
    mapped as a mix ("NC/OC/E") takes the most threatened status in it: 'Endangered' (E), 'Of concern' (OC), else
    'No concern at present' (NC); 'Not stated' when it has none."""
    codes = {c.strip().upper() for c in str(value or "").split("/")}
    if "E" in codes:
        return "Endangered"
    if "OC" in codes:
        return "Of concern"
    if "NC" in codes:
        return "No concern at present"
    return "Not stated"


def category_attributes(key, feat):
    """Queensland category rule rows (column `a`): the catalogue layer and the category the rule keeps out."""
    names = field_map(feat)
    if key == "vegetation":
        out = {"layer": QLD_VEGETATION_LAYER,
               "status": re_status(text_field(feat, names, "bd_status")),
               "re": text_field(feat, names, "re1", "re_label", "re")}
    else:
        out = {"layer": QLD_HERITAGE_LAYER, "name": text_field(feat, names, "placename", "name")}
    return json.dumps({k: v for k, v in out.items() if v is not None}, separators=(",", ":"))


def split_line(lo, hi):
    """The cell line nearest the middle of [lo, hi] strictly inside it, or None when [lo, hi] lies within one cell."""
    eps = 1e-9  # a shape that ends on a cell line (within rounding) is not cut there again
    inside = [i for i in range(math.floor(lo / CELL), math.ceil(hi / CELL) + 1) if lo + eps < i * CELL < hi - eps]
    if not inside:
        return None
    mid = (lo + hi) / 2
    return min(inside, key=lambda i: abs(i * CELL - mid)) * CELL


def split_at_cell_lines(g, ogr):
    """A geometry cut at the cell lines into pieces that each lie within one cell, by halving it again and again along
    the cell line nearest its middle. Gives the same pieces as cutting it by every cell, but a large shape (a river
    wetland across hundreds of cells) is only intersected about log(cells) times per vertex, not once per cell."""
    out, todo = [], [g]
    while todo:
        piece = todo.pop()
        minx, maxx, miny, maxy = piece.GetEnvelope()
        x, y = split_line(minx, maxx), split_line(miny, maxy)
        if x is None and y is None:
            out.append(piece)
            continue
        if x is not None and (y is None or maxx - minx >= maxy - miny):
            halves = ((minx - 1, miny - 1, x, maxy + 1), (x, miny - 1, maxx + 1, maxy + 1))
        else:
            halves = ((minx - 1, miny - 1, maxx + 1, y), (minx - 1, y, maxx + 1, maxy + 1))
        for b in halves:
            box = ogr.CreateGeometryFromWkt("POLYGON(({0} {1},{2} {1},{2} {3},{0} {3},{0} {1}))".format(*b))
            part = piece.Intersection(box)
            if part is not None and not part.IsEmpty():
                todo.append(part)
    return out


def feature_rows(feat, key, kind, how, fid, to_lonlat, clip, ogr):
    """The index rows of one source feature (cut at cell lines when larger than a cell) and whether it was cut."""
    g = feat.GetGeometryRef()
    if g is None or g.IsEmpty():
        return [], 0
    g = g.Clone()
    g.FlattenTo2D()
    if to_lonlat is not None:
        g.Transform(to_lonlat)
    if key in ("brolgaBreeding", "brolgaSightings"):
        attrs = record_attributes(feat)
    elif key in ("transmission", "substationOutlines"):
        attrs = line_attributes(feat)
    elif key in ("vegetation", "heritage"):
        attrs = category_attributes(key, feat)
    else:
        attrs = None
    if how == "runway-middle":
        if ogr.GT_Flatten(g.GetGeometryType()) != ogr.wkbLineString or g.GetPointCount() == 0:
            return [], 0
        x, y = middle_vertex(g.GetPoints())
        g = ogr.Geometry(ogr.wkbPoint)
        g.AddPoint_2D(x, y)
    elif how == "centroid":
        g = g.PointOnSurface()  # inside the area even when it is not convex
        if g is None or g.IsEmpty():
            return [], 0
    elif how in clip and not g.Intersects(clip[how]):
        return [], 0
    if key == "vegetation" and kind == "polygon":
        simpler = g.SimplifyPreserveTopology(VEG_SIMPLIFY_DEG)
        if simpler is not None and not simpler.IsEmpty():
            g = simpler
    minx, maxx, miny, maxy = g.GetEnvelope()
    boxes = cells_needed(minx, miny, maxx, maxy) if kind != "point" else None
    pieces = [g] if boxes is None else split_at_cell_lines(g, ogr)
    out, k = [], 0
    for piece in pieces:
        for part_kind, geometry in geojson_parts(piece, ogr):
            if part_kind != kind:
                continue  # a cut polygon can leave a stray edge or point on the cell line
            bx = bbox_of(geometry)
            cx, cy = cell_of(bx[0], bx[1])
            pid = fid if (boxes is None and k == 0 and len(pieces) == 1) else f"{fid}:{k}"
            k += 1
            out.append((key, pid, kind, cx, cy, *bx, json.dumps(geometry, separators=(",", ":")), attrs))
    return out, int(boxes is not None)


def update(args):
    """Rebuilds the --only keys into a temporary file, then replaces those keys' rows (and their source entries in
    meta) in the existing index in one transaction: the other rules are left as they are. A reader sees the old rows
    or the new ones, never a mix."""
    out = Path(args.out)
    keys = [k.strip() for k in args.only.split(",") if k.strip()]
    if not keys:
        raise SystemExit("--update needs --only <keys>.")
    if not out.exists():
        raise SystemExit(f"{out} does not exist: build it first (without --update).")
    part = out.with_name(out.name + ".part.sqlite")
    part.unlink(missing_ok=True)
    build(argparse.Namespace(**{**vars(args), "out": str(part), "force": True, "update": False}))
    db = sqlite3.connect(out, isolation_level=None)  # transactions by hand
    try:
        db.execute("ATTACH DATABASE ? AS part", (str(part),))
        db.execute("BEGIN")
        marks = ",".join("?" * len(keys))
        db.execute(f"DELETE FROM features WHERE key IN ({marks})", keys)
        db.execute(f"INSERT INTO features SELECT * FROM part.features WHERE key IN ({marks})", keys)
        old = dict(db.execute("SELECT key, value FROM meta"))
        new = dict(db.execute("SELECT key, value FROM part.meta"))
        for k, v in old.items():  # the replaced keys' old source entries go
            if k.startswith("source_") and json.loads(v).get("key") in keys:
                db.execute("DELETE FROM meta WHERE key = ?", (k,))
        for k, v in new.items():
            if k.startswith("source_") or k in ("land_rules_version", "built_at"):
                db.execute("INSERT OR REPLACE INTO meta VALUES(?, ?)", (k, v))
        counts = dict(db.execute("SELECT key, count(*) FROM features GROUP BY key"))
        db.execute("INSERT OR REPLACE INTO meta VALUES('counts', ?)", (json.dumps(counts, sort_keys=True),))
        db.execute("COMMIT")
        db.execute("DETACH DATABASE part")
    finally:
        db.close()
    part.unlink(missing_ok=True)
    print(f"Updated {out}: {', '.join(keys)} replaced; rows {counts}")


def build(args):
    from osgeo import gdal, ogr, osr
    gdal.UseExceptions()
    ogr.UseExceptions()

    out = Path(args.out)
    if out.exists() and not args.force:
        raise SystemExit(f"{out} exists. Use --force to replace it.")
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_name(out.name + ".building")
    for extra in ("", "-journal", "-wal", "-shm"):
        Path(str(tmp) + extra).unlink(missing_ok=True)

    only = {k.strip() for k in args.only.split(",") if k.strip()}
    lonlat = osr.SpatialReference()
    lonlat.ImportFromEPSG(7844)
    lonlat.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    clip = {how: ogr.CreateGeometryFromWkt("POLYGON(({0} {1},{2} {1},{2} {3},{0} {3},{0} {1}))".format(*box))
            for how, box in BOXES.items()}

    db = sqlite3.connect(tmp)
    db.executescript("PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF;" + SCHEMA)
    meta = {}
    counts = {}
    started = time.time()
    all_sources = sources() if args.state == "vic" else qld_sources(args.downloads)
    for key, number, path, layer_name, kind, how, *rest in all_sources:
        where = rest[0] if rest else None
        if only and key not in only:
            continue
        t0 = time.time()
        paths = path if isinstance(path, list) else [path]
        shown = paths[0] if len(paths) == 1 else f"{Path(paths[0].replace('/vsigzip/', '')).parent} ({len(paths)} pages)"
        if not all(Path(p.replace("/vsigzip/", "")).exists() for p in paths):
            print(f"  {key} {number}: source not found, rule left without data: {shown}")
            meta[f"source_{number}"] = json.dumps({"key": key, "path": shown, "missing": True})
            continue
        rows, read, cut, batch = 0, 0, 0, []
        for page in paths:
            ds = gdal.OpenEx(page, gdal.OF_VECTOR | gdal.OF_READONLY)
            layer = ds.GetLayerByName(layer_name) if layer_name else ds.GetLayer(0)
            if layer is None:
                raise SystemExit(f"{key}: layer {layer_name!r} not found in {page}")
            if where:
                layer.SetAttributeFilter(where)
            src = layer.GetSpatialRef()
            if src is None:
                src = osr.SpatialReference()
                src.ImportFromEPSG(4326)  # GeoJSON without a crs member is lon/lat (RFC 7946)
            src.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
            to_lonlat = None if src.IsSame(lonlat) else osr.CoordinateTransformation(src, lonlat)
            layer.ResetReading()
            for feat in layer:
                read += 1
                # A source in pages numbers its features within each page: the running count keeps ids unique.
                fid = f"{number}:{feat.GetFID() if len(paths) == 1 else read}"
                made, was_cut = feature_rows(feat, key, kind, how, fid, to_lonlat, clip, ogr)
                cut += was_cut
                batch.extend(made)
                if len(batch) >= 20000:
                    db.executemany("INSERT INTO features VALUES(?,?,?,?,?,?,?,?,?,?,?)", batch)
                    rows += len(batch)
                    batch.clear()
            ds = None
        db.executemany("INSERT INTO features VALUES(?,?,?,?,?,?,?,?,?,?,?)", batch)
        rows += len(batch)
        counts[key] = counts.get(key, 0) + rows
        date = datetime.fromtimestamp(Path(paths[0].replace("/vsigzip/", "")).stat().st_mtime).strftime("%Y-%m-%d")
        meta[f"source_{number}"] = json.dumps({"key": key, "path": shown, "layer": layer_name, "date": date, "where": where,
                                               "features_read": read, "rows": rows, "cut": cut, "how": how})
        print(f"  {key} {number}: {read:,} features -> {rows:,} rows ({cut:,} cut at cell lines) "
              f"in {time.time() - t0:.0f} s", flush=True)
    db.execute("CREATE INDEX features_cell ON features(key, cx, cy)")
    prefix = "land-rules" if args.state == "vic" else f"land-rules-{args.state}"
    version = args.version or f"{prefix}-{datetime.now().strftime('%Y-%m-%d')}"
    meta.update({
        "land_rules_version": version,
        "counts": json.dumps(counts, sort_keys=True),
        "cell_deg": str(CELL),
        "coordinates": f"lon/lat GDA2020 (EPSG:7844), {DECIMALS} decimals",
        "built_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "built_by": "tools/build_land_rules_index.py",
        "state": args.state,
    })
    if args.state == "qld":
        # The server reads this file only for boxes that meet these bounds (stateIndexes.ts indexBox).
        meta["bounds"] = ",".join(str(v) for v in QLD_BOX)
    db.executemany("INSERT INTO meta VALUES(?,?)", meta.items())
    db.commit()
    db.close()
    if out.exists():
        out.unlink()
    os.replace(tmp, out)
    print(f"Wrote {out} ({out.stat().st_size / 1e6:.0f} MB) in {time.time() - started:.0f} s; version {version}; "
          f"rows {counts}")


def main(argv=None):
    ensure_osgeo()
    args = parse_args(sys.argv[1:] if argv is None else argv)
    (update if args.update else build)(args)


if __name__ == "__main__":
    main()
