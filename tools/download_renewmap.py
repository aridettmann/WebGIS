"""Download RenewMap's Australia-wide wind turbines and projects (licensed API).

Run it yourself in a terminal; it asks for the RenewMap API key and keeps it in memory only
(never on disk, in logs or in the output). Saves the raw API pages plus a source.json with
SHA-256 values into <web-gis-data>/downloads/renewmap/<date>[-n]/ and never overwrites.

    python tools/download_renewmap.py [--data C:/Users/<you>/code/web-gis-data]

Preliminary prospecting information only; RenewMap data is licensed: keep it out of GitHub.
"""
import argparse, datetime, getpass, hashlib, json, sys, time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

BASE = "https://api.renewmap.com.au/api/v1/"
UA = "web-gis-prospecting/1.0"
# (endpoint, page size, extra params)
JOBS = [
    ("turbines", 10000, {}),
    ("projects", 500, {"fields": "all"}),
]


def first_list(payload, name):
    if isinstance(payload, list):
        return payload
    if isinstance(payload, dict):
        if isinstance(payload.get(name), list):
            return payload[name]
        if isinstance(payload.get("features"), list):
            return payload["features"]
        for v in payload.values():
            if isinstance(v, list):
                return v
    return None


def get(url, key):
    req = Request(url, headers={"Authorization": "Bearer " + key, "Accept": "application/json", "User-Agent": UA})
    for attempt in range(3):
        try:
            with urlopen(req, timeout=180) as r:
                return r.read()
        except HTTPError as e:
            if e.code in (429, 500, 502, 503, 504) and attempt < 2:
                time.sleep(10 * (attempt + 1))
                continue
            raise
        except URLError:
            if attempt < 2:
                time.sleep(10 * (attempt + 1))
                continue
            raise


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default=str(Path.home() / "code" / "web-gis-data"))
    ap.add_argument("--only", choices=[j[0] for j in JOBS], help="download just this endpoint")
    args = ap.parse_args()
    root = Path(args.data) / "downloads" / "renewmap"
    day = datetime.date.today().isoformat()
    out = root / day
    n = 2
    while out.exists():
        out = root / f"{day}-{n}"
        n += 1

    key = getpass.getpass("Paste the RenewMap API key (it will not show), then Enter: ").strip()
    if not key:
        sys.exit("No key entered; nothing downloaded.")
    out.mkdir(parents=True)
    source = {"publisher": "RenewMap (licensed)", "api": BASE, "retrieved": datetime.datetime.now().astimezone().isoformat(timespec="seconds"),
              "client": UA, "note": "Preliminary prospecting information only. Licensed data: never commit to GitHub.", "endpoints": {}}
    ok = True
    try:
        for name, size, extra in JOBS:
            if args.only and name != args.only:
                continue
            offset, page, total, files, seen = 0, 0, 0, [], set()
            while True:
                url = BASE + name + "?" + urlencode({"limit": size, "offset": offset, "country": "AU", **extra})
                try:
                    body = get(url, key)
                except HTTPError as e:
                    print(f"{name}: HTTP {e.code} {e.reason}" + (" (turbine access may not be switched on for this key; ask RenewMap)" if e.code in (401, 403) else ""))
                    ok = False
                    break
                rows = first_list(json.loads(body), name)
                if rows is None:
                    print(f"{name}: unexpected reply shape; saved it for a look")
                    rows = []
                f = out / f"{name}-page{page:03d}.json"
                f.write_bytes(body)
                files.append({"file": f.name, "bytes": len(body), "sha256": hashlib.sha256(body).hexdigest(), "records": len(rows), "offset": offset})
                total += len(rows)
                print(f"{name}: page {page} offset {offset} -> {len(rows)} records (total {total})", flush=True)
                # The server may return fewer rows than asked for per page (projects stopped at 961 of
                # several thousand on 7 Dec), so keep going until a page is empty or repeats itself.
                ids = {json.dumps(r.get("id") or r, sort_keys=True) for r in rows}
                if not rows or ids <= seen or page >= 500:
                    break
                seen |= ids
                offset += len(rows)
                page += 1
            source["endpoints"][name] = {"records": total, "page_size": size, "params": extra, "files": files}
    finally:
        key = None
    (out / "source.json").write_text(json.dumps(source, indent=2), encoding="utf-8")
    print(("Done: " if ok else "Finished with problems: ") + str(out))


if __name__ == "__main__":
    main()
