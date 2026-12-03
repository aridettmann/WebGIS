"""Local copies of the reference layers the server reads by area (so it works without the OneDrive data folders).

The reference sections (Airports, Cultural heritage with its RAP areas, Planning, Native vegetation, Telecom, Regional
context with its REZs), the category land rules, the Grid section's terminal stations, the Landowners parcel listings / "Use part of a property"
and the AOI export read these layers near an AOI. The server used to open their source GeoPackages in the OneDrive
folders (tools/tiles.config.json roots); with a local copy present it reads that instead.

Each copy is <out>/<layer id>.gpkg, table `features`, holding exactly what the server reads (the tile config's reader
SQL: the same attribute names), geometry unchanged (same coordinates), with a spatial index. <out>/reference.json
records each copy's source file and its date, the SQL, rows, bytes and when it was made; the server uses a copy only
while its SQL still matches the config (otherwise it reads the source, if present).

    python tools/build_reference_copies.py                  # every layer below that is missing or out of date
    python tools/build_reference_copies.py airports parcels # just these
    python tools/build_reference_copies.py --force          # rebuild even when up to date
    python tools/build_reference_copies.py --list           # what exists, sizes and dates

Default output: `referenceDir` in webgis.config.json, else web-gis-data/reference. Reads the sources only (read
only); a copy is built beside its final name and swapped in when complete. No network. Uses the QGIS GDAL tools.
"""
import argparse
import datetime as dt
import json
import os
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_tiles import DEFAULT_CONFIG, gdal_env, load_config, tool  # noqa: E402

REPO = Path(__file__).resolve().parents[1]
DATA = Path(r"C:\Users\ari.dettmann_bec\code\web-gis-data")
LAYERS = ["airports", "terminal-stations", "energy-projects", "heritage-register", "heritage-inventory",
          "cultural-heritage-sensitivity", "planning-overlays", "planning-zones", "native-vegetation", "telecom-buffer",
          "parcels", "hvp-forestry", "airport-runways", "rez-2026", "rap-boundaries"]


def default_out():
    try:
        cfg = json.loads((REPO / "webgis.config.json").read_text(encoding="utf-8"))
        if cfg.get("referenceDir"):
            return Path(cfg["referenceDir"])
    except (OSError, ValueError):
        pass
    return DATA / "reference"


def layer_defs(cfg):
    roots = cfg["settings"]["roots"]
    out = {}
    for layer in cfg["layers"]:
        src = layer.get("source") or {}
        if layer["id"] not in LAYERS or not str(src.get("path", "")).lower().endswith(".gpkg"):
            continue
        reader = layer.get("reader") or {}
        sql = reader.get("sql") or layer["sql"]
        table = reader.get("layer") or src.get("layer") or "features"
        out[layer["id"]] = {"path": Path(roots[src["root"]]) / src["path"], "sql": sql, "table": table}
    return out


def build_one(cfg, env, lid, d, out_dir, manifest, force):
    src = d["path"]
    if not src.exists():
        print(f"[{lid}] source not on this computer: skipped")
        return
    mtime = dt.datetime.fromtimestamp(src.stat().st_mtime).isoformat(timespec="seconds")
    have = manifest.get(lid)
    final = out_dir / f"{lid}.gpkg"
    if not force and have and have.get("sql") == d["sql"] and have.get("sourceDate") == mtime and final.exists():
        print(f"[{lid}] up to date ({have['rows']:,} rows, {have['bytes'] / 1e6:.0f} MB)")
        return
    tmp = out_dir / f"{lid}.building.gpkg"
    if tmp.exists():
        tmp.unlink()
    sql = d["sql"].replace("{table}", f'"{d["table"]}"')
    t0 = time.time()
    cmd = [tool(cfg, "ogr2ogr"), "-f", "GPKG", str(tmp), str(src), "-sql", sql, "-nln", "features",
           "-lco", "SPATIAL_INDEX=YES", "-gt", "65536"]
    p = subprocess.run(cmd, env=env, capture_output=True, text=True)
    if p.returncode or not tmp.exists():
        print(f"[{lid}] FAILED: {p.stderr[-500:]}")
        if tmp.exists():
            tmp.unlink()
        return
    info = json.loads(subprocess.run([tool(cfg, "ogrinfo"), "-ro", "-so", "-json", str(tmp), "features"], env=env, capture_output=True, text=True).stdout)
    rows = info["layers"][0]["featureCount"]
    os.replace(tmp, final)
    manifest[lid] = {"source": str(src), "sourceDate": mtime, "sql": d["sql"], "rows": rows, "bytes": final.stat().st_size,
                     "builtAt": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"), "seconds": round(time.time() - t0)}
    print(f"[{lid}] {rows:,} rows, {final.stat().st_size / 1e6:.0f} MB, {time.time() - t0:.0f} s", flush=True)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("ids", nargs="*", help=f"layer ids (default: {', '.join(LAYERS)})")
    ap.add_argument("--out", help="folder for the copies (default: referenceDir, else web-gis-data/reference)")
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--list", action="store_true")
    a = ap.parse_args(argv)
    cfg = load_config(DEFAULT_CONFIG)
    env = gdal_env(cfg)
    out_dir = Path(a.out) if a.out else default_out()
    out_dir.mkdir(parents=True, exist_ok=True)
    mpath = out_dir / "reference.json"
    manifest = json.loads(mpath.read_text(encoding="utf-8")).get("layers", {}) if mpath.exists() else {}
    defs = layer_defs(cfg)
    if a.list:
        for lid in LAYERS:
            m = manifest.get(lid)
            if not m:
                print(f"{lid:32} missing")
            else:
                print(f"{lid:32} {m['rows']:>10,} rows {m['bytes'] / 1e6:>8.0f} MB  source {m['sourceDate']}")
        return
    for lid in a.ids or LAYERS:
        if lid not in defs:
            print(f"[{lid}] not a reference layer with a GeoPackage source: skipped")
            continue
        build_one(cfg, env, lid, defs[lid], out_dir, manifest, a.force)
        mpath.write_text(json.dumps({"layers": manifest}, indent=1), encoding="utf-8")
    total = sum(m["bytes"] for m in manifest.values())
    print(f"TOTAL: {len(manifest)} copies, {total / 1e9:.2f} GB in {out_dir}")


if __name__ == "__main__":
    main()
