"""Turn a RenewMap API download (tools/download_renewmap.py) into one Australia-wide GeoPackage for the map layers
`wind-turbines` and `wind-farms-renewmap` (tools/tiles.config.json).

    python tools/renewmap_to_gpkg.py --turbines web-gis-data/downloads/renewmap/2026-12-07 \
        --projects web-gis-data/downloads/renewmap/2026-12-07-3 --date 2026-12-07

Writes <layers root>/renewmap_australia_<date>.gpkg (the config's `roots.layers` folder, next to the older
renewmap_wind_turbine_layouts_vic_sa file, which is never touched) plus a README beside it. An existing output is
never overwritten (use --force to replace it, nothing else). Reads the raw JSON only; the JSON, the GeoPackage and the
README are licensed RenewMap data and stay out of git. Needs QGIS's Python (osgeo): it restarts itself under it.

Layers written (EPSG:4326 points):
  renewmap_wind_turbines_australia  one row per turbine; the first value of each list field; state, status and
                                    approval joined from the project (blank when the turbine's project is not in the
                                    projects download); turbine_uid = project_id:lon:lat (7 decimals), "#2" etc. added
                                    for an identical repeat.
  renewmap_wind_projects_australia  onshore and offshore wind projects, de-duplicated by project id (the projects
                                    pages overlap).
Preliminary prospecting information only.
"""
import argparse
import datetime as dt
import glob
import hashlib
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
WIND = ("Onshore Wind", "Offshore Wind")
TURBINE_LAYER = "renewmap_wind_turbines_australia"
PROJECT_LAYER = "renewmap_wind_projects_australia"


def first(v):
    """First value of a list field (None for missing or empty); a plain value stays."""
    if isinstance(v, list):
        return v[0] if v else None
    return v


def num(v):
    try:
        return float(v) if v not in (None, "") else None
    except (TypeError, ValueError):
        return None


def read_pages(folder, pattern, key):
    rows, files = [], []
    for f in sorted(glob.glob(str(Path(folder) / pattern))):
        raw = Path(f).read_bytes()
        files.append({"file": Path(f).name, "bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest()})
        rows += json.loads(raw)[key]
    if not rows:
        raise SystemExit(f"no {pattern} with a '{key}' list in {folder}")
    return rows, files


def build_rows(turbines_raw, projects_raw):
    """Pure: (turbine rows, project rows, stats) from the raw API lists."""
    projects, dup_rows = {}, 0
    for p in projects_raw:
        if p["id"] in projects:
            dup_rows += 1
            continue
        projects[p["id"]] = p
    wind = {i: p for i, p in projects.items() if p.get("technology") in WIND}
    t_rows, seen, unmatched = [], {}, {}
    for t in turbines_raw:
        pt = t.get("point")
        if not pt or len(pt) < 2:
            continue
        lon, lat = float(pt[0]), float(pt[1])
        uid = f'{t["project_id"]}:{lon:.7f}:{lat:.7f}'
        seen[uid] = seen.get(uid, 0) + 1
        if seen[uid] > 1:
            uid += f"#{seen[uid]}"
        p = projects.get(t["project_id"])
        if p is None:
            unmatched[t["project_id"]] = t.get("project_name")
        p = p or {}
        t_rows.append({
            "turbine_uid": uid, "project_id": t["project_id"], "project_name": t.get("project_name") or p.get("project_name") or "",
            "state": p.get("state") or "", "technology": p.get("technology") or "", "project_status": p.get("project_status") or "",
            "da_status": p.get("da_status") or "", "mw": num(first(t.get("mw"))), "oem": t.get("oem") or "", "model": t.get("model") or "",
            "hub_height": num(first(t.get("hub_height"))), "rotor_diam": num(first(t.get("rotor_diameter"))),
            "tip_height": num(first(t.get("rotor_tip_height"))), "developer": p.get("developer") or "", "owner": p.get("owner") or "",
            "longitude": lon, "latitude": lat})
    p_rows = []
    for i, p in wind.items():
        pt = p.get("point")
        if not pt or len(pt) < 2:
            continue
        p_rows.append({
            "id": i, "project_name": p.get("project_name") or "", "state": p.get("state") or "", "technology": p.get("technology") or "",
            "project_status": p.get("project_status") or "", "da_status": p.get("da_status") or "",
            "size_mw": num(p.get("project_size_mw")), "turbine_count": p.get("turbines"), "developer": p.get("developer") or "",
            "owner": p.get("owner") or "", "rez": p.get("rez") or "", "council_area": p.get("council_area") or "",
            "longitude": float(pt[0]), "latitude": float(pt[1])})
    stats = {"turbines": len(t_rows), "turbine_projects": len({r["project_id"] for r in t_rows}),
             "unmatched_turbine_projects": len(unmatched), "unmatched_turbines": sum(1 for r in t_rows if not r["state"] and r["project_id"] in unmatched),
             "duplicate_uids": sum(n - 1 for n in seen.values() if n > 1), "project_rows_read": len(projects_raw),
             "project_unique": len(projects), "project_overlap_rows_dropped": dup_rows, "wind_projects": len(p_rows),
             "onshore": sum(1 for r in p_rows if r["technology"] == "Onshore Wind"), "offshore": sum(1 for r in p_rows if r["technology"] == "Offshore Wind")}
    return t_rows, p_rows, stats, unmatched


T_FIELDS = [("turbine_uid", "s"), ("project_id", "s"), ("project_name", "s"), ("state", "s"), ("technology", "s"), ("project_status", "s"),
            ("da_status", "s"), ("mw", "r"), ("oem", "s"), ("model", "s"), ("hub_height", "r"), ("rotor_diam", "r"), ("tip_height", "r"),
            ("developer", "s"), ("owner", "s"), ("longitude", "r"), ("latitude", "r")]
P_FIELDS = [("id", "s"), ("project_name", "s"), ("state", "s"), ("technology", "s"), ("project_status", "s"), ("da_status", "s"),
            ("size_mw", "r"), ("turbine_count", "i"), ("developer", "s"), ("owner", "s"), ("rez", "s"), ("council_area", "s"),
            ("longitude", "r"), ("latitude", "r")]


def write_layer(ds, name, fields, rows):
    from osgeo import ogr, osr
    srs = osr.SpatialReference()
    srs.ImportFromEPSG(4326)
    srs.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    lyr = ds.CreateLayer(name, srs, ogr.wkbPoint, ["GEOMETRY_NAME=geom", "FID=fid"])
    kinds = {"s": ogr.OFTString, "r": ogr.OFTReal, "i": ogr.OFTInteger}
    for fname, k in fields:
        lyr.CreateField(ogr.FieldDefn(fname, kinds[k]))
    lyr.StartTransaction()
    for r in rows:
        f = ogr.Feature(lyr.GetLayerDefn())
        for fname, _ in fields:
            if r.get(fname) is not None:
                f.SetField(fname, r[fname])
        g = ogr.Geometry(ogr.wkbPoint)
        g.AddPoint_2D(r["longitude"], r["latitude"])
        f.SetGeometry(g)
        lyr.CreateFeature(f)
    lyr.CommitTransaction()


def layers_root():
    cfg = json.loads((HERE / "tiles.config.json").read_text(encoding="utf-8"))
    roots = dict(cfg["settings"]["roots"])
    for local in (HERE / "tiles.config.local.json", HERE / "tiles.settings.local.json"):
        if local.exists():
            roots.update(json.loads(local.read_text(encoding="utf-8")).get("roots", {}) or {})
    return Path(roots["layers"])


def readme(date, stats, t_files, p_files, unmatched, gpkg_name):
    lines = [f"# RenewMap Australia-wide wind data, {date}", "",
             "RenewMap (licensed). Preliminary prospecting information only. Licensed data: do not share outside the licence or commit to git.", "",
             f"- File: `{gpkg_name}` (EPSG:4326 points), made by `tools/renewmap_to_gpkg.py` on {dt.date.today().isoformat()}.",
             f"- Layer `{TURBINE_LAYER}`: {stats['turbines']:,} turbines from {stats['turbine_projects']} projects. "
             "Hub height, rotor, tip height and MW are the first value where RenewMap gives a list (mixed-model farms list several); "
             "many turbines have blank dimensions because RenewMap has none.",
             f"- Layer `{PROJECT_LAYER}`: {stats['wind_projects']:,} wind projects ({stats['onshore']} onshore, {stats['offshore']} offshore), "
             "one point per project (RenewMap's project location, not a turbine).",
             "- `state`, `project_status` and `da_status` on turbines come from the matching project; blank where the project is not in the projects download.",
             f"- Unmatched: {stats['unmatched_turbine_projects']} turbine project ids ({stats['unmatched_turbines']:,} turbines) have no project record "
             "(some are outside Australia, for example New Zealand). Their state/status are blank and the state map clips drop the ones outside the state border.",
             f"- Paging overlap: the projects download has {stats['project_rows_read']:,} rows but {stats['project_unique']:,} unique ids; "
             f"{stats['project_overlap_rows_dropped']} repeats were dropped (first copy kept).",
             f"- Turbine ids: `project_id:lon:lat` (7 decimals); {stats['duplicate_uids']} identical repeat got a `#2` suffix.",
             "", "## Source files (SHA-256)", ""]
    for label, files in (("Turbines", t_files), ("Projects", p_files)):
        for f in files:
            lines.append(f"- {label}: `{f['file']}` {f['bytes']:,} bytes, `{f['sha256']}`")
    lines += ["", "Retrieval details: `source.json` in each download folder under `web-gis-data/downloads/renewmap/`.", "",
              "## Unmatched turbine projects", ""]
    lines += [f"- {n or '(no name)'} (`{i}`)" for i, n in sorted(unmatched.items(), key=lambda kv: str(kv[1]))] or ["- none"]
    return "\n".join(lines) + "\n"


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--turbines", required=True, help="folder with turbines-page*.json")
    ap.add_argument("--projects", required=True, help="folder with projects-page*.json")
    ap.add_argument("--date", required=True, help="retrieval date, YYYY-MM-DD (goes in the file name)")
    ap.add_argument("--out-dir", help="default: the config's roots.layers folder")
    ap.add_argument("--force", action="store_true", help="replace an existing output of the same name")
    a = ap.parse_args(argv)
    from qgis_python import ensure_osgeo
    ensure_osgeo()
    from osgeo import gdal, ogr
    gdal.UseExceptions()
    ogr.UseExceptions()
    out_dir = Path(a.out_dir) if a.out_dir else layers_root()
    out = out_dir / f"renewmap_australia_{a.date}.gpkg"
    note = out.with_name(out.stem + "_README.md")
    if (out.exists() or note.exists()) and not a.force:
        raise SystemExit(f"{out} already exists; not overwritten (--force replaces it)")
    t_raw, t_files = read_pages(a.turbines, "turbines-page*.json", "turbines")
    p_raw, p_files = read_pages(a.projects, "projects-page*.json", "projects")
    t_rows, p_rows, stats, unmatched = build_rows(t_raw, p_raw)
    if out.exists():
        out.unlink()
    ds = ogr.GetDriverByName("GPKG").CreateDataSource(str(out))
    write_layer(ds, TURBINE_LAYER, T_FIELDS, t_rows)
    write_layer(ds, PROJECT_LAYER, P_FIELDS, p_rows)
    ds = None
    note.write_text(readme(a.date, stats, t_files, p_files, unmatched, out.name), encoding="utf-8")
    print(json.dumps({"gpkg": str(out), "readme": str(note), **stats}, indent=2))


if __name__ == "__main__":
    main()
