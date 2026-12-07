"""Build the Layer glossary (catalog/glossary.json): one record per layer saying what it shows, where it came from,
how current it is, how much to rely on it, how the app uses it and how to refresh it.

Facts are gathered from local information only (nothing is downloaded):
  - catalog/layers.json and tools/tiles.config.json (names, groups, map credits, source files);
  - the source files themselves (size, modified date, feature or cell count, CRS, GeoPackage last_change, the newest
    date found in date-like fields, ISO metadata .xml beside a file);
  - the old app's data manifests (read only): the local data manifest (what was downloaded from which service and
    when), the web data package catalogue (the original QGIS layer names), the old QGIS project's data sources and
    the old app's user-added sources table (copy under web-gis-data/work/migration);
  - download.json of the Vicmap Property download, the tiles' *.build.json stamps and the indexes' meta tables.
Descriptive sentences come from tools/glossary_overrides.json (hand-written). Anything not recorded is written as
"not recorded" and listed in the record's `notRecorded`, so the owner can fill the gaps.

    python tools/build_glossary.py                      # writes catalog/glossary.json
    python tools/build_glossary.py --out <file>         # somewhere else (testing)
    python tools/build_glossary.py --state qld          # another state's glossary (catalog/qld/glossary.json): the
                                                        # Victorian records of the same layers, with that state's
                                                        # coverage and build date, and no Victorian rules or sections

Paths in the output start at the user's home folder as "~" (no user names). Runs under QGIS's Python for the
GDAL readers (re-starts itself there). Reads only; no network access.
"""
import argparse
import datetime as dt
import json
import re
import sqlite3
import sys
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import qgis_python  # noqa: E402

qgis_python.ensure_osgeo()

from osgeo import gdal, ogr  # noqa: E402

gdal.UseExceptions()
ogr.UseExceptions()

REPO = Path(__file__).resolve().parents[1]
HOME = Path.home()
NR = "not recorded"
TODAY = dt.date.today()

# How the app uses each layer (kept by hand: the land rules in @webgis/geometry/rules, the sections' layers in
# app/web/src/sections/sectionLayers.ts and the Brolga & wetlands / Wind / Dwellings sections).
LAND_RULES = {
    "brolga-breeding-wetlands": ["Wetlands"], "wetlands-international": ["Wetlands"], "wetlands-national": ["Wetlands"],
    "wetlands-state": ["Wetlands"], "watercourses": ["Watercourses"], "transmission-lines": ["Transmission lines"],
    "road-buffers-250m": ["Roads"], "airport-buffers-5km": ["Airports"], "airports": ["Airports"],
    "golden-plains-brolga-buffers": ["Published Brolga areas (Golden Plains 2023)"],
    "willatook-brolga-setbacks": ["Published Brolga areas (Willatook 2026)"], "brolga-flocking-areas": ["Brolga flocking areas"],
    "planning-overlays": ["Planning overlays (off by default)"], "native-vegetation": ["Native vegetation (off by default)"],
    "telecom-buffer": ["Telecommunications buffer (off by default)"], "heritage-register": ["Cultural heritage (off by default)"],
    "heritage-inventory": ["Cultural heritage (off by default)"], "cultural-heritage-sensitivity": ["Cultural heritage (off by default)"],
    "building-cluster-centres": ["Houses (through the dwelling candidates index)"],
    "index-dwellings": ["Houses"], "index-land-rules": ["Wetlands", "Watercourses", "Transmission lines", "Roads", "Airports", "Published Brolga areas", "Brolga flocking areas"],
}
SECTIONS = {
    "transmission-lines": ["Grid"], "terminal-stations": ["Grid"], "substation-outlines": ["Grid"], "transmission-projects": ["Grid"], "offshore-wind-corridor": ["Grid"],
    "airports": ["Airports"], "airport-buffers-5km": ["Airports"], "native-vegetation": ["Native vegetation"],
    "telecom-buffer": ["Telecom"], "heritage-register": ["Cultural heritage"], "heritage-inventory": ["Cultural heritage"],
    "cultural-heritage-sensitivity": ["Cultural heritage"], "planning-overlays": ["Planning"], "planning-zones": ["Planning"],
    "land-use": ["Planning"], "planning-scheme-boundaries": ["Planning"], "crown-land-areas": ["Planning"],
    "road-corridors": ["Planning"], "energy-projects": ["Regional context"],
    "wind-turbines": ["Regional context"], "data-centres": ["Regional context"], "rez-2026": ["Regional context"],
    "rap-boundaries": ["Cultural heritage"],
    "brolga-breeding-records": ["Brolga & wetlands"], "brolga-sighting-records": ["Brolga & wetlands"],
    "brolga-flocking-areas": ["Brolga & wetlands"], "brolga-breeding-wetlands": ["Brolga & wetlands"],
    "wetlands-international": ["Brolga & wetlands"], "wetlands-national": ["Brolga & wetlands"], "wetlands-state": ["Brolga & wetlands"],
    "golden-plains-brolga-buffers": ["Brolga & wetlands"], "willatook-brolga-setbacks": ["Brolga & wetlands"],
    "wind-value-power-price": ["Wind"], "wind-shear-alpha": ["Wind"], "wind-speed-blended-150m": ["Wind"],
    "wind-speed-day-150m": ["Wind"], "wind-speed-night-150m": ["Wind"], "building-cluster-centres": ["Dwellings"],
    "properties": ["Layout"],
}
KIND_WORDS = {"fill": "Polygons", "line": "Lines", "circle": "Points", "raster": "Raster"}
DATE_COL = re.compile(r"(date|_dt$|created|modified|updated|start_year|^year$)", re.I)
# Dates that are not about when the data was made (expiry, seasonal opening...).
NOT_DATA_DATE = re.compile(r"(expl|expir|seasonal|open|close)", re.I)


def tilde(p):
    if not p:
        return None
    s = str(Path(str(p))) if re.match(r"^[A-Za-z]:[\/]", str(p)) else str(p)
    h = str(HOME)
    return "~" + s[len(h):] if s.lower().startswith(h.lower()) else s


def day(s):
    """'2026-10-21T08:31:44+00:00' / '2026-10-21' / 2026 -> 'YYYY-MM-DD' or 'YYYY' (None when unreadable or out of range)."""
    if s is None:
        return None
    s = str(s).strip()
    m = re.match(r"^(\d{4})-(\d{2})-(\d{2})", s)
    if m:
        y = int(m.group(1))
        return f"{m.group(1)}-{m.group(2)}-{m.group(3)}" if 1900 <= y <= TODAY.year else None
    m = re.match(r"^(\d{4})(?:\.0)?$", s)
    if m and 1900 <= int(m.group(1)) <= TODAY.year:
        return m.group(1)
    m = re.match(r"^(\d{4})/(\d{2})/(\d{2})", s)
    if m and 1900 <= int(m.group(1)) <= TODAY.year:
        return f"{m.group(1)}-{m.group(2)}-{m.group(3)}"
    return None


def as_date(d):
    if not d:
        return None
    parts = d.split("-")
    y = int(parts[0])
    if len(parts) == 1:
        return dt.date(y, 12, 31)  # a year: its end (kinder to "this year" data)
    return dt.date(y, int(parts[1]), int(parts[2]) if len(parts) > 2 else 28)


def rating(d):
    if not d:
        return "Unknown"
    years = (TODAY - as_date(d)).days / 365.25
    return "Current" if years <= 1.05 else "Ageing" if years <= 5 else "Old"


def ro(path):
    return sqlite3.connect(Path(path).resolve().as_uri() + "?mode=ro", uri=True)


# ---------------------------------------------------------------------------------------------
# File facts.
# ---------------------------------------------------------------------------------------------
def gpkg_facts(path, table=None):
    out = {}
    try:
        c = ro(path)
        rows = c.execute("SELECT table_name, last_change, srs_id FROM gpkg_contents WHERE data_type='features'").fetchall()
        if table:
            rows = [r for r in rows if r[0] == table] or rows
        if not rows:
            return out
        t, last, srs = rows[0]
        out["table"] = t
        out["lastChange"] = day(last)
        out["crs"] = f"EPSG:{srs}"
        gc = c.execute("SELECT geometry_type_name FROM gpkg_geometry_columns WHERE table_name=?", (t,)).fetchone()
        out["geometry"] = gc[0].title() if gc else None
        try:
            n = c.execute("SELECT feature_count FROM gpkg_ogr_contents WHERE table_name=?", (t,)).fetchone()
            out["count"] = int(n[0]) if n and n[0] is not None else None
        except sqlite3.Error:
            out["count"] = None
        if out.get("count") is None:
            out["count"] = c.execute(f'SELECT count(*) FROM "{t}"').fetchone()[0]
        cols = [r[1] for r in c.execute(f'PRAGMA table_info("{t}")')]
        newest = None
        used = None
        for col in [x for x in cols if DATE_COL.search(x) and not NOT_DATA_DATE.search(x)][:4]:
            try:
                v = c.execute(f'SELECT MAX("{col}") FROM "{t}" WHERE "{col}" IS NOT NULL AND CAST("{col}" AS TEXT) <= ?', (str(TODAY) + "T99",)).fetchone()[0]
            except sqlite3.Error:
                continue
            d = day(v)
            if d and (newest is None or d > newest):
                newest, used = d, col
        if newest:
            out["newest"] = newest
            out["newestField"] = used
    except sqlite3.Error as e:
        out["error"] = str(e)[:120]
    return out


def ogr_facts(path, layer=None):
    out = {}
    try:
        ds = ogr.Open(str(path))
        lyr = ds.GetLayerByName(layer) if layer else ds.GetLayer(0)
        if lyr is None:
            lyr = ds.GetLayer(0)
        out["count"] = lyr.GetFeatureCount()
        out["geometry"] = ogr.GeometryTypeToName(lyr.GetGeomType())
        srs = lyr.GetSpatialRef()
        if srs is not None:
            code = srs.GetAuthorityCode(None)
            out["crs"] = f"EPSG:{code}" if code else srs.GetName()
        defn = lyr.GetLayerDefn()
        newest = None
        used = None
        for i in range(defn.GetFieldCount()):
            f = defn.GetFieldDefn(i)
            if NOT_DATA_DATE.search(f.GetName()) or not (DATE_COL.search(f.GetName()) or f.GetType() in (ogr.OFTDate, ogr.OFTDateTime)):
                continue
            lyr.ResetReading()
            best = None
            for feat in lyr:
                d = day(feat.GetField(i))
                if d and (best is None or d > best):
                    best = d
            if best and (newest is None or best > newest):
                newest, used = best, f.GetName()
        if newest:
            out["newest"], out["newestField"] = newest, used
    except Exception as e:  # noqa: BLE001
        out["error"] = str(e)[:120]
    return out


def raster_facts(path):
    out = {}
    try:
        ds = gdal.Open(str(path))
        gt = ds.GetGeoTransform()
        out["cells"] = f"{ds.RasterXSize} x {ds.RasterYSize} cells of {abs(gt[1]):g}"
        out["count"] = ds.RasterXSize * ds.RasterYSize
        out["geometry"] = "Raster"
        wkt = ds.GetProjection()
        out["crs"] = "EPSG:4326" if "WGS 84" in wkt or "4326" in wkt else (wkt[:40] if wkt else "not stated in the file")
    except Exception as e:  # noqa: BLE001
        out["error"] = str(e)[:120]
    return out


def iso_xml(path):
    """Publisher, title and the dates in an ISO 19139 metadata file beside a source."""
    x = Path(str(path)).with_suffix(".xml")
    if not x.exists():
        return {}
    s = x.read_text(encoding="utf-8", errors="replace")
    org = re.search(r"<gmd:organisationName>\s*<gco:CharacterString>(.*?)</gco:CharacterString>", s, re.S)
    title = re.search(r"<gmd:title>\s*<gco:CharacterString>(.*?)</gco:CharacterString>", s, re.S)
    dates = sorted({d for d in (day(v) for v in re.findall(r"<gco:Date(?:Time)?>(.*?)</gco:Date(?:Time)?>", s)) if d})
    return {"publisher": org.group(1).strip() if org else None, "title": title.group(1).strip() if title else None,
            "dates": dates, "file": tilde(x)}


def file_facts(path, layer=None):
    p = Path(path)
    if not p.exists():
        return {"missing": True}
    out = {"bytes": p.stat().st_size, "fileDate": dt.date.fromtimestamp(p.stat().st_mtime).isoformat()}
    suf = p.suffix.lower()
    if suf == ".gpkg":
        out.update(gpkg_facts(p, layer))
    elif suf in (".tif", ".asc"):
        out.update(raster_facts(p))
    else:
        out.update(ogr_facts(p, layer))
    if suf == ".shp":
        out["bytes"] = sum(q.stat().st_size for q in p.parent.glob(p.stem + ".*"))
    x = iso_xml(p)
    if x:
        out["iso"] = x
    return out


# ---------------------------------------------------------------------------------------------
# The old app's records (read only).
# ---------------------------------------------------------------------------------------------
def old_records(cfg):
    roots = cfg["settings"]["roots"]
    local = Path(roots["local"])
    package = Path(roots["package"]).parent
    layers = Path(roots["layers"])
    out = {"manifest": {}, "package": {}, "datasource": {}, "sources": {}}
    # The old data step's records of what it downloaded (later files win: retries replace first attempts).
    for name in ("local-source-index.json", "manifest.json", "parcel-manifest.json", "raster-manifest.json", "retry-manifest.json", "retry-landuse-manifest.json"):
        m = local / name
        if m.exists():
            for k, v in json.loads(m.read_text(encoding="utf-8")).get("layers", {}).items():
                out["manifest"][int(k)] = {**out["manifest"].get(int(k), {}), **v}
    pc = package / "layer-catalogue.json"
    if pc.exists():
        out["package"] = {l["number"]: l for l in json.loads(pc.read_text(encoding="utf-8"))["layers"]}
    qgz = layers.parent / "Wind Prospecting Vic.qgz"
    if qgz.exists():
        z = zipfile.ZipFile(qgz)
        s = z.read([n for n in z.namelist() if n.endswith(".qgs")][0]).decode("utf-8", "replace")
        for b in re.findall(r"<maplayer[^>]*>.*?</maplayer>", s, re.S):
            i = re.search(r"<id>(.*?)</id>", b)
            d = re.search(r"<datasource>(.*?)</datasource>", b, re.S)
            if i and d:
                out["datasource"][i.group(1)] = d.group(1).replace("&quot;", '"').replace("&amp;", "&").replace("&apos;", "'")
    db = Path(cfg["settings"]["work_dir"]) / "migration" / "projects.sqlite"
    if db.exists():
        for n, p in ro(db).execute("SELECT number, payload FROM sources"):
            out["sources"][int(n)] = json.loads(p)
    return out


def wfs_parts(ds):
    url = re.search(r"url='([^']+)'", ds or "")
    tn = re.search(r"typename='([^']+)'", ds or "")
    return (url.group(1) if url else None, tn.group(1) if tn else None)


# ---------------------------------------------------------------------------------------------
# Records.
# ---------------------------------------------------------------------------------------------
def publisher_of(attribution):
    if not attribution:
        return None
    a = attribution.replace("Â©", "©")
    return re.sub(r",?\s*CC BY[^,]*$", "", a).strip() or None


def licence_of(attribution, extra=None):
    if extra:
        return extra
    a = attribution or ""
    m = re.search(r"CC BY[ \d.]*", a)
    if m:
        return f"{m.group(0).strip()} (as stated in the map credits)"
    if "licensed" in a.lower():
        return "Licensed dataset; terms not recorded"
    return NR


def describe_origin(rec, src_path, root, old, number, ov, cfg):
    """(publisherHint, dataset, how, obtained date, refresh)."""
    man = old["manifest"].get(number) if number else None
    pkg = old["package"].get(number) if number else None
    ds = old["datasource"].get(pkg["qgis_layer_id"]) if pkg else None
    dataset = None
    how = None
    obtained = None
    refresh = None
    if man:
        s = man.get("source") or {}
        url = (s.get("url") if isinstance(s, dict) else None) or man.get("source_url")
        tn = s.get("typename") if isinstance(s, dict) else None
        obtained = day(man.get("started_at") or man.get("captured_at"))
        if man.get("provider") == "WFS" and url and "opendata.maps.vic.gov.au" in url:
            dataset = tn.split(":")[-1] if tn else None
            how = f"downloaded from the Victorian Government open data service (opendata.maps.vic.gov.au, layer {dataset}) on {obtained}"
            refresh = f"Download layer {dataset} again from the Victorian Government open data service and rebuild the tiles (a download needs the owner's approval)."
        elif url:
            host = re.sub(r"^https?://", "", url).split("/")[0]
            tail = "/".join(url.rstrip("/").split("/")[-3:])
            dataset = tail
            how = f"{'captured as a picture' if man.get('display_only') else 'downloaded'} from {host} ({tail}) on {obtained}"
            refresh = f"Download it again from {host} ({tail}) and rebuild the tiles (a download needs the owner's approval)."
        if s.get("filter") if isinstance(s, dict) else False:
            how += " (filtered: " + str(s["filter"])[:120] + ")"
    elif root == "downloads":
        # The download's own record, in the folder the source sits in (vicmap-property, vba-fauna, ...).
        try:
            folder = Path(src_path).relative_to(Path(cfg["settings"]["roots"]["downloads"])).parts[0]
        except (TypeError, ValueError, IndexError):
            folder = "vicmap-property"
        dj = Path(cfg["settings"]["roots"]["downloads"]) / folder / "download.json"
        script = {"vicmap-property": "tools/download_vicmap_property.py again, then rebuild the land index and tiles",
                  "vba-fauna": "tools/download_vba_fauna.py again, then tools/build_fauna.py --force and rebuild the tiles",
                  "vba-fauna-solar": "tools/download_vba_fauna.py --set solar again, then tools/build_fauna.py --set solar --force and rebuild the tiles",
                  "rap-boundaries-2026-12-03": "the request in this folder's README.md again into a new dated folder, point tools/tiles.config.json at it, then rebuild the tiles and the reference copy"}.get(folder, "its download script again and rebuild the tiles")
        approved = "3 Dec 2026" if folder.startswith("rap-boundaries") else "7 Dec 2026" if folder == "vba-fauna-solar" else "21 Nov 2026"
        refresh = f"Run {script} (the owner approved these downloads on {approved})."
        sj = Path(src_path).parent / "source.json" if src_path else None
        if sj is not None and sj.exists() and not dj.exists():
            # A file downloaded by hand with its own record beside it (e.g. the Global Wind Atlas map, 7 Dec 2026).
            d = json.loads(sj.read_text(encoding="utf-8"))
            obtained = day(d.get("date"))
            dataset = d.get("dataset") or dataset
            how = d.get("obtained") or how
            refresh = d.get("refresh") or refresh
        elif dj.exists():
            d = json.loads(dj.read_text(encoding="utf-8"))
            obtained = day(d.get("downloaded"))
            names = d.get("typenames") or [d.get("typename") or ""]
            dataset = ", ".join(n.split(":")[-1] for n in names if n) or None
            how = f"downloaded from the Victorian Government open data service (opendata.maps.vic.gov.au, layer {dataset}) on {obtained}"
            if d.get("filter"):
                how += f" ({d['filter']})"
        else:
            how = "not downloaded on this computer yet"
    elif root == "package":
        orig = None
        if ds:
            orig = ds.split("|")[0]
        how = f"exported on 2026-10-20 from the old QGIS project (web data package){f'; the original was {tilde(orig) if orig and not orig.startswith(chr(46)) else orig}' if orig else ''}"
        obtained = "2026-10-20"
        dataset = pkg["name"] if pkg else None
        refresh = "Replace the original file in the old QGIS project's Layers folder, export it again and rebuild the tiles."
    elif root == "layers":
        dataset = pkg["name"] if pkg else Path(src_path).stem
        how = "a file in the old QGIS project's Layers folder; how it was first obtained is not recorded"
        refresh = "Replace the file in the Layers folder with a newer edition and rebuild the tiles (or rerun tools/build_wind_rasters.py for wind maps)."
    elif root == "derived":
        how = ov.get("how") or "made in this project"
        refresh = ov.get("refresh") or "Rerun tools/build_telecom_buffer.py on a newer distance raster, then rebuild the tiles."
    if ov.get("how"):
        how = ov["how"] + (f" ({how})" if how and root != "derived" and "not recorded" not in how else "")
    return dataset, how, obtained, refresh, ds


def record_for_layer(layer, conf, old, ov, cfg, groups, tiles_dir):
    lid = layer["id"]
    number = layer.get("oldId")
    rec = {"id": lid, "name": layer.get("name"), "group": groups.get(layer.get("group"), layer.get("group") or "Other"),
           "what": ov.get("what") or NR}
    src = (conf or {}).get("source") or {}
    root = src.get("root")
    path = None
    if root and src.get("path"):
        path = Path(cfg["settings"]["roots"][root]) / src["path"]
    elif conf and conf.get("source_file"):
        path = Path(conf["source_file"])
    facts = file_facts(path, src.get("layer")) if path else {}
    if conf and lid.startswith("wind-") and conf.get("source"):
        pass
    dataset, how, obtained, refresh, ds = describe_origin(rec, path, root, old, number, ov, cfg)
    if not root and number and old["package"].get(number):
        pkg = old["package"][number]
        ds = old["datasource"].get(pkg["qgis_layer_id"])
        dataset = pkg["name"]
        url, tn = wfs_parts(ds)
        if ds and ("arcgis" in (ds or "") or "url=" in (ds or "")):
            url = url or (re.search(r"url=([^&']+)", ds).group(1) if re.search(r"url=([^&']+)", ds) else None)
            how = f"not copied: the old QGIS project read it live from {url}" if url else how
        elif ds:
            how = f"not built here; the old QGIS project used the file {ds.split('|')[0]}"
    # Old user-added sources (HVP, Golden Plains, Willatook...) and the land rules index's recorded paths.
    srcrec = old["sources"].get(number) if number else None
    if srcrec and not path:
        p = Path(srcrec["uri"].split("|")[0])
        path = p
        facts = file_facts(p, (re.search(r"layername=([^|]+)", srcrec["uri"]) or [None, None])[1])
        how = how or f"added to the old app by hand on {day(srcrec.get('added_at'))}"
        obtained = obtained or day(srcrec.get("added_at"))
    iso = facts.get("iso") or {}
    publisher = ov.get("publisher") or iso.get("publisher") or publisher_of(layer.get("attribution"))
    # Dates.
    data_date, data_from = None, None
    newest = facts.get("newest")
    if newest and obtained and newest > obtained:
        newest = None  # a date after our copy was taken is not about the data (planned dates and the like)
    live_copy = bool(obtained and how and ("downloaded from" in how or "captured as a picture from" in how) and ov.get("nature") != "derived")
    if ov.get("noDate"):
        pass
    elif ov.get("dataDate"):
        data_date, data_from = ov["dataDate"], ov.get("dataDateNote") or "recorded by hand"
    elif live_copy and obtained:
        data_date, data_from = obtained, "our copy of the publisher's live service, taken that day"
    elif newest:
        data_date, data_from = newest, f"newest date in the data (field {facts['newestField']})"
    elif iso.get("dates"):
        data_date, data_from = iso["dates"][-1], "newest date in the ISO metadata beside the file"
    elif (ov.get("nature") == "derived") and facts.get("lastChange"):
        data_date, data_from = facts["lastChange"], "the day the file was made (GeoPackage last change)"
    built = None
    stamp = tiles_dir / f"{lid}.build.json"
    if stamp.exists():
        try:
            built = day(json.loads(stamp.read_text(encoding="utf-8")).get("built"))
        except ValueError:
            built = None
    live = bool(ov.get("live"))
    r = rating(data_date)
    reason = (f"data dated {data_date} ({data_from})" if data_date else ov["noDate"] if ov.get("noDate") else
              ("no date stated in the data or its records" + (f"; file dated {facts['fileDate']}" if facts.get("fileDate") else "")))
    if ov.get("stable") and r == "Old":
        # Ground elevations and the like: old, but what they describe changes very little.
        r, reason = "Old but stable", f"{reason}; {ov['stable']}"
    if live:
        r, reason = "Live", "loaded from the internet each time the map is drawn"
    rec.update({
        "kind": (facts.get("geometry") if facts.get("geometry") not in (None, "Geometry", "Unknown (any)") else KIND_WORDS.get(layer.get("kind"), NR)),
        "coverage": ov.get("coverage") or NR,
        "count": facts.get("count"),
        "cells": facts.get("cells"),
        "bytes": facts.get("bytes"),
        "crs": facts.get("crs"),
        "publisher": publisher or NR,
        "dataset": ov.get("dataset") or dataset or NR,
        "obtained": how or NR,
        "obtainedDate": obtained,
        "sourceFile": tilde(path) if path else NR,
        "sourceFileDate": facts.get("fileDate"),
        "dataDate": data_date,
        "dataDateFrom": data_from,
        "newestInData": f"{newest} (field {facts['newestField']})" if newest else None,
        "builtDate": built,
        "rating": r,
        "ratingReason": reason,
        "nature": ov.get("nature") or NR,
        "rely": ov.get("rely") or NR,
        "landRules": LAND_RULES.get(lid, []),
        "sections": SECTIONS.get(lid, []),
        "display": "built" if layer.get("built") else ("live background" if live else "not built in this app yet"),
        "updates": "Live from the internet" if live else "No",
        "refresh": refresh or ("Loaded live; nothing to refresh." if live else NR),
        "licence": ov.get("licence") or licence_of(layer.get("attribution"), None),
        "credit": layer.get("attribution"),
    })
    if facts.get("missing"):
        rec["sourceFile"] = (tilde(path) + " (not found on this computer)") if path else NR
    return rec


def extra_records(cfg, ov_extra, data_dir):
    out = []
    idx = Path(data_dir) / "index"

    def meta(p):
        try:
            return dict(ro(p).execute("SELECT key, value FROM meta").fetchall())
        except sqlite3.Error:
            return {}

    for key, fname in (("index-land", "land.sqlite"), ("index-dwellings", "dwellings.sqlite"), ("index-land-rules", "land-rules.sqlite")):
        p = idx / fname
        m = meta(p) if p.exists() else {}
        o = ov_extra[key]
        rec = {"id": key, "name": o["name"], "group": o["group"], "what": o["what"], "kind": "Index (SQLite)", "coverage": o["coverage"],
               "bytes": p.stat().st_size if p.exists() else None, "crs": "lon/lat GDA2020 (EPSG:7844)", "nature": o["nature"], "rely": o["rely"],
               "landRules": LAND_RULES.get(key, []), "sections": o.get("uses", []), "display": "not drawn (used by the app)",
               "updates": "No", "licence": NR, "credit": None, "cells": None, "dataset": NR, "obtainedDate": None, "sourceFileDate": None}
        built = day(m.get("built_at"))
        if key == "index-land":
            rec.update({"count": int(m.get("properties_count", 0)) or None, "publisher": "Vicmap Property © State of Victoria (Department of Transport and Planning)",
                        "dataset": m.get("properties_version"), "obtained": "built in this project from the Vicmap Property download (tools/build_land_index.py)",
                        "sourceFile": tilde(m.get("properties_source")), "refresh": "Download Vicmap Property again (owner's approval), then rerun tools/build_land_index.py.",
                        "licence": "CC BY 4.0 (as recorded in download.json)"})
            dl = Path(cfg["settings"]["roots"]["downloads"]) / "vicmap-property" / "download.json"
            dd = day(json.loads(dl.read_text(encoding="utf-8")).get("downloaded")) if dl.exists() else None
            rec.update({"dataDate": dd, "dataDateFrom": "a copy of the publisher's current data taken on that day", "obtainedDate": dd})
        elif key == "index-dwellings":
            src = m.get("dwellings_source")
            ver = m.get("dwellings_version", "")
            dd = day(ver.split("-", 2)[-1]) if ver.count("-") >= 3 else None
            rec.update({"count": int(m.get("dwellings_count", 0)) or None, "publisher": "made in this project from Vicmap building points",
                        "dataset": ver, "obtained": "built in this project from the building cluster results (tools/build_dwelling_index.py)",
                        "sourceFile": tilde(src), "refresh": "Rerun the building cluster analysis on a newer building point download, then tools/build_dwelling_index.py.",
                        "dataDate": dd, "dataDateFrom": "the date in the index version (the cluster results' date)" if dd else None})
        else:
            sources = [json.loads(v) for k, v in m.items() if k.startswith("source_")]
            newest = max((s.get("date") for s in sources if s.get("date")), default=None)
            oldest = min((s.get("date") for s in sources if s.get("date")), default=None)
            rec.update({"count": sum(s.get("rows", 0) for s in sources) or None, "publisher": "made in this project from the layers it lists",
                        "dataset": m.get("land_rules_version"), "obtained": f"built in this project from {len(sources)} source files (tools/build_land_rules_index.py); their file dates run {oldest} to {newest}",
                        "sourceFile": "; ".join(sorted({tilde(s['path']) for s in sources}))[:2000],
                        "refresh": "Rerun tools/build_land_rules_index.py --force after any of its source layers is refreshed.",
                        "dataDate": oldest, "dataDateFrom": "the oldest of its source files' dates (it is as current as its oldest source)"})
        rec["builtDate"] = built
        rec["rating"] = rating(rec.get("dataDate"))
        rec["ratingReason"] = f"data dated {rec['dataDate']} ({rec['dataDateFrom']})" if rec.get("dataDate") else "no date stated"
        out.append(rec)
    # Address and bird & bat indexes (owner-approved downloads, 21 Nov 2026): paths from webgis.config.json.
    try:
        ws = json.loads((REPO / "webgis.config.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        ws = {}
    for key, cfg_key, fname in (("index-addresses", "addressIndexPath", "addresses.sqlite"), ("index-fauna", "faunaIndexPath", "fauna.sqlite")):
        p = Path(ws.get(cfg_key) or idx / fname)
        m = meta(p) if p.exists() else {}
        o = ov_extra[key]
        src_date = day(m.get("source_date"))
        newest = day(m.get("newest_record"))
        rec = {"id": key, "name": o["name"], "group": o["group"], "what": o["what"], "kind": "Index (SQLite)", "coverage": o["coverage"],
               "count": int(m.get("addresses") or m.get("records") or 0) or None, "cells": None,
               "bytes": p.stat().st_size if p.exists() else None, "crs": "lon/lat GDA2020 (EPSG:7844)", "publisher": o["publisher"],
               "dataset": o["dataset"], "obtained": o["obtained"] + (f"; source {tilde(m.get('source'))}" if m.get("source") else " (not built on this computer yet)"),
               "obtainedDate": src_date, "sourceFile": tilde(m.get("source")) if m.get("source") else NR, "sourceFileDate": src_date,
               "dataDate": src_date, "dataDateFrom": "a copy of the publisher's current data taken on that day" if src_date else None,
               "newestInData": newest, "builtDate": day(m.get("built_at")), "nature": o["nature"], "rely": o["rely"], "landRules": [],
               "sections": o.get("uses", []), "display": o["display"], "updates": "No", "refresh": o["refresh"], "licence": o["licence"],
               "credit": o["licence"]}
        rec["rating"] = rating(src_date)
        rec["ratingReason"] = f"data dated {src_date} (copy taken that day)" if src_date else "not built on this computer yet"
        out.append(rec)
    # Private team data in the shared folder: counted only (never read: it holds personal information).
    shared = Path(data_dir) / "shared"
    for key, folder, pattern in (("private-titles", "titles", "*.json"), ("private-owners", "research", "*.json")):
        o = ov_extra[key]
        files = list((shared / folder).glob(pattern)) if (shared / folder).exists() else []
        newest = max((dt.date.fromtimestamp(f.stat().st_mtime).isoformat() for f in files), default=None)
        out.append({"id": key, "name": o["name"], "group": o["group"], "what": o["what"], "kind": "Records (JSON) and files", "coverage": o["coverage"],
                    "count": len(files), "cells": None, "bytes": None, "crs": None, "publisher": "the team (private; not a public dataset)",
                    "dataset": f"<shared folder>/{folder}", "obtained": "entered by the team in the app (and migrated from the old app's libraries)",
                    "obtainedDate": None, "sourceFile": f"<shared folder>/{folder}", "sourceFileDate": newest, "dataDate": newest,
                    "dataDateFrom": "the newest saved record" if newest else None, "builtDate": None, "rating": rating(newest),
                    "ratingReason": f"newest record saved {newest}" if newest else "nothing saved yet", "nature": o["nature"], "rely": o["rely"],
                    "landRules": [], "sections": o["uses"], "display": "not drawn as a layer (Landowners section)", "updates": "No",
                    "refresh": "Kept up to date by the team in the Landowners section.", "licence": "Private team data; titles bought under the terms of Dye & Durham Terrain", "credit": None})
    # Ground elevations for terrain screening (owner-approved download, 21 Nov 2026): tools/build_terrain.py.
    o = ov_extra["index-elevation"]
    tiles = Path(cfg["settings"]["out_dir"])
    gm = tiles / "ground-elevation.json"
    m = json.loads(gm.read_text(encoding="utf-8")) if gm.exists() else {}
    dl = Path(cfg["settings"]["roots"]["downloads"]) / "dem-h-1s" / "download.json"
    d = json.loads(dl.read_text(encoding="utf-8")) if dl.exists() else {}
    got = day(d.get("updated"))
    vals = tiles / "ground-elevation.values"
    rec = {"id": "index-elevation", "name": o["name"], "group": o["group"], "what": o["what"], "kind": "Value grid (elevations, metres)",
           "coverage": o["coverage"], "count": None, "cells": (f"{m['cells'][0]} x {m['cells'][1]} cells of {m.get('cellArcsec', 1):g} arc second") if m.get("cells") else None,
           "bytes": vals.stat().st_size if vals.exists() else None, "crs": "lon/lat (EPSG:4326)", "publisher": o["publisher"],
           "dataset": o["dataset"], "obtained": o["obtained"] + (f"; {len(d.get('tiles', {}))} tiles recorded in {tilde(dl)}" if d else " (not downloaded on this computer yet)"),
           "obtainedDate": got, "sourceFile": tilde(dl.parent) if d else NR, "sourceFileDate": got,
           "dataDate": o["dataDate"], "dataDateFrom": o["dataDateNote"], "newestInData": None, "builtDate": day(m.get("built")),
           "nature": o["nature"], "rely": o["rely"], "landRules": ["Steep ground or valley (Turbines, off by default)"], "sections": o.get("uses", []),
           "display": "not drawn (used by the app); the Ground slope map is made from it", "updates": "No", "refresh": o["refresh"],
           "licence": o["licence"], "credit": o["licence"]}
    rec["rating"] = rating(rec["dataDate"])
    rec["ratingReason"] = f"data dated {rec['dataDate']} ({rec['dataDateFrom']})"
    if rec["rating"] == "Old":
        rec["rating"], rec["ratingReason"] = "Old but stable", rec["ratingReason"] + f"; {o['stable']}"
    out.append(rec)
    # 150 m wind roses from the Bureau of Meteorology (owner-approved download, 21 Nov 2026): tools/download_barra_wind.ts.
    o = ov_extra["index-wind-roses"]
    try:
        ws = json.loads((REPO / "webgis.config.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        ws = {}
    wp = Path(ws.get("windRosesPath") or idx / "wind-roses.json")
    try:
        w = json.loads(wp.read_text(encoding="utf-8")) if wp.exists() else {}
    except ValueError:
        w = {}
    g = w.get("grid") or {}
    built = day(w.get("builtAt"))
    rec = {"id": "index-wind-roses", "name": o["name"], "group": o["group"], "what": o["what"], "kind": "Wind roses (JSON)", "coverage": o["coverage"],
           "count": (g.get("cols", 0) * g.get("rows", 0)) or None, "cells": f"{g['cols']} x {g['rows']} squares of 0.11 degrees" if g else None,
           "bytes": wp.stat().st_size if wp.exists() else None, "crs": "lon/lat (BARRA-R2 grid)", "publisher": o["publisher"],
           "dataset": o["dataset"], "obtained": o["obtained"] + ("" if w else " (not built on this computer yet)"),
           "obtainedDate": built, "sourceFile": tilde(wp) if w else NR, "sourceFileDate": built,
           "dataDate": o["dataDate"], "dataDateFrom": o["dataDateNote"] + (f"; {w.get('months')} months, {w.get('hours')} hours" if w.get("months") else ""),
           "newestInData": None, "builtDate": built, "nature": o["nature"], "rely": o["rely"], "landRules": [], "sections": o.get("uses", []),
           "display": "not drawn (the Wind section's rose)", "updates": "No", "refresh": o["refresh"], "licence": o["licence"], "credit": o["licence"]}
    rec["rating"] = rating(rec["dataDate"])
    rec["ratingReason"] = f"data dated {rec['dataDate']} ({o['dataDateNote']}); a long-term average, the same period as the Global Wind Atlas"
    out.append(rec)
    for key in ("basemap-google-hybrid", "basemap-vicmap-aerial", "basemap-esri-imagery"):
        o = ov_extra[key]
        out.append({"id": key, "name": o["name"], "group": o["group"], "what": o["what"], "kind": "Image tiles", "coverage": o["coverage"],
                    "count": None, "cells": None, "bytes": None, "crs": "Web Mercator (EPSG:3857)", "publisher": o["publisher"], "dataset": NR,
                    "obtained": "not copied: loaded from the provider over the internet while the map is open", "obtainedDate": None,
                    "sourceFile": "none (online)", "sourceFileDate": None, "dataDate": None, "dataDateFrom": None, "builtDate": None,
                    "rating": "Live", "ratingReason": "loaded from the internet each time the map is drawn; the provider does not state imagery dates",
                    "nature": o["nature"], "rely": o["rely"], "landRules": [], "sections": [], "display": "live background",
                    "updates": "Live from the internet", "refresh": "Nothing to refresh: the provider updates it.", "licence": o["licence"], "credit": o["licence"]})
    return out


FIELDS_TO_CHECK = [("what", "what it shows"), ("publisher", "publisher"), ("dataset", "dataset name"), ("obtained", "how it was obtained"),
                   ("sourceFile", "source file"), ("coverage", "coverage"), ("nature", "kind of data"), ("rely", "reliability"),
                   ("refresh", "how to refresh"), ("licence", "licence")]


def state_glossary(vic, catalog, state_name, built=None, own=None):
    """Another state's glossary from the Victorian one: one record per layer in that state's catalogue whose layer
    Victoria also has (the same source file, clipped to the other state). Coverage says which state, the build date is
    that state's tiles' date, and the Victorian land rules and AOI sections are dropped (the state has none yet).
    `built` maps layer id -> build date (YYYY-MM-DD) of that state's tiles. `own`: the state's own records
    (tools/<state>/glossary_records.json), used instead of Victoria's for the same id (a layer with its own source)."""
    by_id = {**{r["id"]: r for r in vic.get("layers", [])}, **{r["id"]: r for r in (own or [])}}
    gby = {g["id"]: g for g in catalog.get("groups", [])}

    def gpath(gid):
        names = []
        while gid and gid in gby and len(names) < 6:
            names.insert(0, gby[gid]["name"].strip())
            gid = gby[gid].get("parent")
        return " / ".join(names)

    records = []
    for layer in catalog.get("layers", []):
        base = by_id.get(layer["id"])
        if not base:
            continue
        rec = dict(base)
        rec["name"] = layer.get("name", rec.get("name"))
        rec["group"] = gpath(layer.get("group")) or rec.get("group")
        cov = rec.get("coverage") or ""
        if state_name == "Australia":  # the Australia-wide map (5 Dec 2026): national layers, not clipped
            rec["coverage"] = "Australia" if layer["id"] != "satellite-imagery" else rec.get("coverage")
        elif cov.startswith("Australia"):
            rec["coverage"] = f"Australia (clipped to {state_name} and nearby)"
        elif layer["id"] != "satellite-imagery":
            rec["coverage"] = f"{state_name} (clipped)"
        rec["landRules"] = []
        rec["sections"] = []
        rec["builtDate"] = (built or {}).get(layer["id"], rec.get("builtDate"))
        rec["display"] = "built" if layer.get("built") else "not built on this computer yet"
        if rec.get("rely"):
            rec["rely"] = rec["rely"].replace(" Used for the transmission rule and Grid.", "")
        records.append(rec)
    return {**{k: v for k, v in vic.items() if k != "layers"}, "state": state_name,
            "generated": dt.datetime.now().replace(microsecond=0).isoformat(), "layers": records}


def download_record(layer, entry, cfg, state_name, group_path, built=None):
    """A state's own layer (its entry reads files with a source.json beside them: the home PC's downloads,
    E:/WebGIS-data/downloads/<state>/<dataset>-<date>/): publisher, licence, service URLs, counts and SHA-256 from
    source.json. None when the layer's files have no source.json (then the Victorian record, if any, is used)."""
    import build_tiles as bt
    sources = [entry["source"]] + entry.get("extra_sources", [])
    files, sj_any = [], None
    for src in sources:
        path = bt.source_path(cfg, src)
        sj = path.parent / "source.json"
        if not sj.exists():
            return None
        meta = json.loads(sj.read_text(encoding="utf-8"))
        if meta.get("status") != "done":
            return None
        sj_any = sj_any or meta
        f = next((x for x in meta.get("files", []) if x.get("file") == path.name), {})
        files.append((path, meta, f))
    meta = sj_any
    cat = entry.get("catalog", {})
    lid = layer["id"]
    urls = [f.get("layer_url") for _, _, f in files if f.get("layer_url")] or [u for u in (meta.get("url") or [])]
    names = [f.get("layer_name") for _, _, f in files if f.get("layer_name")]
    removed = sorted({r for _, _, f in files for r in f.get("removed_fields", [])})
    obtained_day = day(meta.get("date"))
    national = meta.get("state") == "national"
    derived = "(derived)" in (meta.get("dataset") or "") and bool(meta.get("notes"))
    rec = {
        "id": lid, "name": layer.get("name"), "group": group_path(layer.get("group")) or "Other",
        "what": cat.get("what") or (layer.get("name", "") + (". " + cat["notes"] if cat.get("notes") else "")),
        "kind": KIND_WORDS.get(layer.get("kind"), NR),
        "coverage": ("Australia" if state_name == "Australia" else
                     f"Australia (clipped to {state_name} and nearby)" if national else f"{state_name} (clipped)"),
        "count": sum(f.get("features") or 0 for _, _, f in files) or None,
        "cells": None,
        "bytes": sum(f.get("bytes") or 0 for _, _, f in files) or None,
        "crs": "EPSG:4326",
        "publisher": meta.get("publisher") or NR,
        "dataset": "; ".join(names) or meta.get("dataset") or NR,
        "obtained": (("made from a download: " + meta["notes"]) if derived else
                     ("downloaded from " + ", ".join(urls)
                      + (f" (personal fields removed: {', '.join(removed)})" if removed else "")) if urls else NR),
        "obtainedDate": obtained_day,
        "sourceFile": "; ".join(tilde(p) for p, _, _ in files),
        "sourceFileDate": obtained_day,
        "dataDate": obtained_day,
        "dataDateFrom": "our copy of the publisher's live service, taken that day" if obtained_day else None,
        "newestInData": None,
        "builtDate": (built or {}).get(lid),
        "nature": "derived" if derived else "official",
        "rely": (("Made by this project from the publisher's data (see how it was obtained); check against the source "
                  "and the ground. Preliminary prospecting information only.") if derived else
                 ("Official published data, copied on the date shown; check the publisher's current version before "
                  "relying on it. Preliminary prospecting information only.")),
        "landRules": [], "sections": [],
        "display": "built" if layer.get("built") else "not built in this app yet",
        "updates": "No",
        "refresh": (f"Download it again from {urls[0] if urls else 'the publisher'} (a download needs the owner's approval), "
                    f"then rebuild: python tools/build_tiles.py --state {cfg.get('state', '')} {lid}"),
        "licence": meta.get("licence") or NR,
        "credit": cat.get("attribution") or layer.get("attribution"),
        "sourceUrls": urls,
        "sha256": [f.get("sha256") for _, _, f in files if f.get("sha256")],
    }
    copyright_text = sorted({f.get("service_copyright") for _, _, f in files if f.get("service_copyright")})
    if copyright_text:
        rec["serviceCopyright"] = copyright_text
    rec["rating"] = rating(rec["dataDate"])
    rec["ratingReason"] = f"data dated {rec['dataDate']} ({rec['dataDateFrom']})" if rec["dataDate"] else "no date stated"
    rec["notRecorded"] = [label for fld, label in FIELDS_TO_CHECK if (rec.get(fld) in (None, "", NR))]
    if not rec.get("dataDate"):
        rec["notRecorded"].append("date of the data")
    return rec


def main_state(state, out=None):
    """--state: write <catalog>/<state glossary> (catalog/states.json) from the Victorian glossary; reads only."""
    states = json.loads((REPO / "catalog" / "states.json").read_text(encoding="utf-8"))["states"]
    meta = next((x for x in states if x["id"] == state), None)
    if not meta:
        raise SystemExit(f"{state} is not in catalog/states.json")
    cat = json.loads((REPO / "catalog" / meta["catalog"]).read_text(encoding="utf-8"))
    vic = json.loads((REPO / "catalog" / "glossary.json").read_text(encoding="utf-8"))
    tiles = Path(cat.get("tilesDir", ""))
    built = {}
    for layer in cat["layers"]:
        stamp = tiles / (Path(layer["source"]["file"]).stem + ".build.json")
        if stamp.exists():
            built[layer["id"]] = json.loads(stamp.read_text(encoding="utf-8")).get("built", "")[:10] or None
    # The state's hand-written records (tools/<state>/glossary_records.json) replace Victoria's for the same id.
    own_file = REPO / "tools" / state / "glossary_records.json"
    own = json.loads(own_file.read_text(encoding="utf-8"))["layers"] if own_file.exists() else None
    own_ids = {r["id"] for r in (own or [])}
    result = state_glossary(vic, cat, meta["name"], built, own)
    # The state's own downloads (a source.json beside the file) give their own record, replacing a Victorian one.
    import build_tiles as bt
    tcfg = bt.state_config(bt.with_local_settings(bt.load_config(bt.DEFAULT_CONFIG)), state)
    entries = {l["id"]: l for l in tcfg["layers"]}
    gby = {g["id"]: g for g in cat.get("groups", [])}

    def gpath(gid):
        names = []
        while gid and gid in gby and len(names) < 6:
            names.insert(0, gby[gid]["name"].strip())
            gid = gby[gid].get("parent")
        return " / ".join(names)

    by_id = {r["id"]: i for i, r in enumerate(result["layers"])}
    for layer in cat["layers"]:
        entry = entries.get(layer["id"])
        rec = download_record(layer, entry, tcfg, meta["name"], gpath, built) if entry else None
        if rec is None or layer["id"] in own_ids:  # a hand-written record wins
            continue
        if layer["id"] in by_id:
            result["layers"][by_id[layer["id"]]] = rec
        else:
            result["layers"].append(rec)
    pos = {l["id"]: i for i, l in enumerate(cat["layers"])}
    result["layers"].sort(key=lambda r: pos.get(r["id"], len(pos)))
    path = Path(out) if out else REPO / "catalog" / meta["glossary"]
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(result, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    print(json.dumps({"out": str(path), "records": len(result["layers"])}, indent=1))


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--out", default=None)
    p.add_argument("--catalog", default=str(REPO / "catalog" / "layers.json"))
    p.add_argument("--state", help="another state's glossary (e.g. qld), from the Victorian one")
    a = p.parse_args(argv)
    if a.state and a.state != "vic":
        main_state(a.state, a.out)
        return
    a.out = a.out or str(REPO / "catalog" / "glossary.json")
    cfg = json.loads((REPO / "tools" / "tiles.config.json").read_text(encoding="utf-8"))
    cfg_ws = json.loads((REPO / "webgis.config.json").read_text(encoding="utf-8")) if (REPO / "webgis.config.json").exists() else {}
    cat = json.loads(Path(a.catalog).read_text(encoding="utf-8"))
    ov = json.loads((REPO / "tools" / "glossary_overrides.json").read_text(encoding="utf-8"))
    tiles_dir = Path(cfg["settings"]["out_dir"])
    data_dir = Path(cfg_ws.get("sharedDataDir", str(tiles_dir.parent / "shared"))).parent
    gby = {g["id"]: g for g in cat.get("groups", [])}

    def gpath(gid):
        names = []
        while gid and gid in gby and len(names) < 6:
            names.insert(0, gby[gid]["name"].strip())
            gid = gby[gid].get("parent")
        return " / ".join(names)
    groups = {gid: gpath(gid) for gid in gby}
    conf_by = {l["id"]: l for l in cfg["layers"]}
    for r in cfg.get("rasters", []):
        conf_by[r["id"]] = r
    old = old_records(cfg)
    # Source paths the land rules index recorded (Golden Plains, Willatook): used when the catalogue has no build entry.
    lr = Path(cfg_ws.get("landRulesIndexPath", data_dir / "index" / "land-rules.sqlite"))
    lr_paths = {}
    if lr.exists():
        for k, v in ro(lr).execute("SELECT key, value FROM meta WHERE key LIKE 'source_%'"):
            s = json.loads(v)
            lr_paths.setdefault(s["key"], []).append(s)
    records = []
    for layer in cat["layers"]:
        conf = conf_by.get(layer["id"])
        o = ov["layers"].get(layer["id"], {})
        if layer["id"] in ("golden-plains-brolga-buffers", "willatook-brolga-setbacks") and not conf:
            key = "brolgaGoldenPlains" if layer["id"].startswith("golden") else "brolgaWillatook"
            srcs = lr_paths.get(key, [])
            if srcs:
                conf = {"source_file": srcs[0]["path"]}
        if layer["id"] == "wind-turbines" or (conf and conf.get("source", {}).get("root") == "layers"):
            pass
        rec = record_for_layer(layer, conf, old, o, cfg, groups, tiles_dir)
        if layer["id"] in ("golden-plains-brolga-buffers", "willatook-brolga-setbacks") and conf and not layer.get("built"):
            key = "brolgaGoldenPlains" if layer["id"].startswith("golden") else "brolgaWillatook"
            files = lr_paths.get(key, [])
            rec["sourceFile"] = "; ".join(tilde(s["path"]) for s in files)
            rec["count"] = sum(s.get("features_read", 0) for s in files) or rec.get("count")
            rec["display"] = "not drawn on the home map yet; used as a land rule (land rules index)"
            rec["refresh"] = "Redo the tracing from a newer published document, then rerun tools/build_land_rules_index.py."
        if layer["id"] == "hvp-forestry":
            rec["refresh"] = "Redo the extraction from newer HVP maps, then rebuild its tiles (python tools/build_tiles.py hvp-forestry)."
        if layer["id"] == "ground-slope":
            rec["sourceFile"] = tilde(tiles_dir / "ground-elevation.values")
            rec["refresh"] = "Rarely needed: node tools/download_dem.ts (resumable), then python tools/build_terrain.py into a new folder."
        if layer["id"] == "satellite-imagery":
            rec["updates"] = "Live from the internet"
        records.append(rec)
    records += extra_records(cfg, ov["extra"], data_dir)
    for r in records:
        r["notRecorded"] = [label for f, label in FIELDS_TO_CHECK if (r.get(f) in (None, "", NR))]
        if not r.get("dataDate") and r["rating"] != "Live":
            r["notRecorded"].append("date of the data")
    out = {
        "version": 1,
        "generated": dt.datetime.now().replace(microsecond=0).isoformat(),
        "note": "Preliminary prospecting information. None of these layers update by themselves: each is a copy taken on the date shown; the background imagery is the only thing loaded live.",
        "ratings": {"Current": "data dated within about a year", "Ageing": "1-5 years old", "Old": "more than 5 years old", "Old but stable": "more than 5 years old, but what it shows changes very little (the shape of the ground)", "Unknown": "no date stated", "Live": "loaded live from the internet"},
        "layers": records,
    }
    Path(a.out).parent.mkdir(parents=True, exist_ok=True)
    Path(a.out).write_text(json.dumps(out, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    counts = {}
    for r in records:
        counts[r["rating"]] = counts.get(r["rating"], 0) + 1
    print(json.dumps({"out": a.out, "records": len(records), "ratings": counts}, indent=1))


if __name__ == "__main__":
    main()
