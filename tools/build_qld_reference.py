"""Queensland's airports and substations, for the Airports and Grid sections.

Airports as points (owner, 10 Dec 2026: "make it similar to vic", then
"just make all the airports points for now").

Queensland publishes airport areas, runway outlines and landing ground outlines (polygons). This script makes, from the
copy already on this computer (read only), one point in the middle of each airport area, of each landing ground
(station airstrip) and of each runway that is in neither:

  <data>/reference/qld/airports.gpkg          name, feature_type_code (airport / landing ground / runway), hierarchy
                                              (International 1, Domestic and Regional 2, Aerodrome 3; else none), class,
                                              surface, status
  <data>/tiles/qld/airports.pmtiles, airport-buffers-5km.pmtiles
  catalog/qld/layers.json                     those two layers, with Victoria's look

Abandoned ones, and runways that are not operational, are left out, as in the land rule (build_land_rules_index.py).
Substations: Geoscience Australia's national ones inside Queensland's box, as <data>/reference/qld/terminal-stations.gpkg
(the nearest-substation answer; the map already has their tiles).

No runway centre lines, so no runway sizes or protected airspace in Queensland yet. No download. Preliminary
prospecting information only.

    python tools/build_qld_reference.py            # into the data folder, and the catalogue
    python tools/build_qld_reference.py --out DIR  # files into DIR instead; the catalogue is not touched
"""
import argparse
import json
import math
import os
import subprocess
import sys
from pathlib import Path

from qgis_python import ensure_osgeo, qgis_bin, qgis_env

ensure_osgeo()
import shapely  # noqa: E402
from osgeo import ogr, osr  # noqa: E402
from shapely import wkb  # noqa: E402
from shapely.affinity import scale  # noqa: E402
from shapely.geometry import Point  # noqa: E402

REPO = Path(__file__).resolve().parent.parent
DATA = REPO.parent / "web-gis-data"
SOURCE = DATA / "downloads" / "qld" / "airports-qld-2026-12-03" / "airports-qld.gpkg"
SUBSTATIONS = DATA / "downloads" / "au" / "ga-electricity-infrastructure-2026-12-03" / "ga-electricity.gpkg"
HIERARCHY = {"International Airport": 1, "Domestic Airport": 2, "Regional Airport": 2, "Aerodrome": 3}
CREDIT = "Queensland topographic data (airports, runways and landing grounds), © State of Queensland, CC BY 4.0 (Queensland Spatial Catalogue, copy of 3 Dec 2026)"
ogr.UseExceptions()
osr.UseExceptions()


def local(g, back=False, lat=None):
    """Degrees to metres about the shape's own latitude (and back): plenty for a strip a few km long."""
    lat = g.centroid.y if lat is None else lat
    kx, ky = 111_320 * math.cos(math.radians(lat)), 110_900
    return scale(g, 1 / kx if back else kx, 1 / ky if back else ky, origin=(0, 0))


def rows(layer, where, source=SOURCE):
    ds = ogr.Open(str(source))
    lyr = ds.GetLayerByName(layer)
    lyr.SetAttributeFilter(where)
    for f in lyr:
        yield {k: f.GetField(k) for k in f.keys()}, shapely.force_2d(wkb.loads(bytes(f.GetGeometryRef().ExportToWkb())))


def collect():
    out, mapped = [], []

    def add(a, g, kind):
        out.append({"name": (a["name"] or "").strip() or ("Unnamed airport" if kind == "airport" else "Unnamed airstrip"), "feature_type_code": kind,
                    "hierarchy": HIERARCHY.get(a.get("function")), "class": a.get("function") or kind.capitalize(),
                    "surface": a.get("surface"), "status": a["operational_status"], "at": (g.centroid.x, g.centroid.y)})
        mapped.append(g)

    for a, g in rows("airport_areas", "operational_status <> 'Abandoned'"):
        add(a, g, "airport")
    for a, g in rows("landing_grounds", "operational_status <> 'Abandoned'"):
        add(a, g, "landing ground")
    tree = shapely.STRtree(list(mapped))
    for a, g in rows("runways", "feature_type = 'Runway' AND operational_status = 'Operational'"):
        if not len(tree.query(g, predicate="intersects")):
            add(a, g, "runway")
    return out


def write(path, kind, fields, records, geom):
    path.parent.mkdir(parents=True, exist_ok=True)
    new = path.with_name(path.stem + ".new.gpkg")
    new.unlink(missing_ok=True)
    srs = osr.SpatialReference()
    srs.ImportFromEPSG(7844)
    srs.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    ds = ogr.GetDriverByName("GPKG").CreateDataSource(str(new))
    lyr = ds.CreateLayer("features", srs, kind, ["GEOMETRY_NAME=geom", "FID=fid", "SPATIAL_INDEX=YES"])
    for name, t in fields:
        lyr.CreateField(ogr.FieldDefn(name, t))
    lyr.StartTransaction()
    for r in records:
        f = ogr.Feature(lyr.GetLayerDefn())
        for name, _ in fields:
            if r.get(name) is not None:
                f.SetField(name, r[name])
        f.SetGeometry(ogr.CreateGeometryFromWkb(wkb.dumps(geom(r))))
        lyr.CreateFeature(f)
    lyr.CommitTransaction()
    f = lyr = ds = None
    os.replace(new, path)


def tiles(src, out, layer, zmin, zmax):
    new = out.with_name(out.stem + ".new.pmtiles")
    new.unlink(missing_ok=True)
    subprocess.run([str(qgis_bin() / "ogr2ogr.exe"), "-f", "PMTiles", str(new), str(src), "features", "-nln", layer, "-t_srs", "EPSG:3857",
                    "-dsco", f"MINZOOM={zmin}", "-dsco", f"MAXZOOM={zmax}", "-dsco", "MAX_SIZE=1000000", "-dsco", "MAX_FEATURES=400000"],
                   check=True, env=qgis_env())
    os.replace(new, out)


def catalogue(tiles_dir):
    vic = {l["id"]: l for l in json.loads((REPO / "catalog" / "layers.json").read_text(encoding="utf-8"))["layers"]}
    path = REPO / "catalog" / "qld" / "layers.json"
    text = path.read_text(encoding="utf-8")
    cat = json.loads(text)
    notes = {"airports": "A point in the middle of each airport, station airstrip and runway, made from Queensland's outlines (tools/build_qld_reference.py).",
             "airport-buffers-5km": "5 km round each airport point (tools/build_qld_reference.py)."}
    extra = {"airports": [{"field": "name", "label": "Airport"}, {"field": "class", "label": "Class"}, {"field": "surface", "label": "Surface"}, {"field": "status", "label": "Status"}],
             "airport-buffers-5km": [{"field": "name", "label": "Airport"}, {"field": "class", "label": "Class"}]}
    cat["layers"] = [l for l in cat["layers"] if l["id"] not in notes]
    at = max(i for i, l in enumerate(cat["layers"]) if l["group"] == "constraints-airports") + 1
    order = max(l["order"] for l in cat["layers"] if l["group"] == "constraints-airports")
    added = []
    for n, lid in enumerate(("airports", "airport-buffers-5km"), 1):
        l = {k: v for k, v in vic[lid].items() if k not in ("glossary", "legend")}
        if lid == "airport-buffers-5km":
            l["name"] = "Airports (5 km circles)"
        l.update(oldId=None, order=order + n, bounds=[138.0, -29.0, 153.56, -9.2], fileBytes=(tiles_dir / f"{lid}.pmtiles").stat().st_size,
                 identify=extra[lid], attribution=CREDIT, notes=notes[lid], built=True)
        added.append(l)
    cat["layers"][at:at] = added
    indent = len(text.split("\n")[1]) - len(text.split("\n")[1].lstrip())
    with open(path, "w", encoding="utf-8", newline="\r\n" if b"\r\n" in path.read_bytes()[:200] else "\n") as f:
        f.write(json.dumps(cat, ensure_ascii=False, indent=indent) + ("\n" if text.endswith("\n") else ""))


def glossary():
    """About pages for the two airport layers, from the airport areas' own entry."""
    path = REPO / "catalog" / "qld" / "glossary.json"
    raw = path.read_bytes().decode("utf-8")
    g = json.loads(raw)
    g["layers"] = [l for l in g["layers"] if l["id"] not in ("airports", "airport-buffers-5km")]
    at = next(i for i, l in enumerate(g["layers"]) if l["id"] == "qld-airport-areas")
    for lid, name, what in (("airports", "Airport locations", "One point in the middle of each Queensland airport, station airstrip and runway."),
                            ("airport-buffers-5km", "Airports (5 km circles)", "5 km circles round each airport point.")):
        l = dict(g["layers"][at], id=lid, name=name, what=what, nature="derived", kind="Points" if lid == "airports" else "Areas",
                 refresh="Run python tools/build_qld_reference.py after a new copy of the airport data (a download needs the owner's approval).")
        g["layers"].insert(at + 1, l)
    text = json.dumps(g, ensure_ascii=False, indent=1)
    with open(path, "w", encoding="utf-8", newline=chr(13) + chr(10) if chr(13) in raw[:200] else chr(10)) as f:
        f.write(text + (chr(10) if raw.endswith(chr(10)) else ""))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out")
    ap.add_argument("--catalog", action="store_true", help="only rewrite the catalogue entries")
    args = ap.parse_args()
    ref = Path(args.out) if args.out else DATA / "reference" / "qld"
    tdir = Path(args.out) if args.out else DATA / "tiles" / "qld"
    if args.catalog:
        return catalogue(tdir)
    points = collect()
    fields = [(n, ogr.OFTInteger if n == "hierarchy" else ogr.OFTString) for n in ("name", "feature_type_code", "hierarchy", "class", "surface", "status")]
    write(ref / "airports.gpkg", ogr.wkbPoint, fields, points, lambda r: Point(r["at"]))
    circles = ref / "airport-buffers-5km.work.gpkg"
    write(circles, ogr.wkbPolygon, fields, points, lambda r: local(local(Point(r["at"])).buffer(5000), True, r["at"][1]))
    west, south, east, north = json.loads((REPO / "catalog" / "states.json").read_text(encoding="utf-8"))["states"][1]["clip"]
    stations = [{"name": (a["Feature_Name"] or "").strip() or None, "operator": None, "status": a["Status"], "kind": a["Feature_Subtype"],
                 "voltage_kv": str(a["Voltage_kV"]) if a["Voltage_kV"] else None, "at": (g.x, g.y)}
                for a, g in rows("substations", f"Longitude > {west} AND Longitude < {east} AND Latitude > {south} AND Latitude < {north}", SUBSTATIONS)]
    write(ref / "terminal-stations.gpkg", ogr.wkbPoint, [(n, ogr.OFTString) for n in ("name", "operator", "status", "kind", "voltage_kv")],
          stations, lambda r: Point(r["at"]))
    tiles(ref / "airports.gpkg", tdir / "airports.pmtiles", "airports", 5, 14)
    tiles(circles, tdir / "airport-buffers-5km.pmtiles", "airport-buffers-5km", 6, 13)
    circles.unlink()
    if not args.out:
        catalogue(tdir)
        glossary()
    kinds = [p["feature_type_code"] for p in points]
    print(len(stations), "substations;", len(points), "airport points:", {k: kinds.count(k) for k in sorted(set(kinds))})


if __name__ == "__main__":
    main()
