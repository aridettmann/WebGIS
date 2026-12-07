"""Build the Birds & bats data from the downloaded VBA Fauna 25 / 100 records (tools/download_vba_fauna.py):

  <downloads>/vba-fauna/fauna-concern.gpkg   layer `records` (EPSG:4326): the map layer's source (tiles:
                                              python tools/build_tiles.py birds-bats-concern)
  faunaIndexPath (default web-gis-data/index/fauna.sqlite): the section's index
      records(id, record_id, source, species, rank, comm_name, record_date, start_year, max_acc_km, lon, lat)
      species(sci, common, grp, rank, color, records)   meta(key, value)

Kept: only records of the 57 concern species (tools/fauna_concern.py: 45 Probable without Brolga, 12 Precautionary),
matched by scientific name (spaces and case ignored); Brolga (taxon 10177) removed. The 25 m and 100 m layers are one
set: a record id in both is kept once (source "Fauna 25 + 100"). Records from before 1980 are left out
(owner, 24 Nov 2026; FIRST_YEAR); a record with no year is kept. People's names and free-text notes
are not kept (the download already drops them; this checks again).

    python tools/build_fauna.py                       # from the download (needs download.json "complete")
    python tools/build_fauna.py --force               # replace existing outputs
    python tools/build_fauna.py --old-cache <folder> --out-dir <scratch folder>   # a sample from the old app's
                                                                                   # Fauna input cache (read only)
    python tools/build_fauna.py --tiles-config        # (re)write the birds-bats-concern entry of tiles.config.json

    # the solar species set (tools/fauna_solar.py; download: tools/download_vba_fauna.py --set solar)
    python tools/build_fauna.py --set solar [--force]   # -> <downloads>/vba-fauna-solar/fauna-solar.gpkg (+ fauna-solar.build.json);
                                                        #    no AOI index; all years kept (the map dims records before 1990)
    python tools/build_fauna.py --set solar --tiles-config   # (re)write the solar-species-vba entry of tiles.config.json
                                                              # then: python tools/build_tiles.py solar-species-vba

Never replaces an output unless --force. No network. Runs under QGIS's Python (osgeo writes the GeoPackage).
"""
import argparse
import gzip
import json
import math
import sqlite3
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import fauna_solar  # noqa: E402
from fauna_concern import GROUP_LABEL, concern_of, is_brolga, species  # noqa: E402

REPO = Path(__file__).resolve().parents[1]
DATA = Path(r"C:\Users\ari.dettmann_bec\code\web-gis-data")
DL = DATA / "downloads" / "vba-fauna"
DL_SOLAR = DATA / "downloads" / "vba-fauna-solar"
DIM_BEFORE = 1990  # solar layer: records from before this year are drawn dimmed (not removed)
SOURCES = {"fauna25": "Fauna 25", "fauna100": "Fauna 100", 6025: "Fauna 25", 6100: "Fauna 100"}
FIRST_YEAR = 1980
NEVER = {"collector", "extra_info", "locn_desc", "ref_etc", "site_id", "survey_id", "project_id"}


def default_index():
    try:
        cfg = json.loads((REPO / "webgis.config.json").read_text(encoding="utf-8"))
        if cfg.get("faunaIndexPath"):
            return Path(cfg["faunaIndexPath"])
    except (OSError, ValueError):
        pass
    return DATA / "index" / "fauna.sqlite"


def read_download(pages_dir):
    """(source name, feature) from the download's pages."""
    for f in sorted(Path(pages_dir).glob("*.json.gz")):
        name = f.name.split("-")[0]
        for feat in json.loads(gzip.decompress(f.read_bytes()))["features"]:
            yield SOURCES[name], feat


def read_old_cache(folder):
    """(source name, feature) from the old app's per-extent answers (read only; overlapping extents repeat records)."""
    for f in sorted(Path(folder).glob("*.json.gz")):
        item = json.loads(gzip.decompress(f.read_bytes()))
        for feat in item.get("features", []):
            yield SOURCES[item["number"]], feat


def point(feat):
    g = feat.get("geometry") or {}
    c = g.get("coordinates")
    if g.get("type") == "MultiPoint" and c:
        c = c[0]
    if g.get("type") not in ("Point", "MultiPoint") or not isinstance(c, list) or len(c) < 2:
        return None
    x, y = float(c[0]), float(c[1])
    if not (math.isfinite(x) and math.isfinite(y) and 140 <= x <= 151 and -40 <= y <= -33):
        return None
    return x, y


def year_of(p):
    """The record's year (its start year, or the year of its date); None when it has neither."""
    for v in (p.get("start_year"), str(p.get("startdate") or "")[:4]):
        try:
            return int(v)
        except (TypeError, ValueError):
            pass
    return None


def collect_solar(rows):
    """The solar set: every year kept (the map dims old records), a record with no year kept; the same exact-name rule,
    the same 25 m / 100 m merge by record id, the same repeat counts."""
    kept, stats = {}, {"records_read": 0, "other_species_left_out": 0, "bad_point_left_out": 0, "repeated_left_out": 0, "in_both_layers": 0, "before_dim_year": 0, "no_year": 0}
    for source, feat in rows:
        stats["records_read"] += 1
        p = feat.get("properties") or {}
        sp = fauna_solar.concern_of(p)
        if not sp:
            stats["other_species_left_out"] += 1
            continue
        xy = point(feat)
        if not xy:
            stats["bad_point_left_out"] += 1
            continue
        rid = str(p.get("record_id") or feat.get("id"))
        if rid in kept:
            if kept[rid]["source"] != source and "+" not in kept[rid]["source"]:
                kept[rid]["source"] = "Fauna 25 + 100"
                stats["in_both_layers"] += 1
            else:
                stats["repeated_left_out"] += 1
            continue
        a = {k: v for k, v in p.items() if k not in NEVER}
        year = year_of(a)
        stats["no_year"] += year is None
        stats["before_dim_year"] += year is not None and year < DIM_BEFORE
        kept[rid] = {"record_id": rid, "source": source, "species": sp["sci"], "rank": sp["rank"], "taxon_group": sp["label"],
                     "species_label": f"{sp['common']} ({sp['sci']})", "comm_name": a.get("comm_name"), "sci_name": a.get("sci_name"),
                     "record_date": str(a.get("startdate") or "")[:10] or None, "start_year": year, "max_acc_km": a.get("max_acc_km"),
                     "totalcount": a.get("totalcount"), "reliability": a.get("reliability"), "recordtype": a.get("recordtype"),
                     "ffg_desc": a.get("ffg_desc"), "epbc_desc": a.get("epbc_desc"), "taxon_type": a.get("taxon_type"),
                     "lon": round(xy[0], 6), "lat": round(xy[1], 6)}
    return list(kept.values()), stats


def collect(rows):
    kept, stats = {}, {"records_read": 0, "brolga_removed": 0, "other_species_left_out": 0, "before_first_year_left_out": 0, "bad_point_left_out": 0, "repeated_left_out": 0, "in_both_layers": 0}
    for source, feat in rows:
        stats["records_read"] += 1
        p = feat.get("properties") or {}
        if is_brolga(p):
            stats["brolga_removed"] += 1
            continue
        sp = concern_of(p)
        if not sp:
            stats["other_species_left_out"] += 1
            continue
        year = year_of(p)
        if year is not None and year < FIRST_YEAR:
            stats["before_first_year_left_out"] += 1
            continue
        xy = point(feat)
        if not xy:
            stats["bad_point_left_out"] += 1
            continue
        rid = str(p.get("record_id") or feat.get("id"))
        if rid in kept:
            if kept[rid]["source"] != source and "+" not in kept[rid]["source"]:
                kept[rid]["source"] = "Fauna 25 + 100"
                stats["in_both_layers"] += 1
            else:
                stats["repeated_left_out"] += 1
            continue
        a = {k: v for k, v in p.items() if k not in NEVER}
        date = str(a.get("startdate") or "")[:10] or None
        kept[rid] = {"record_id": rid, "source": source, "species": sp["sci"], "rank": sp["rank"], "concern": GROUP_LABEL[sp["group"]],
                     "species_label": f"{sp['common']} ({sp['sci']})", "comm_name": a.get("comm_name"), "sci_name": a.get("sci_name"),
                     "record_date": date, "start_year": a.get("start_year"), "max_acc_km": a.get("max_acc_km"),
                     "totalcount": a.get("totalcount"), "reliability": a.get("reliability"), "recordtype": a.get("recordtype"),
                     "ffg_desc": a.get("ffg_desc"), "epbc_desc": a.get("epbc_desc"), "taxon_type": a.get("taxon_type"),
                     "lon": round(xy[0], 6), "lat": round(xy[1], 6)}
    return list(kept.values()), stats


GPKG_FIELDS = [("record_id", "str"), ("source", "str"), ("species", "str"), ("rank", "int"), ("concern", "str"), ("species_label", "str"),
               ("comm_name", "str"), ("sci_name", "str"), ("record_date", "str"), ("start_year", "int"), ("max_acc_km", "real"),
               ("totalcount", "int"), ("reliability", "str"), ("recordtype", "str"), ("ffg_desc", "str"), ("epbc_desc", "str"), ("taxon_type", "str")]


GPKG_FIELDS_SOLAR = [("record_id", "str"), ("source", "str"), ("species", "str"), ("rank", "int"), ("taxon_group", "str"), ("species_label", "str"),
                     ("comm_name", "str"), ("sci_name", "str"), ("record_date", "str"), ("start_year", "int"), ("max_acc_km", "real"),
                     ("totalcount", "int"), ("reliability", "str"), ("recordtype", "str"), ("ffg_desc", "str"), ("epbc_desc", "str"), ("taxon_type", "str")]


def write_gpkg(records, path, fields=None):
    fields = fields or GPKG_FIELDS
    import qgis_python
    qgis_python.ensure_osgeo()
    from osgeo import ogr, osr
    ogr.UseExceptions()
    tmp = path.with_suffix(".building.gpkg")
    if tmp.exists():
        tmp.unlink()
    ds = ogr.GetDriverByName("GPKG").CreateDataSource(str(tmp))
    srs = osr.SpatialReference()
    srs.ImportFromEPSG(4326)
    lyr = ds.CreateLayer("records", srs, ogr.wkbPoint, ["GEOMETRY_NAME=geom", "FID=fid"])
    types = {"str": ogr.OFTString, "int": ogr.OFTInteger, "real": ogr.OFTReal}
    for name, t in fields:
        lyr.CreateField(ogr.FieldDefn(name, types[t]))
    lyr.StartTransaction()
    defn = lyr.GetLayerDefn()
    for r in sorted(records, key=lambda r: (-r["rank"], r["species"])):  # Probable drawn last (on top)
        f = ogr.Feature(defn)
        for name, t in fields:
            v = r.get(name)
            if v is None or v == "":
                continue
            try:
                f.SetField(name, int(v) if t == "int" else float(v) if t == "real" else str(v))
            except (TypeError, ValueError):
                pass
        g = ogr.Geometry(ogr.wkbPoint)
        g.AddPoint_2D(r["lon"], r["lat"])
        f.SetGeometry(g)
        lyr.CreateFeature(f)
    lyr.CommitTransaction()
    ds = None
    if path.exists():
        path.unlink()
    tmp.replace(path)


def write_index(records, stats, path, source, source_date):
    tmp = path.with_suffix(".building.sqlite")
    if tmp.exists():
        tmp.unlink()
    d = sqlite3.connect(tmp)
    d.executescript("""
        CREATE TABLE records (id INTEGER PRIMARY KEY, record_id TEXT, source TEXT, species TEXT, rank INTEGER, comm_name TEXT,
                              record_date TEXT, start_year INTEGER, max_acc_km REAL, lon REAL, lat REAL);
        CREATE TABLE species (sci TEXT PRIMARY KEY, common TEXT, grp TEXT, rank INTEGER, color TEXT, records INTEGER);
        CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
    """)
    d.executemany("INSERT INTO records (record_id, source, species, rank, comm_name, record_date, start_year, max_acc_km, lon, lat) VALUES (?,?,?,?,?,?,?,?,?,?)",
                  [(r["record_id"], r["source"], r["species"], r["rank"], r["comm_name"], r["record_date"], r["start_year"], r["max_acc_km"], r["lon"], r["lat"]) for r in records])
    d.execute("CREATE INDEX records_lat_lon ON records (lat, lon)")
    counts = {}
    for r in records:
        counts[r["species"]] = counts.get(r["species"], 0) + 1
    d.executemany("INSERT INTO species VALUES (?,?,?,?,?,?)", [(s["sci"], s["common"], GROUP_LABEL[s["group"]], s["rank"], s["color"], counts.get(s["sci"], 0)) for s in species()])
    dates = [r["record_date"] for r in records if r["record_date"]]
    meta = {"source": str(source), "source_date": source_date, "records": len(records), "species_with_records": len(counts),
            "newest_record": max(dates, default=None), "oldest_record": min(dates, default=None), **stats,
            "built_at": datetime.now(timezone.utc).isoformat(timespec="seconds"), "built_by": "tools/build_fauna.py"}
    d.executemany("INSERT INTO meta VALUES (?, ?)", [(k, "" if v is None else str(v)) for k, v in meta.items()])
    d.commit()
    d.close()
    if path.exists():
        path.unlink()
    tmp.replace(path)
    return meta


LEVEL_COLORS = {"Probable concern": "#b2182b", "Precautionary concern": "#f4a300"}


def level_counts():
    """[(level, number of listed species)] in the order Probable, Precautionary."""
    out = {label: 0 for label in LEVEL_COLORS}
    for s in species():
        out[GROUP_LABEL[s["group"]]] += 1
    return list(out.items())


def tiles_entry():
    return {
        "id": "birds-bats-concern",
        "source": {"root": "downloads", "path": "vba-fauna/fauna-concern.gpkg", "layer": "records"},
        "sql": "SELECT record_id, source, species, rank, concern, comm_name, sci_name, record_date, start_year, max_acc_km, totalcount, "
               "reliability, recordtype, ffg_desc, epbc_desc, taxon_type, geom FROM {table}",
        "geometry_type": "POINT",
        "minzoom": 5,
        "maxzoom": 14,
        "catalog": {
            "name": "Bird and bat records of concern",
            "group": "constraints-environmental-bird-and-bat-sightings-non-brolga",
            "kind": "circle",
            "defaultVisible": False,
            "defaultOpacity": 1.0,
            # Coloured by concern level (owner, 22 Nov 2026: 57 species colours could not be told apart): deep red and
            # amber with a white halo; bats get a dark ring. Species picked in an AOI's Birds & bats section are drawn
            # on top in their own colours by the app.
            "style": {"color": LEVEL_COLORS["Probable concern"], "halo": "#ffffff", "haloWidth": 1.5, "radius": 6,
                      "categories": {"field": "concern", "values": [
                          {"value": level, "label": f"{level} - {n} species", "color": LEVEL_COLORS[level]} for level, n in level_counts()]},
                      "ring": {"field": "taxon_type", "value": "Bats", "color": "#1b1f24", "width": 2.5, "label": "Bats: dark ring"}},
            "identify": [{"field": "comm_name", "label": "Species"}, {"field": "sci_name", "label": "Scientific name"},
                         {"field": "concern", "label": "Concern group (Gipps 2024)"}, {"field": "record_date", "label": "Date"},
                         {"field": "totalcount", "label": "Count"}, {"field": "max_acc_km", "label": "Position accurate to (km)"},
                         {"field": "reliability", "label": "Reliability"}, {"field": "recordtype", "label": "Record type"},
                         {"field": "ffg_desc", "label": "FFG status"}, {"field": "epbc_desc", "label": "EPBC status"},
                         {"field": "source", "label": "VBA layer"}, {"field": "record_id", "label": "VBA record id"}],
            "attribution": "Victorian Biodiversity Atlas © State of Victoria (DEECA), CC BY 4.0",
            "notes": "Records of the 46 Probable and 12 Precautionary Gipps 2024 concern species (Brolga removed), 1980 onwards. "
                     "A screening order, not a risk score; no record does not mean absence.",
        },
    }


SOLAR_ID = "solar-species-vba"
SOLAR_GROUP = "constraints-environmental-solar-species"


def solar_counts():
    """[(group label, colour, number of listed species)] in legend order."""
    out = {}
    for s in fauna_solar.species():
        out[s["group"]] = out.get(s["group"], 0) + 1
    return [(fauna_solar.GROUP_LABEL[k], fauna_solar.GROUP_COLOR[k], out.get(k, 0)) for k, _, _ in fauna_solar.GROUPS]


def solar_tiles_entry():
    n = len(fauna_solar.SPECIES)
    return {
        "id": SOLAR_ID,
        "source": {"root": "downloads", "path": "vba-fauna-solar/fauna-solar.gpkg", "layer": "records"},
        "sql": "SELECT record_id, source, species, rank, taxon_group, comm_name, sci_name, record_date, start_year, max_acc_km, totalcount, "
               "reliability, recordtype, ffg_desc, epbc_desc, taxon_type, geom FROM {table}",
        "geometry_type": "POINT",
        "minzoom": 5,
        "maxzoom": 14,
        "catalog": {
            "name": "Solar species (VBA)",
            "group": SOLAR_GROUP,
            "kind": "circle",
            "defaultVisible": False,
            "defaultOpacity": 1.0,
            # Coloured by taxon group (the legend rows can be switched off one by one); records from before 1990 are
            # drawn dimmed, not removed (their date is on the card).
            "style": {"color": fauna_solar.GROUP_COLOR["birds"], "halo": "#ffffff", "haloWidth": 1.5, "radius": 5,
                      "categories": {"field": "taxon_group", "values": [
                          {"value": label, "label": f"{label} - {k} species", "color": color} for label, color, k in solar_counts()]},
                      "dim": {"field": "start_year", "before": DIM_BEFORE, "opacity": 0.35, "label": f"Dimmed: record from before {DIM_BEFORE} (or no year)"}},
            "identify": [{"field": "comm_name", "label": "Species"}, {"field": "sci_name", "label": "Scientific name"},
                         {"field": "taxon_group", "label": "Group"}, {"field": "record_date", "label": "Date"},
                         {"field": "totalcount", "label": "Count"}, {"field": "max_acc_km", "label": "Position accurate to (km)"},
                         {"field": "reliability", "label": "Reliability"}, {"field": "recordtype", "label": "Record type"},
                         {"field": "ffg_desc", "label": "FFG status"}, {"field": "epbc_desc", "label": "EPBC status"},
                         {"field": "source", "label": "VBA layer"}, {"field": "record_id", "label": "VBA record id"}],
            "attribution": "Victorian Biodiversity Atlas © State of Victoria (DEECA), CC BY 4.0",
            "notes": f"Records of {n} EPBC- or FFG-listed Victorian species that matter for solar farms (reptiles, frogs, insects, "
                     "ground mammals, grassland and woodland birds). No record does not mean absence; the service withholds some "
                     "sensitive species (e.g. Plains-wanderer, Pink-tailed Worm-lizard). Preliminary prospecting information only.",
        },
    }


def write_solar_tiles_config():
    p = REPO / "tools" / "tiles.config.json"
    cfg = json.loads(p.read_text(encoding="utf-8"))
    if not any(g["id"] == SOLAR_GROUP for g in cfg["groups"]):
        after = next(i for i, g in enumerate(cfg["groups"]) if g["id"] == "constraints-environmental-bird-and-bat-sightings-brolga-sighting")
        cfg["groups"].insert(after + 1, {"id": SOLAR_GROUP, "name": "Solar species", "parent": "constraints-environmental", "order": 3})
    entry = solar_tiles_entry()
    old = next((i for i, l in enumerate(cfg["layers"]) if l["id"] == entry["id"]), None)
    if old is None:
        after = next(i for i, l in enumerate(cfg["layers"]) if l["id"] == "birds-bats-concern")
        cfg["layers"].insert(after + 1, entry)
    else:
        cfg["layers"][old] = entry
    p.write_text(json.dumps(cfg, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"wrote the {entry['id']} entry in {p}")


def build_solar(a):
    gpkg = Path(a.out_dir) / "fauna-solar.gpkg" if a.out_dir else DL_SOLAR / "fauna-solar.gpkg"
    stamp = gpkg.with_name("fauna-solar.build.json")
    if gpkg.exists() and not a.force:
        sys.exit(f"{gpkg} already exists; nothing was written (use --force to replace it).")
    meta_file = DL_SOLAR / "download.json"
    if not meta_file.exists():
        sys.exit("No solar download yet: run python tools/download_vba_fauna.py --set solar first.")
    dl = json.loads(meta_file.read_text(encoding="utf-8"))
    if not dl.get("complete") and not a.partial:
        sys.exit("The download is not complete (download.json); run tools/download_vba_fauna.py --set solar again, or use --partial.")
    t0 = time.time()
    records, stats = collect_solar(read_download(DL_SOLAR / "pages"))
    gpkg.parent.mkdir(parents=True, exist_ok=True)
    write_gpkg(records, gpkg, GPKG_FIELDS_SOLAR)
    by_species, by_group = {}, {}
    for r in records:
        by_species[r["species"]] = by_species.get(r["species"], 0) + 1
        by_group[r["taxon_group"]] = by_group.get(r["taxon_group"], 0) + 1
    dates = [r["record_date"] for r in records if r["record_date"]]
    meta = {"records": len(records), "by_group": by_group, "by_species": by_species, "species_in_list": len(fauna_solar.SPECIES),
            "species_with_records": len(by_species), "not_in_vba_open_data": [s for s, _ in fauna_solar.NOT_IN_VBA_OPEN_DATA],
            "newest_record": max(dates, default=None), "oldest_record": min(dates, default=None), "source_date": dl.get("downloaded"), **stats,
            "built_at": datetime.now(timezone.utc).isoformat(timespec="seconds"), "built_by": "tools/build_fauna.py --set solar"}
    stamp.write_text(json.dumps(meta, indent=1), encoding="utf-8")
    print(json.dumps({**meta, "gpkg": str(gpkg), "gpkg_bytes": gpkg.stat().st_size, "seconds": round(time.time() - t0, 1)}, indent=1))


def write_tiles_config():
    p = REPO / "tools" / "tiles.config.json"
    cfg = json.loads(p.read_text(encoding="utf-8"))
    entry = tiles_entry()
    old = next((i for i, l in enumerate(cfg["layers"]) if l["id"] == entry["id"]), None)
    if old is None:
        after = next(i for i, l in enumerate(cfg["layers"]) if l["id"] == "birds-bats")
        cfg["layers"].insert(after, entry)
    else:
        entry["catalog"]["order"] = cfg["layers"][old]["catalog"].get("order")
        cfg["layers"][old] = entry
    if entry["catalog"].get("order") is None:
        entry["catalog"].pop("order", None)
    p.write_text(json.dumps(cfg, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"wrote the {entry['id']} entry (coloured by concern level) in {p}")


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--set", dest="which", choices=["concern", "solar"], default="concern", help="concern = the 57 bird and bat species (default); solar = the solar species set")
    ap.add_argument("--old-cache", help="read the old app's Fauna input cache folder instead of the download (a sample)")
    ap.add_argument("--out-dir", help="write fauna-concern.gpkg and fauna.sqlite here instead of the defaults")
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--partial", action="store_true", help="allow a download that is not complete (testing)")
    ap.add_argument("--tiles-config", action="store_true", help="only (re)write the tiles.config.json entry")
    a = ap.parse_args(argv)
    if a.which == "solar":
        if a.tiles_config:
            write_solar_tiles_config()
        else:
            build_solar(a)
        return
    if a.tiles_config:
        write_tiles_config()
        return
    if a.out_dir:
        gpkg, index = Path(a.out_dir) / "fauna-concern.gpkg", Path(a.out_dir) / "fauna.sqlite"
        Path(a.out_dir).mkdir(parents=True, exist_ok=True)
    else:
        gpkg, index = DL / "fauna-concern.gpkg", default_index()
    for f in (gpkg, index):
        if f.exists() and not a.force:
            sys.exit(f"{f} already exists; nothing was written (use --force to replace it).")
    t0 = time.time()
    if a.old_cache:
        rows, source, source_date = read_old_cache(a.old_cache), Path(a.old_cache), None
        dates = []
        for f in Path(a.old_cache).glob("*.json.gz"):
            dates.append(json.loads(gzip.decompress(f.read_bytes())).get("captured_at", "")[:10])
        source_date = max(dates, default=None)
    else:
        meta_file = DL / "download.json"
        if not meta_file.exists():
            sys.exit("No download yet: run python tools/download_vba_fauna.py first.")
        dl = json.loads(meta_file.read_text(encoding="utf-8"))
        if not dl.get("complete") and not a.partial:
            sys.exit("The download is not complete (download.json); run tools/download_vba_fauna.py again, or use --partial.")
        rows, source, source_date = read_download(DL / "pages"), DL, dl.get("downloaded")
    records, stats = collect(rows)
    index.parent.mkdir(parents=True, exist_ok=True)
    write_gpkg(records, gpkg)
    meta = write_index(records, stats, index, source, source_date)
    print(json.dumps({**meta, "gpkg": str(gpkg), "gpkg_bytes": gpkg.stat().st_size, "index": str(index),
                      "index_bytes": index.stat().st_size, "seconds": round(time.time() - t0, 1)}, indent=1))


if __name__ == "__main__":
    main()
