"""Build a transfer package of the app and its data for another computer.

    python tools/make_transfer_package.py            # writes to <data>/transfer/web-gis-transfer-<date>/
    python tools/make_transfer_package.py --out D:/somewhere

Nothing is uploaded or sent anywhere: this only writes files to a local folder.

Contents
- web-gis.bundle          git bundle of every branch (clone it, then check out the branch in README.txt)
- tiles-N.zip             the built *.pmtiles listed in catalog/layers.json (stored, not re-compressed),
                          split so no archive is larger than --max-gb
- data.zip                index/land.sqlite and shared/aois (the saved AOIs)
- webgis.config.example.json   config with placeholder paths
- README.txt, MANIFEST.txt     set-up steps; size and SHA-256 of every file
"""
import argparse
import datetime as dt
import hashlib
import json
import sqlite3
import subprocess
import sys
import zipfile
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
DATA = Path(r"C:\Users\ari.dettmann_bec\code\web-gis-data")


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 22), b""):
            h.update(block)
    return h.hexdigest()


def git(*args):
    return subprocess.run(["git", "-C", str(REPO), *args], capture_output=True, text=True, check=True).stdout.strip()


def main():
    ap = argparse.ArgumentParser(description="Build a local transfer package (no upload).")
    ap.add_argument("--out", help="folder to write the package folder into")
    ap.add_argument("--max-gb", type=float, default=1.9, help="largest tile archive, in GB")
    a = ap.parse_args()

    if git("status", "--porcelain", "--untracked-files=no"):
        sys.exit("The repo has uncommitted changes to tracked files; commit them first so the bundle is complete.")
    branch, commit = git("rev-parse", "--abbrev-ref", "HEAD"), git("rev-parse", "HEAD")
    today = dt.date.today().isoformat()
    out = Path(a.out) if a.out else DATA / "transfer"
    pkg, n = out / f"web-gis-transfer-{today}", 1
    while pkg.exists():  # nothing is overwritten: a second package on the same day gets -2, -3, ...
        n += 1
        pkg = out / f"web-gis-transfer-{today}-{n}"
    pkg.mkdir(parents=True)

    print("git bundle ...", flush=True)
    subprocess.run(["git", "-C", str(REPO), "bundle", "create", str(pkg / "web-gis.bundle"), "--all"], check=True)

    catalog = json.loads((REPO / "catalog" / "layers.json").read_text(encoding="utf-8"))
    tiles = []
    for layer in catalog["layers"]:
        f = DATA / "tiles" / layer["source"]["file"]
        if layer.get("built") and f.exists() and f not in tiles:
            tiles.append(f)
    not_built = [l["id"] for l in catalog["layers"] if not (l.get("built") and (DATA / "tiles" / l["source"]["file"]).exists())]
    groups, current, size = [], [], 0
    for f in sorted(tiles, key=lambda p: -p.stat().st_size):
        if current and size + f.stat().st_size > a.max_gb * 1e9:
            groups.append(current)
            current, size = [], 0
        current.append(f)
        size += f.stat().st_size
    if current:
        groups.append(current)
    for n, group in enumerate(groups, 1):
        print(f"tiles-{n}.zip ({len(group)} files) ...", flush=True)
        with zipfile.ZipFile(pkg / f"tiles-{n}.zip", "w", zipfile.ZIP_STORED, allowZip64=True) as z:
            for f in group:
                z.write(f, f"tiles/{f.name}")

    print("data.zip ...", flush=True)
    aois = DATA / "shared" / "aois"
    with zipfile.ZipFile(pkg / "data.zip", "w", zipfile.ZIP_DEFLATED, allowZip64=True, compresslevel=6) as z:
        z.write(DATA / "index" / "land.sqlite", "index/land.sqlite")
        for f in sorted(aois.rglob("*")):
            if f.is_file():
                z.write(f, "shared/aois/" + f.relative_to(aois).as_posix())
    n_aois = sum(1 for d in aois.iterdir() if d.is_dir())
    db = sqlite3.connect(f"file:{(DATA / 'index' / 'land.sqlite').as_posix()}?mode=ro", uri=True)
    meta = dict(db.execute("SELECT key, value FROM meta"))
    db.close()
    index_note = f"{int(meta['properties_count']):,} properties, version {meta['properties_version']}"

    config = json.loads((REPO / "webgis.config.json").read_text(encoding="utf-8"))
    for key, sub in (("tilesDir", "tiles"), ("sharedDataDir", "shared"), ("localDataDir", "local"), ("landIndexPath", "index/land.sqlite")):
        config[key] = f"<DATA FOLDER>/{sub}"
    (pkg / "webgis.config.example.json").write_text(json.dumps(config, indent=2) + "\n", encoding="utf-8")

    (pkg / "README.txt").write_text(f"""Web GIS (new app) - transfer package, {today}
Preliminary prospecting information only. Contains the owner's saved AOIs: keep it private.

Code: git bundle of all branches. Use branch {branch}, commit {commit}.
Data: {len(tiles)} built map-tile layers, the land index ({index_note}) and {n_aois} saved AOIs.
Layers in the catalogue without tiles in this package ({len(not_built)}): {", ".join(not_built) or "none"}.

Needs: Node.js 26 (built with v26.13.1) and Git. No QGIS and no Python are needed to run it.

Set-up
1. Choose two folders outside any synced drive, e.g. C:\\code\\web-gis (code) and C:\\code\\web-gis-data (data).
2. git clone web-gis.bundle C:\\code\\web-gis   then in that folder:  git checkout {branch}
3. Unzip every tiles-N.zip and data.zip into the data folder (replace older files if this is an update;
   keep your own <data>\\shared\\aois if you have edited AOIs on that computer). You should end up with
   <data>\\tiles\\*.pmtiles, <data>\\index\\land.sqlite and <data>\\shared\\aois\\...   Create an empty <data>\\local.
4. Copy webgis.config.example.json over C:\\code\\web-gis\\webgis.config.json and replace <DATA FOLDER>
   with the data folder (use forward slashes, e.g. C:/code/web-gis-data).
5. In C:\\code\\web-gis:  npm install   then  npm run build   then  npm start
6. Open http://127.0.0.1:8800

More detail: docs/dev/running.md and docs/RESUME.md in the code.
The saved AOIs here are a copy: changes made on one computer do not appear on the other.
The satellite background needs an internet connection; everything else is local.
""", encoding="utf-8")

    lines = [f"Web GIS transfer package {today}", f"branch {branch}", f"commit {commit}", ""]
    total = 0
    for f in sorted(pkg.iterdir()):
        if f.name == "MANIFEST.txt":
            continue
        print(f"sha256 {f.name} ...", flush=True)
        total += f.stat().st_size
        lines.append(f"{sha256(f)}  {f.stat().st_size:>13,}  {f.name}")
    lines += ["", f"total {total:,} bytes in {len(lines) - 4} files"]
    (pkg / "MANIFEST.txt").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print("\n".join(lines))
    print(f"\nPackage folder: {pkg}")


if __name__ == "__main__":
    main()
