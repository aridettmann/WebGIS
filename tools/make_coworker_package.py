"""Make or update the Web GIS INSTALL SET a coworker installs from (docs/dev/coworker-setup.md).

    python tools/make_coworker_package.py --new                 # a new install set: <data>/transfer/web-gis-install-<date>
    python tools/make_coworker_package.py --dest "<folder>"     # make or update an install set in that folder
    python tools/make_coworker_package.py --publish             # update the set named in <data>/coworker-install-folder.txt
    add --dry-run to only say what would change.  ("Send update to coworkers.cmd" in the repo runs --publish.)
    --publish ends with a reminder (never a stop) when the newest "What's new" line (app/web/src/whatsNew/updates.ts)
    is dated before the newest commit: add the line, npm run build, then publish again.

An install set is made to travel through a synced SharePoint / OneDrive folder: a few big files, short paths.

    manifest.json                   version (date and time) and size + SHA-256 of every file below
    Install or update Web GIS.vbs   double-click: opens the setup window (no black window), which waits for OneDrive,
                                    installs to %USERPROFILE%\\WebGIS (or updates it) and starts the app
    setup-window.ps1                that window (run hidden by the .vbs)
    webgis.ico                      the app's icon (the window's; the shortcuts' once installed)
    installer.mjs                  what that does (run by the install's own Node)
    READ ME FIRST.txt               plain words for the coworker
    app.zip                         server source, the built web app (app/web/dist as it is: what is live), geometry,
                                    catalogue, the server's run-time node_modules, webgis.config.json, launch.mjs
    node.zip                        the portable Node
    data\\tiles, data\\index, data\\reference, data\\derived    map data, one plain file each (an update replaces one file)
    data\\tiles\\qld                 another state's tiles (catalog/states.json), in its own folder so it can be made
                                    optional later; its catalogue and glossary travel in app.zip (catalog\\qld)

Making or updating a set copies only what changed: the zips are rebuilt only when a file inside them changed (they are
made byte-for-byte the same from the same files), and a data file only when its checksum changed (checksums are
cached by size and time on this laptop). Nothing changed: nothing is copied and the version stays ("already up to
date"). manifest.json is written last, so a coworker never sees a version before its files. Never in a set: the shared
AOI store, local drafts, downloads, backups, work files. The owner's Windows user name is removed from text metadata in
copied indexes, GeoPackages and reference.json. Nothing is uploaded or sent anywhere. Standard library only.

One folder up from the set, when that is the team folder (it has "Shared store"), the tool also keeps "Set up Web
GIS.vbs": what a new coworker double-clicks once the setup link has made OneDrive sync the team folder
(docs/dev/coworker-setup.md). Older sets' "Install or update Web GIS.cmd" (a black window) is removed from the set.
"""
import argparse
import datetime as dt
import hashlib
import json
import os
import re
import shutil
import sqlite3
import subprocess
import sys

# The install file's name has an arrow (owner, 7 Dec 2026); a cp1252 console must not crash printing it.
for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(errors="replace")
    except (AttributeError, ValueError):
        pass
import time
import zipfile
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
DEFAULT_DATA = Path(r"C:\Users\ari.dettmann_bec\code\web-gis-data")
NODE_DIR = Path(r"C:\Users\ari.dettmann_bec\code\tools\node")
SETTING = "coworker-install-folder.txt"
HASH_CACHE = "coworker-hash-cache.json"
#: The "What's new" list in the app (owner, 3 Dec 2026). --publish reminds when it is older than the newest commit.
WHATS_NEW = REPO / "app" / "web" / "src" / "whatsNew" / "updates.ts"
CHUNK = 8 << 20
ZIP_TIME = (2026, 1, 1, 0, 0, 0)

INDEX_FILES = ["land.sqlite", "dwellings.sqlite", "land-rules.sqlite", "addresses.sqlite", "fauna.sqlite", "wind-roses.json",
               # Queensland AOIs (7 Dec 2026): the server finds these beside the Victorian files.
               "land-qld.sqlite", "dwellings-qld.sqlite"]
TILE_EXTRAS = ["ground-elevation.values", "ground-elevation-overview.values", "ground-elevation.json"]
NODE_FILES = ["node.exe", "LICENSE", "README.md"]
#: Team activity (docs/dev/team-activity.md): the owner's PUBLIC key, made once by tools/make-activity-key.mjs in
#: <data>/keys, travels in the set as activity-key.pem. Each copy encrypts its own Activity file with it.
ACTIVITY_KEY = "activity-key.pem"
ACTIVITY_PUBLIC_KEY = Path("keys") / "activity-public.pem"
#: Owner, 7 Dec 2026: "the team activity recording is only for me right now". The key goes into the set only when
#: this file exists beside it, so coworkers' copies record nothing for the team until the owner turns it on.
ACTIVITY_SHARE_SWITCH = Path("keys") / "share-activity-key-with-coworkers.txt"
SKIP_SRC_DIRS = {"test", "scripts", "__pycache__"}
#: Not needed at run time inside node_modules (types, docs, source maps): smaller zip, shorter paths.
SKIP_MODULE_SUFFIXES = (".d.ts", ".d.mts", ".d.cts", ".md", ".markdown", ".map")


def personal_strings():
    """Strings that would identify the owner in copied metadata: the home folder (both slash styles) and user name."""
    home = Path.home()
    user = os.environ.get("USERNAME") or home.name
    out = {str(home), str(home).replace("\\", "/"), str(home).replace("\\", "\\\\"), user}
    return sorted((s for s in out if len(s) >= 4), key=len, reverse=True)


PERSONAL = personal_strings()
PERSONAL_BYTES = sorted({s.encode("utf-8") for s in PERSONAL} | {s.lower().encode("utf-8") for s in PERSONAL})


def scrub(text):
    for s in PERSONAL:
        text = text.replace(s, "(owner's computer)" if ("\\" in s or "/" in s) else "(owner)")
    return text


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(CHUNK), b""):
            h.update(block)
    return h.hexdigest()


def mentions_owner(path):
    tail = b""
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(CHUNK), b""):
            if any(p in tail + block for p in PERSONAL_BYTES):
                return True
            tail = block[-256:]
    return False


def scrub_sqlite(path):
    """Removes the owner's home folder / user name from text in metadata tables (meta, gpkg_contents, gpkg_metadata)."""
    db = sqlite3.connect(path)
    changed = 0
    try:
        tables = [r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('meta','gpkg_contents','gpkg_metadata')")]
        for table in tables:
            cols = [c[1] for c in db.execute(f"PRAGMA table_info('{table}')") if (c[2] or "").upper() in ("TEXT", "")]
            for col in cols:
                for rowid, v in db.execute(f'SELECT rowid, "{col}" FROM "{table}"').fetchall():
                    if isinstance(v, str) and scrub(v) != v:
                        db.execute(f'UPDATE "{table}" SET "{col}"=? WHERE rowid=?', (scrub(v), rowid))
                        changed += 1
        db.commit()
        if changed:
            db.execute("VACUUM")  # the old text stays in free pages of the file otherwise
    finally:
        db.close()
    return changed


class Item:
    """One file: kind file (copy), text (content), scrub-sqlite / scrub-json (copy, then remove the owner's computer
    from text metadata)."""

    def __init__(self, rel, kind, src=None, content=None):
        self.rel, self.kind, self.src, self.content = rel, kind, src, content

    def size_hint(self):
        return len(self.content.encode("utf-8")) if self.kind == "text" else self.src.stat().st_size

    def source_key(self, cache):
        if self.kind == "text":
            return "t:" + hashlib.sha256(self.content.encode("utf-8")).hexdigest()
        st = self.src.stat()
        key = f"{self.src}|{st.st_size}|{st.st_mtime_ns}"
        if key not in cache:
            cache[key] = sha256_file(self.src)
        # Scrubbed files carry the scrub rules' version, so a change to the rules makes them again.
        return f"{self.kind}{':v2' if self.kind.startswith('scrub') else ''}:" + cache[key]

    def data(self):
        return self.content.encode("utf-8") if self.kind == "text" else self.src.read_bytes()

    def produce(self, out):
        out.parent.mkdir(parents=True, exist_ok=True)
        if self.kind == "text":
            out.write_bytes(self.content.encode("utf-8"))
        else:
            shutil.copyfile(self.src, out)
            if self.kind == "scrub-sqlite":
                scrub_sqlite(out)
            elif self.kind == "scrub-json":
                text = out.read_text(encoding="utf-8")
                if scrub(text) != text:
                    out.write_text(scrub(text), encoding="utf-8")
        return out.stat().st_size, sha256_file(out)


def walk(src, rel, skip_dirs=(), skip=lambda p: False, kind=lambda p: "file"):
    items = []
    for dirpath, dirnames, filenames in os.walk(src):
        dirnames[:] = sorted(d for d in dirnames if d not in skip_dirs and not os.path.islink(os.path.join(dirpath, d)))
        for name in sorted(filenames):
            p = Path(dirpath) / name
            if p.is_symlink() or skip(p):
                continue
            items.append(Item(f"{rel}/{p.relative_to(src).as_posix()}", kind(p), src=p))
    return items


def runtime_packages(nm):
    """Top-level node_modules packages the server and the geometry package need at run time (dependencies, optional and
    peer dependencies that are installed), followed from package.json files. Nested node_modules come with them."""
    roots = []
    for pj in (REPO / "app" / "server" / "package.json", REPO / "app" / "geometry" / "package.json"):
        roots += list(json.loads(pj.read_text(encoding="utf-8")).get("dependencies", {}))
    want = [r for r in roots if r != "@webgis/geometry" and not r.startswith("@types/")]
    seen, found = set(), []
    stack = [(None, name) for name in want]
    while stack:
        base, name = stack.pop()
        here = base / "node_modules" / name if base is not None else nm / name
        if base is not None and not here.exists():
            here = nm / name
        if not here.exists() or here.is_symlink():
            if base is None:
                raise SystemExit(f"{name} is not installed in {nm}; run npm install on this computer first.")
            continue
        key = here.resolve()
        if key in seen:
            continue
        seen.add(key)
        found.append(here)
        pj = json.loads((here / "package.json").read_text(encoding="utf-8"))
        for d in {**pj.get("dependencies", {}), **pj.get("optionalDependencies", {}), **pj.get("peerDependencies", {})}:
            if not d.startswith("@types/"):
                stack.append((here, d))

    def top(p):
        parts = p.relative_to(nm).parts
        return nm / parts[0] / parts[1] if parts[0].startswith("@") else nm / parts[0]

    return sorted({top(p) for p in found})


def catalog_files(catalog):
    names = set()

    def go(v):
        if isinstance(v, dict):
            for x in v.values():
                go(x)
        elif isinstance(v, list):
            for x in v:
                go(x)
        elif isinstance(v, str) and v.lower().endswith((".pmtiles", ".values")):
            names.add(Path(v.replace("\\", "/")).name)

    go(catalog.get("layers", []))
    return sorted(names)


def other_states(repo=None):
    """Every state other than Victoria in catalog/states.json whose catalogue is built: (entry, catalogue). Victoria's
    files are the flat ones as before (catalog/layers.json, data/tiles)."""
    repo = Path(repo) if repo else REPO
    try:
        states = json.loads((repo / "catalog" / "states.json").read_text(encoding="utf-8")).get("states", [])
    except (OSError, ValueError):
        return []
    out = []
    for st in states:
        if st.get("id") == "vic" or not re.fullmatch(r"[a-z]{2,4}", str(st.get("id"))):
            continue
        rel = str(st.get("catalog") or "")
        tiles = str(st.get("tiles") or "")
        if not rel or ".." in rel or not tiles or ".." in tiles or not (repo / "catalog" / rel).exists():
            continue
        out.append((st, json.loads((repo / "catalog" / rel).read_text(encoding="utf-8"))))
    return out


def state_catalog_items(repo=None):
    """app.zip entries for the other states: each catalogue (its tilesDir rewritten to the install's folder) and glossary."""
    repo = Path(repo) if repo else REPO
    items = []
    for st, cat in other_states(repo):
        cat = dict(cat, tilesDir=f"data/tiles/{st['tiles']}")
        items.append(Item(f"catalog/{st['catalog']}", "text", content=json.dumps(cat, ensure_ascii=False, indent=1) + "\n"))
        glossary = repo / "catalog" / str(st.get("glossary") or "")
        if st.get("glossary") and ".." not in str(st["glossary"]) and glossary.is_file():
            items.append(Item(f"catalog/{st['glossary']}", "file", src=glossary))
    return items


def state_tile_items(data, repo=None):
    """Another state's tiles: data/tiles/<state>/<file> (its own folder, so it can be made optional later); and the
    files not on this computer."""
    items, missing = [], []
    for st, cat in other_states(repo):
        for name in catalog_files(cat):
            src = Path(data) / "tiles" / st["tiles"] / name
            if src.exists():
                items.append(Item(f"data/tiles/{st['tiles']}/{name}", "file", src=src))
            else:
                missing.append(f"{st['tiles']}/{name}")
    return items, missing


def config_json(index_present):
    """The install's server config: every path relative to its app folder (…\\WebGIS\\app)."""
    cfg = {
        "port": 8800,
        "host": "127.0.0.1",
        "tilesDir": "../data/tiles",
        "catalogPath": "catalog/layers.json",
        "webDistDir": "app/web/dist",
        "sharedDataDir": "../private/shared",
        "sharedDataDirFile": "../shared-folder.txt",
        "localDataDir": "../private/local",
        "cacheDir": "../private/cache",
        "landIndexPath": "../data/index/land.sqlite",
        "dwellingIndexPath": "../data/index/dwellings.sqlite",
        "landRulesIndexPath": "../data/index/land-rules.sqlite",
        "addressIndexPath": "../data/index/addresses.sqlite",
        "referenceDir": "../data/reference",
        "windRosesPath": "../data/index/wind-roses.json",
        "outside": {"globalWindAtlas": False},
        "installedPath": "../installed.json",
        "updateSourceFile": "../install-source.txt",
        # Team activity (app/server/src/activity.ts): the owner's public key, copied from the set into the install
        # folder. Without the file nothing is written to the team's Activity folder.
        "activityPublicKeyPath": "../" + ACTIVITY_KEY,
    }
    if "fauna.sqlite" in index_present:
        cfg["faunaIndexPath"] = "../data/index/fauna.sqlite"
    return json.dumps(cfg, indent=2) + "\n"


def git_version():
    try:
        rev = subprocess.run(["git", "-C", str(REPO), "rev-parse", "--short", "HEAD"], capture_output=True, text=True, check=True).stdout.strip()
        dirty = subprocess.run(["git", "-C", str(REPO), "status", "--porcelain", "--", "app/server/src", "app/geometry/src"], capture_output=True, text=True, check=True).stdout.strip()
        return rev + (" (with local changes)" if dirty else "")
    except (OSError, subprocess.CalledProcessError):
        return "unknown"


# ---------------------------------------------------------------------------------------------
# The "What's new" reminder (a reminder only: the publish goes ahead either way).
# ---------------------------------------------------------------------------------------------

def newest_whats_new_date(path=WHATS_NEW):
    """The newest `date: 'YYYY-MM-DD'` in the What's new list, or None (no file, no entries)."""
    try:
        text = Path(path).read_text(encoding="utf-8")
    except OSError:
        return None
    dates = re.findall(r"""date:\s*['"](\d{4}-\d{2}-\d{2})['"]""", text)
    return max(dates) if dates else None


def newest_commit_date():
    """The newest commit's date (YYYY-MM-DD, committer date), or None."""
    try:
        out = subprocess.run(["git", "-C", str(REPO), "log", "-1", "--format=%cs", "HEAD"], capture_output=True, text=True, check=True).stdout.strip()
    except (OSError, subprocess.CalledProcessError):
        return None
    return out if re.fullmatch(r"\d{4}-\d{2}-\d{2}", out) else None


def whats_new_reminder(newest_entry, newest_commit):
    """The reminder to print, or None when What's new is as new as the newest commit (or a date is unknown)."""
    if newest_commit is None:
        return None
    if newest_entry is not None and newest_entry >= newest_commit:
        return None
    seen = f"its newest line is dated {newest_entry}" if newest_entry else "it has no dated lines"
    return "\n".join([
        "",
        "REMINDER: What's new may be missing this update.",
        f"  The newest change to the app is from {newest_commit}, but {seen}.",
        "  If coworkers will notice anything new, add a plain-English line at the top of",
        f"  {WHATS_NEW.relative_to(REPO)}, run \"npm run build\", then send the update again.",
        "  (This is only a reminder; the update above went ahead.)",
    ])


# ---------------------------------------------------------------------------------------------
# What goes in the set.
# ---------------------------------------------------------------------------------------------
def app_items(index_present):
    """Files inside app.zip (paths inside the zip)."""
    dist = REPO / "app" / "web" / "dist"
    if not (dist / "index.html").exists():
        raise SystemExit("app/web/dist has no built web app (index.html). Build it first.")
    items = [Item("package.json", "file", src=REPO / "package.json")]
    for pkg in ("server", "geometry"):
        items.append(Item(f"app/{pkg}/package.json", "file", src=REPO / "app" / pkg / "package.json"))
        items += walk(REPO / "app" / pkg / "src", f"app/{pkg}/src", skip_dirs=SKIP_SRC_DIRS, skip=lambda q: q.name.endswith((".test.ts", ".tmp")))
    items += walk(dist, "app/web/dist")
    catalog = json.loads((REPO / "catalog" / "layers.json").read_text(encoding="utf-8"))
    catalog["tilesDir"] = "data/tiles"
    items.append(Item("catalog/layers.json", "text", content=json.dumps(catalog, ensure_ascii=False, indent=1) + "\n"))
    for extra in sorted((REPO / "catalog").iterdir()):
        if extra.is_file() and extra.name != "layers.json":
            items.append(Item(f"catalog/{extra.name}", "file", src=extra))
    items += state_catalog_items()
    tiles_cfg = json.loads((REPO / "tools" / "tiles.config.json").read_text(encoding="utf-8"))
    roots = (tiles_cfg.get("settings") or {}).get("roots") or {}
    # Reference layers read their local copies (data/reference); the original source folders are not on the other laptop.
    tiles_cfg["settings"] = {"roots": {k: f"C:/not-on-this-computer/{k}" for k in roots}}
    items.append(Item("tools/tiles.config.json", "text", content=json.dumps(tiles_cfg, ensure_ascii=False, indent=1) + "\n"))
    for f in ("launch.mjs", "installer.mjs", "geometry-hooks.mjs", "watchdog.mjs", "run-hidden.vbs", "starting.html"):
        items.append(Item(f, "file", src=REPO / "tools" / "coworker" / f))
    items.append(Item("webgis.ico", "file", src=ICON))
    nm = REPO / "node_modules"
    for pkg in runtime_packages(nm):
        # Windows' tar.exe cannot unpack a zip entry whose name is not plain ASCII (one test fixture has a snowman in
        # its folder name): such files, never needed at run time, are left out.
        items += walk(pkg, f"node_modules/{pkg.relative_to(nm).as_posix()}", skip_dirs={".bin"},
                      skip=lambda q: q.name.endswith(SKIP_MODULE_SUFFIXES) or not q.as_posix().isascii())
    for item in items:
        if not item.rel.isascii():
            raise SystemExit(f"{item.rel} has a name Windows' tar.exe cannot unpack from a zip; rename it first.")
    items.append(Item("webgis.config.json", "text", content=config_json(index_present)))
    return items, catalog


def node_items():
    return [Item(f, "file", src=NODE_DIR / f) for f in NODE_FILES if (NODE_DIR / f).exists()]


def data_items(data, catalog):
    items, missing = [], []
    for name in catalog_files(catalog) + TILE_EXTRAS:
        src = data / "tiles" / name
        if src.exists():
            items.append(Item(f"data/tiles/{name}", "file", src=src))
        else:
            missing.append(name)
    more, gone = state_tile_items(data)
    items += more
    missing += gone
    for name in INDEX_FILES:
        if (data / "index" / name).exists():
            items.append(Item(f"data/index/{name}", "scrub-sqlite" if name.endswith(".sqlite") else "file", src=data / "index" / name))
    kind = lambda p: "scrub-sqlite" if p.suffix == ".gpkg" else "scrub-json" if p.suffix == ".json" else "file"
    for sub in ("reference", "derived"):
        if (data / sub).exists():
            items += walk(data / sub, f"data/{sub}", skip=lambda q: q.suffix in (".log", ".tmp", ".building"), kind=kind)
    return items, missing


def activity_key_item(data):
    """The owner's public key for the set, or None when it has not been made (tools/make-activity-key.mjs)."""
    src = Path(data) / ACTIVITY_PUBLIC_KEY if data else None
    if not src or not src.is_file() or b"-----BEGIN PUBLIC KEY-----" not in src.read_bytes():
        return None
    if not (Path(data) / ACTIVITY_SHARE_SWITCH).exists():
        return None
    return Item(ACTIVITY_KEY, "file", src=src)


def top_items(data=None):
    coworker = REPO / "tools" / "coworker"
    key = activity_key_item(data)
    return ([key] if key else []) + [
        Item("installer.mjs", "file", src=coworker / "installer.mjs"),
        Item(INSTALL_STARTER, "file", src=coworker / "setup.vbs"),
        Item("setup-window.ps1", "file", src=coworker / "setup-window.ps1"),
        Item("webgis.ico", "file", src=ICON),
        Item("READ ME FIRST.txt", "text", content=README.replace("\n", "\r\n")),
    ]


def team_starter(dest, dry_run=False):
    """"INSTALL Web GIS.vbs" one folder up from the set, when that is the team folder (it has "Shared store"): what a new
    coworker double-clicks once the setup link has made OneDrive sync the team folder. Written only when it differs.
    Returns the path written (or that would be), else None."""
    team = Path(dest).resolve().parent
    if not (team / "Shared store").is_dir():
        return None
    if team.name == "Other":  # Install, People and Shared store sit in "Other" (7 Dec 2026): the starter goes on top
        team = team.parent
    out = team / TEAM_STARTER
    want = (REPO / "tools" / "coworker" / "setup.vbs").read_bytes()
    old = [team / n for n in OLD_TEAM_STARTERS if (team / n).exists()]
    if out.exists() and out.read_bytes() == want and not old:
        return None
    if dry_run:
        print(f"Would write {out}")
        return out
    tmp = out.with_name(out.name + ".part")
    tmp.write_bytes(want)
    os.replace(tmp, out)
    for f in old:
        f.unlink()
        print(f"Removed {f} (old name of the install file)")
    print(f"Wrote {out} (what a new coworker double-clicks after the setup link)")
    return out


def make_zip(items, out):
    """A zip that is byte-for-byte the same for the same files (fixed times, sorted names)."""
    out.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(out, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        for item in sorted(items, key=lambda i: i.rel):
            info = zipfile.ZipInfo(item.rel, date_time=ZIP_TIME)
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            info.create_system = 0
            z.writestr(info, item.data(), compresslevel=6)
    return out.stat().st_size, sha256_file(out)


def combined_key(items, cache):
    h = hashlib.sha256()
    for item in sorted(items, key=lambda i: i.rel):
        h.update(f"{item.rel}\0{item.source_key(cache)}\n".encode("utf-8"))
    return "zip:" + h.hexdigest()


# ---------------------------------------------------------------------------------------------
# Making / updating a set.
# ---------------------------------------------------------------------------------------------
def load_json(path, default):
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return default


def save_json(path, value):
    path = Path(path)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(value, indent=1) + "\n", encoding="utf-8")
    os.replace(tmp, path)


def plan_changes(old_files, current):
    """Paths whose source differs from the set's manifest (or that are new); paths no longer in the set."""
    changed = sorted(rel for rel, key in current.items() if (old_files.get(rel) or {}).get("source") != key)
    gone = sorted(rel for rel in old_files if rel not in current)
    return changed, gone


def update_set(dest, data, cache_dir, dry_run=False):
    started = time.time()
    dest = Path(dest)
    old = load_json(dest / "manifest.json", {"version": None, "files": {}})
    cache = load_json(cache_dir / HASH_CACHE, {})
    present = [f for f in INDEX_FILES if (data / "index" / f).exists()]
    app, catalog = app_items(present)
    nodes = node_items()
    datas, missing = data_items(data, catalog)
    tops = top_items(data)
    if not any(i.rel == ACTIVITY_KEY for i in tops):
        print(f"  Team activity key not shared (it needs {data / ACTIVITY_PUBLIC_KEY} and {data / ACTIVITY_SHARE_SWITCH}):"
              " coworkers' copies record nothing for the team.")
    print("Checking what changed ...")
    current = {"app.zip": combined_key(app, cache), "node.zip": combined_key(nodes, cache)}
    by_rel = {}
    for item in datas + tops:
        current[item.rel] = item.source_key(cache)
        by_rel[item.rel] = item
    save_json(cache_dir / HASH_CACHE, cache)
    changed, gone = plan_changes(old["files"], current)
    # A file missing from the set folder (deleted by hand, or a copy that stopped half-way) is made again too.
    changed = sorted(set(changed) | {r for r in current if r in old["files"] and not (dest / r).exists()})
    if missing:
        print(f"  Not on this computer (left out): {', '.join(missing)}")
    if not changed and not gone:
        print(f"Already up to date: the install set in {dest} is version {old['version']}; nothing copied.")
        return 0
    size = sum(sum(i.size_hint() for i in (app if r == "app.zip" else nodes)) // 3 if r in ("app.zip", "node.zip") else by_rel[r].size_hint() for r in changed)
    print(f"{len(changed)} file(s) to {'write' if old['version'] is None else 'update'} in {dest}, about {size / 1e6:,.0f} MB"
          + (f"; {len(gone)} no longer needed" if gone else "") + ":")
    for r in changed[:25]:
        print(f"  {r}")
    if len(changed) > 25:
        print(f"  ... and {len(changed) - 25} more")
    if dry_run:
        print("Dry run: nothing was written.")
        return 0
    dest.mkdir(parents=True, exist_ok=True)
    files = {r: v for r, v in old["files"].items() if r in current}
    flagged = []
    for n, rel in enumerate(changed, 1):
        tmp = dest / f"{rel}.part"
        if rel in ("app.zip", "node.zip"):
            size_b, sha = make_zip(app if rel == "app.zip" else nodes, tmp)
        else:
            size_b, sha = by_rel[rel].produce(tmp)
            if mentions_owner(tmp):
                flagged.append(rel)
        os.replace(tmp, dest / rel)
        files[rel] = {"size": size_b, "sha256": sha, "source": current[rel]}
        if size_b > 50e6 or n % 50 == 0:
            print(f"  {n} of {len(changed)}: {rel} ({size_b / 1e6:,.0f} MB)")
    for rel in gone:
        # Everything in the old manifest was made by this tool: data no longer used, and older top files such as
        # "Install or update Web GIS.cmd" (replaced by the .vbs that opens the setup window, 3 Dec 2026).
        (dest / rel).unlink(missing_ok=True)
    made = dt.datetime.now().strftime("%Y-%m-%d %H:%M")
    if old.get("version") and made <= old["version"]:
        made = old["version"] + "+"  # never the same version twice
    manifest = {"version": made, "app": git_version(), "made": dt.datetime.now().isoformat(timespec="seconds"), "files": dict(sorted(files.items()))}
    # Written last: a coworker never sees a version before all its files are in the folder.
    save_json(dest / "manifest.json", manifest)
    total = sum(f["size"] for f in files.values())
    print(f"Install set version {made}: {len(files)} files, {total / 1e9:.2f} GB, in {time.time() - started:.0f} s -> {dest}")
    if flagged:
        print(f"  Still mention the owner's computer in their metadata ({len(flagged)}): {', '.join(flagged[:10])}")
    return 0


def unique_dest(out, name):
    dest = out / name
    n = 2
    while dest.exists():
        dest = out / f"{name}-{n}"
        n += 1
    return dest


#: What the coworker double-clicks in Install (opens the setup window), and its copy one folder up in the team folder.
INSTALL_STARTER = "Install or update Web GIS.vbs"
TEAM_STARTER = "READ INSTRUCTIONS ⬇ then double-click to INSTALL Web GIS.vbs"
# Earlier names of the team-folder starter (owner, 7 Dec 2026: "there should just be an install button"); removed when
# the new one is written so the folder shows one install file.
OLD_TEAM_STARTERS = ("Set up Web GIS.vbs", "INSTALL Web GIS.vbs", "INSTALL Web GIS - read START HERE below first ⬇.vbs")
ICON = REPO / "tools" / "coworker" / "icon" / "webgis.ico"

README = """WEB GIS - READ ME FIRST
=======================

What this is
------------
Web GIS is the wind-farm prospecting map the team uses: AOIs (areas of interest), land, dwellings, turbines, grid,
wetlands, slides and notes. This folder is the INSTALL SET: everything needed to put the app on your laptop. The app
then runs on your laptop (fast, and it works when nobody else's computer is on). The team's work (AOIs, slides,
landowner notes, suggestions) is in the "Shared store" folder next to this one, which everybody's app uses.

Install (once; the first time takes 15-60 minutes, mostly waiting for OneDrive)
-------------------------------------------------------------------------------
1. Click the setup link the owner of the app sent you. If the browser asks to open Microsoft OneDrive, say yes.
   OneDrive starts bringing the "3 Web GIS" folder to your laptop (it shows in File Explorer, under your company's
   name or under "OneDrive - <company>").
2. In that folder double-click "INSTALL Web GIS" (or "Install or update Web GIS" inside Install). A Web GIS setup
   window opens. Leave it open: it waits for OneDrive to finish, installs Web GIS in your own folder,
   C:\\Users\\<you>\\WebGIS, copies and checks about 12 GB of map data (it shows
   how far it is; if you close it, double-click again later and it carries on), sets up the shared folder for you,
   and opens Web GIS in its own window.
   - No black command windows: everything runs in the background, and anything to tell you comes in a window.
   - Do not run anything from inside this synced folder other than "INSTALL Web GIS" / "Install or update Web GIS":
     the app itself always runs from C:\\Users\\<you>\\WebGIS.
3. From then on open Web GIS like any program: press the Windows key, type webgis and press Enter, or double-click
   the Web GIS icon on the Desktop. It also starts by itself when you sign in to Windows, and starts again by itself
   if it ever stops (it checks every minute and gives a busy app a few minutes first). The address is
   http://127.0.0.1:8800/ if you prefer a browser tab.
   - To stop it: "Stop Web GIS" in C:\\Users\\<you>\\WebGIS. It then stays stopped until you open Web GIS again or
     restart the laptop.
   - To turn starting by itself off: "Turn auto-start off" in C:\\Users\\<you>\\WebGIS ("Turn auto-start on" turns
     it back on). It stays off through updates. This is a task for you only in Windows' Task Scheduler,
     "Web GIS (keep running) - installed copy" (no administrator rights); its notes go to
     C:\\Users\\<you>\\WebGIS\\private\\logs\\watchdog.log.

Updates
-------
When the owner of the app sends an update it arrives in this folder by itself, and the app shows "An update is ready":
click "Update now". Web GIS closes itself, brings in the changed files, starts again, and the page reloads (about a
minute). Or just open Web GIS from the Start menu or the Desktop: that brings a waiting update in too. If some files
have not finished syncing, it starts the version you have and finishes the update another time. You can also
double-click "Install or update Web GIS" again at any time.

Things to know
--------------
- "Preliminary prospecting information only": everything the app shows (available land, turbine layouts, setbacks,
  wind, buffers) is an early screening aid. It is not planning-approved, not engineered, not wake-optimised and not a
  substitute for proper surveys, advice or approvals.
- Web GIS records when it is used and how many things are saved (counts only, never what is in them), so the owner
  of the app can help. Only the owner can read it.
- Your name in the app is your Windows sign-in name. Changes save by themselves into the Shared store. If someone else
  saved the same AOI a moment before you, the app says so and reloads; make your change again.
- The Shared store syncs every few seconds to a minute: when two people work on the same AOI, take turns. If a save made
  at the same moment is set aside by OneDrive, the AOI's history says so; nothing is deleted (tell the owner of the app).
- "Still arriving from the shared folder, try again": a file is still syncing; wait a moment.
- If a message says another program is using port 8800, restart the laptop and try again.

If Web GIS does not open
------------------------
- Wait a minute and open Web GIS again (Start menu or Desktop): if the app is busy it now waits for it, and if it is
  stuck it restarts it by itself (and brings in any waiting update).
- Still not opening: restart the laptop, then open Web GIS again. Restarting always clears a stuck copy.
- Still not, or a window says Web GIS is not complete: double-click "Install or update Web GIS" in this folder. It
  repairs the install (only what is missing or changed is copied) and opens the app.
- Tell the owner of the app what the message window said, and send the files in
  C:\\Users\\<you>\\WebGIS\\private\\logs: launcher.log (what opening Web GIS, setup and updates did) and server.log
  (what the app was doing; it notes anything that took more than 3 seconds).

Questions: ask the owner of the app (the colleague who shared this folder with you).
"""


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--data", default=str(DEFAULT_DATA))
    where = p.add_mutually_exclusive_group(required=True)
    where.add_argument("--new", action="store_true", help="a new install set under <data>/transfer")
    where.add_argument("--dest", help="make or update the install set in this folder")
    where.add_argument("--publish", action="store_true", help=f"update the install set named in <data>/{SETTING}")
    p.add_argument("--dry-run", action="store_true")
    args = p.parse_args(argv)
    data = Path(args.data)
    cache_dir = data / "transfer"
    cache_dir.mkdir(parents=True, exist_ok=True)
    if args.new:
        dest = unique_dest(cache_dir, f"web-gis-install-{dt.date.today().isoformat()}")
    elif args.dest:
        dest = Path(args.dest)
    else:
        setting = data / SETTING
        line = ""
        if setting.exists():
            line = next((l.strip().strip('"') for l in setting.read_text(encoding="utf-8-sig").splitlines() if l.strip() and not l.strip().startswith("#")), "")
        if not line:
            print(f"Where should the update go? Put the path of the team's install set folder (for example the synced")
            print(f"\"...\\3 Web GIS\\Install\" folder) on one line in {setting}, then run this again. Nothing was written.")
            return 1
        dest = Path(line)
        if not (dest.is_dir() and (dest / "manifest.json").exists()):
            print(f"{dest} is not an install set (no manifest.json there). Check the path in {setting}. Nothing was written.")
            return 1
    code = update_set(dest, data, cache_dir, args.dry_run)
    if code == 0:
        team_starter(dest, args.dry_run)
    if args.publish:
        note = whats_new_reminder(newest_whats_new_date(), newest_commit_date())
        if note:
            print(note)
    return code


if __name__ == "__main__":
    sys.exit(main())
