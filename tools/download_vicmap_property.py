"""Download the statewide Vicmap Property polygons (all sizes) from the Victorian
Government's open-data WFS, for the full `properties` tile layer.

ONLY RUN THIS WITH THE OWNER'S APPROVAL (it calls an outside service).
Standard library + the QGIS GDAL tools only; nothing to install.

    # small test: first 2,000 properties into a separate folder
    python tools/download_vicmap_property.py --limit 2000 --out C:/Users/ari.dettmann_bec/code/web-gis-data/downloads/vicmap-property-test

    # full run (resumes automatically if interrupted - just run it again)
    python tools/download_vicmap_property.py

    # only rebuild the GeoPackage from pages already saved
    python tools/download_vicmap_property.py --merge

What it does
- Service: https://opendata.maps.vic.gov.au/geoserver/wfs (DataVic open data, the same
  service the old app queried live), type `open-data-platform:v_property_mp`.
- One connection, paged requests sorted by `prop_pfi`; each page asks for the properties after
  the last one of the page before (`cql_filter=prop_pfi>'...'`), because asking by position times
  out on the service millions of rows in. A 1 s pause between pages, exponential back-off on errors.
- Each page is saved as `pages/page-NNNNN.json.gz` (GeoJSON, gzip); re-running skips pages
  already saved, so an interrupted download resumes.
- Generic User-Agent; nothing about the owner or project is sent.
- Refuses to start if less than `--min-free-gb` (default 25) would remain after the
  download + work files (estimate 15 GB).
- Afterwards GDAL (only) reads the saved pages into `vicmap-property.gpkg` (EPSG:7855).
  The downloaded data is treated as untrusted: it is never executed or imported as code.
- Writes `download.json` (URL, date, feature count, fields, licence text) next to the data.

Licence: Vicmap Property © State of Victoria (Department of Transport and Planning),
Creative Commons Attribution 4.0 International.
"""
import argparse
import datetime as dt
import gzip
import json
import re
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

from build_tiles import DEFAULT_CONFIG, gdal_env, load_config, tool

URL = "https://opendata.maps.vic.gov.au/geoserver/wfs"
TYPENAME = "open-data-platform:v_property_mp"
DEFAULT_OUT = Path(r"C:\Users\ari.dettmann_bec\code\web-gis-data\downloads\vicmap-property")
PAGE = 5000
USER_AGENT = "web-gis-tiles/1.0 (offline data prep)"
LICENCE = "Vicmap Property © State of Victoria (Department of Transport and Planning), CC BY 4.0"
ESTIMATED_GB = 15  # pages + GeoPackage + tile work files


def get(params, tries=8):
    """One GET with exponential back-off (5 s doubling to 5 min)."""
    url = URL + "?" + urllib.parse.urlencode(params)
    wait = 5
    for _ in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept-Encoding": "gzip"})
            with urllib.request.urlopen(req, timeout=180) as r:
                data = r.read()
                if r.headers.get("Content-Encoding") == "gzip":
                    data = gzip.decompress(data)
                return data
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            print(f"  request failed ({e}); retry in {wait}s", flush=True)
            time.sleep(wait)
            wait = min(wait * 2, 300)
    raise RuntimeError("giving up after repeated errors: " + url)


def last_pfi(page_file):
    """The highest prop_pfi in a saved page (pages are sorted by prop_pfi, as text)."""
    features = json.loads(gzip.decompress(page_file.read_bytes()))["features"]
    pfi = str(features[-1]["properties"]["prop_pfi"])
    if not re.fullmatch(r"[0-9A-Za-z_-]+", pfi):
        raise RuntimeError(f"unexpected prop_pfi in {page_file.name}: {pfi!r}")
    return pfi


def total_count():
    xml = get({"service": "WFS", "version": "2.0.0", "request": "GetFeature", "typeNames": TYPENAME,
               "resultType": "hits"}).decode("utf-8", "replace")
    m = re.search(r'numberMatched="(\d+)"', xml)
    if not m:
        raise RuntimeError("could not read numberMatched: " + xml[:300])
    return int(m.group(1))


def download(out, min_free_gb, limit=None):
    out.mkdir(parents=True, exist_ok=True)
    pages = out / "pages"
    pages.mkdir(exist_ok=True)
    free = shutil.disk_usage(out).free / 1e9
    need = ESTIMATED_GB if not limit else 0.1
    if free - need < min_free_gb:
        sys.exit(f"Only {free:.0f} GB free; the download + work files (~{need} GB) would leave less than {min_free_gb} GB.")
    n_service = total_count()
    print(f"{n_service:,} properties on the service", flush=True)
    n = min(n_service, limit) if limit else n_service
    page = min(PAGE, n)
    npages = (n + page - 1) // page
    print(f"fetching {n:,} in {npages} pages of {page}", flush=True)
    started, fetched, new_pages = time.time(), 0, 0
    for i in range(npages):
        f = pages / f"page-{i:05d}.json.gz"
        want = min(page, n - i * page)
        if f.exists():
            fetched += want
            continue
        params = {"service": "WFS", "version": "2.0.0", "request": "GetFeature", "typeNames": TYPENAME,
                  "outputFormat": "application/json", "srsName": "EPSG:7855", "sortBy": "prop_pfi", "count": want}
        if i:
            # Continue after the last property of the previous page. Asking by position (startIndex)
            # times out on the service once it is millions of rows in (seen at 3,520,000).
            params["cql_filter"] = f"prop_pfi>'{last_pfi(pages / f'page-{i - 1:05d}.json.gz')}'"
        # The service sometimes cuts a response short, so a page is only kept when it is
        # complete JSON with the expected number of properties.
        for attempt in range(6):
            data = get(params)
            if not data.lstrip().startswith(b"{"):
                raise RuntimeError(f"page {i}: unexpected response: {data[:200]!r}")
            try:
                got = len(json.loads(data)["features"])
            except ValueError:
                got = -1
            if got == want:
                break
            print(f"  page {i + 1}: incomplete response ({got} of {want}); asking again", flush=True)
            time.sleep(10)
        else:
            raise RuntimeError(f"page {i}: still incomplete after repeated tries")
        tmp = f.with_suffix(".tmp")
        tmp.write_bytes(gzip.compress(data, 6))
        tmp.replace(f)
        fetched += got
        new_pages += 1
        left = (time.time() - started) / new_pages * (npages - i - 1)
        print(f"  page {i + 1}/{npages}: {fetched:,} features fetched, ~{left / 60:.0f} min left", flush=True)
        time.sleep(1.0)  # be polite to the service
    return n


def merge(out, expected=None):
    """Read the saved pages with GDAL into one GeoPackage (EPSG:7855)."""
    cfg = load_config(DEFAULT_CONFIG)
    env = gdal_env(cfg)
    gpkg = out / "vicmap-property.gpkg"
    if gpkg.exists():
        gpkg.unlink()
    files = sorted((out / "pages").glob("page-*.json.gz"))
    if not files:
        sys.exit("no pages to merge")
    for k, f in enumerate(files):
        cmd = [tool(cfg, "ogr2ogr"), "-f", "GPKG", str(gpkg), "/vsigzip/" + str(f), "-nln", "properties",
               "-a_srs", "EPSG:7855", "-nlt", "PROMOTE_TO_MULTI", "-gt", "65536"]
        if k:
            cmd.append("-append")
        p = subprocess.run(cmd, env=env, capture_output=True, text=True)
        if p.returncode:
            sys.exit(f"ogr2ogr failed on {f.name}: {p.stderr[-400:]}")
        if k % 50 == 0:
            print(f"  merged {k + 1}/{len(files)} pages", flush=True)
    info = json.loads(subprocess.run([tool(cfg, "ogrinfo"), "-ro", "-so", "-json", str(gpkg), "properties"],
                                     env=env, capture_output=True, text=True).stdout)
    lyr = info["layers"][0]
    record = {"url": URL, "typename": TYPENAME, "downloaded": dt.date.today().isoformat(),
              "features": lyr["featureCount"], "expected": expected, "licence": LICENCE, "file": str(gpkg),
              "fields": [fd["name"] for fd in lyr["fields"]]}
    (out / "download.json").write_text(json.dumps(record, indent=1), encoding="utf-8")
    print(json.dumps(record, indent=1))
    print(f"FINAL COUNT: {lyr['featureCount']:,} properties in {gpkg}")
    if expected and lyr["featureCount"] != expected:
        print(f"WARNING: {lyr['featureCount']:,} merged but {expected:,} were requested")


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description="Download Vicmap Property polygons (needs owner approval).")
    ap.add_argument("--merge", action="store_true", help="only merge pages already saved")
    ap.add_argument("--limit", type=int, help="only the first N properties (test run)")
    ap.add_argument("--out", default=str(DEFAULT_OUT), help=f"folder to write to (default {DEFAULT_OUT})")
    ap.add_argument("--min-free-gb", type=float, default=25)
    a = ap.parse_args()
    out = Path(a.out)
    n = None if a.merge else download(out, a.min_free_gb, a.limit)
    merge(out, n)
