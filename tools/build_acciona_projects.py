"""Pick ACCIONA's own projects and their turbines out of a RenewMap download, for AOIs that are real ACCIONA sites.

    python tools/build_acciona_projects.py --turbines web-gis-data/downloads/renewmap/2026-12-07 \
        --projects web-gis-data/downloads/renewmap/2026-12-07-3 --date 2026-12-07

Writes <referenceDir>/acciona-projects.json (default web-gis-data/reference), read by the server's
GET /api/acciona-projects: every project whose developer or owner names ACCIONA (wind, solar, battery and others, in
every state, abandoned ones too), with its status, size and turbine points as RenewMap has them. An AOI only stores the
project's id; status and turbines are always read from this file, so run this again after each RenewMap download (with
tools/renewmap_to_gpkg.py, so the map layer and this file have the same date).

Reads the raw JSON only, no network, standard library only. RenewMap data is licensed: the output stays out of git.
Preliminary prospecting information only.
"""
import argparse
import json
import os
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from renewmap_to_gpkg import num, read_pages  # noqa: E402

COMPANY = "acciona"
OUT_NAME = "acciona-projects.json"


def numbers(v):
    """Every number of a list field ([82, 77]), a plain number as a list of one, [] for none."""
    return [n for n in (num(x) for x in (v if isinstance(v, list) else [v])) if n is not None]


def is_acciona(p):
    return COMPANY in f'{p.get("developer") or ""} {p.get("owner") or ""}'.lower()


def build(turbines_raw, projects_raw, date):
    """Pure: the file's content from the raw API lists (project pages overlap: the first copy of an id is kept)."""
    projects = {}
    for p in projects_raw:
        if p["id"] not in projects and is_acciona(p):
            projects[p["id"]] = p
    points = {}
    for t in turbines_raw:
        if t.get("project_id") in projects and t.get("point") and len(t["point"]) >= 2:
            points.setdefault(t["project_id"], []).append(t)
    out = []
    for i, p in projects.items():
        machines, turbines = [], []
        for t in points.get(i, []):
            m = {"mw": numbers(t.get("mw")), "oem": t.get("oem") or "", "model": t.get("model") or "", "hubM": numbers(t.get("hub_height")),
                 "rotorM": numbers(t.get("rotor_diameter")), "tipM": numbers(t.get("rotor_tip_height"))}
            if m not in machines:
                machines.append(m)
            turbines.append([round(float(t["point"][0]), 7), round(float(t["point"][1]), 7), machines.index(m)])
        pt = p.get("point")
        listed = num(p.get("turbines"))
        out.append({"id": i, "name": p.get("project_name") or "", "state": p.get("state") or "", "technology": p.get("technology") or "",
                    "status": p.get("project_status") or "", "approval": p.get("da_status") or "", "sizeMw": num(p.get("project_size_mw")),
                    "turbinesListed": int(listed) if listed is not None else None, "developer": p.get("developer") or "", "owner": p.get("owner") or "",
                    "point": [round(float(pt[0]), 7), round(float(pt[1]), 7)] if pt and len(pt) >= 2 else None, "machines": machines, "turbines": turbines})
    out.sort(key=lambda p: p["name"].lower())
    return {"source": "RenewMap", "note": "RenewMap (licensed): do not share outside the licence or commit to git. Preliminary prospecting information only.",
            "date": date, "company": "ACCIONA", "projects": out}


def default_out():
    data = HERE.parent.parent / "web-gis-data" / "reference"
    try:
        cfg = json.loads((HERE.parent / "webgis.config.json").read_text(encoding="utf-8"))
        return Path(cfg.get("referenceDir") or data)
    except (OSError, ValueError):
        return data


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--turbines", required=True, help="folder with turbines-page*.json")
    ap.add_argument("--projects", required=True, help="folder with projects-page*.json")
    ap.add_argument("--date", required=True, help="the day RenewMap was downloaded, YYYY-MM-DD")
    ap.add_argument("--out-dir", help="default: referenceDir in webgis.config.json, else web-gis-data/reference")
    a = ap.parse_args(argv)
    t_raw, _ = read_pages(a.turbines, "turbines-page*.json", "turbines")
    p_raw, _ = read_pages(a.projects, "projects-page*.json", "projects")
    made = build(t_raw, p_raw, a.date)
    if not made["projects"]:
        raise SystemExit("no ACCIONA project in that download; nothing written")
    out = (Path(a.out_dir) if a.out_dir else default_out()) / OUT_NAME
    tmp = out.with_suffix(".tmp")
    tmp.write_text(json.dumps(made, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    os.replace(tmp, out)
    print(f'{out}: {len(made["projects"])} projects, {sum(len(p["turbines"]) for p in made["projects"])} turbines, {out.stat().st_size / 1e3:.0f} kB')


if __name__ == "__main__":
    main()
