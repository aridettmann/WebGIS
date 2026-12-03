"""Resumable, paged downloads from the Victorian Government open-data WFS (opendata.maps.vic.gov.au), shared by
download_vicmap_address.py and download_vba_fauna.py (download_vicmap_property.py keeps its own copy).

What is sent: the layer name, paging (count, a sort field and "after this key"), an optional attribute filter written
in the script (never user data) and a generic client name. Nothing about the owner, the company, AOIs or files.

Pages are saved as `pages/<name>-NNNNN.json.gz`; re-running skips pages already saved, so an interrupted download
resumes. A page is kept only when it is complete JSON with the expected number of features. If the service refuses
automated access (HTTP 403, a CAPTCHA or an HTML terms page) the script STOPS and says so; it never works around it.
Downloaded data is treated as untrusted: it is parsed as JSON / read by GDAL, never executed or imported.
"""
import gzip
import json
import re
import shutil
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

URL = "https://opendata.maps.vic.gov.au/geoserver/wfs"
USER_AGENT = "web-gis-prospecting/1.0"


class Refused(RuntimeError):
    """The service refused automated access: stop, do not retry or work around it."""


def get(params, tries=8, timeout=180):
    """One GET with exponential back-off (5 s doubling to 5 min). 403 / CAPTCHA / HTML -> Refused (no retry)."""
    url = URL + "?" + urllib.parse.urlencode(params)
    wait = 5
    for _ in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept-Encoding": "gzip"})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                data = r.read()
                if r.headers.get("Content-Encoding") == "gzip":
                    data = gzip.decompress(data)
                head = data[:2000].lower()
                if b"captcha" in head or head.lstrip().startswith((b"<!doctype html", b"<html")):
                    raise Refused(f"the service answered with a web page (CAPTCHA or terms), not data: {url}")
                return data
        except urllib.error.HTTPError as e:
            if e.code in (401, 403, 451):
                raise Refused(f"the service refused automated access (HTTP {e.code}): {url}") from e
            print(f"  request failed (HTTP {e.code}); retry in {wait}s", flush=True)
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            print(f"  request failed ({e}); retry in {wait}s", flush=True)
        time.sleep(wait)
        wait = min(wait * 2, 300)
    raise RuntimeError("giving up after repeated errors: " + url)


def hits(typename, cql=None):
    params = {"service": "WFS", "version": "2.0.0", "request": "GetFeature", "typeNames": typename, "resultType": "hits"}
    if cql:
        params["cql_filter"] = cql
    xml = get(params).decode("utf-8", "replace")
    m = re.search(r'numberMatched="(\d+)"', xml)
    if not m:
        raise RuntimeError("could not read numberMatched: " + xml[:300])
    return int(m.group(1))


def check_space(out, need_gb, min_free_gb):
    free = shutil.disk_usage(out).free / 1e9
    if free - need_gb < min_free_gb:
        sys.exit(f"Only {free:.0f} GB free; the download + work files (~{need_gb} GB) would leave less than {min_free_gb} GB.")


def _last_key(page_file, key):
    features = json.loads(gzip.decompress(page_file.read_bytes()))["features"]
    value = str(features[-1]["properties"][key])
    if not re.fullmatch(r"[0-9A-Za-z_.-]+", value):
        raise RuntimeError(f"unexpected {key} in {page_file.name}: {value!r}")
    return value


def download_pages(pages, name, typename, key, n, page_size, srs, cql=None, numeric_key=False, pause=1.0, keep=None):
    """Fetches n features of `typename` sorted by `key` into pages/<name>-NNNNN.json.gz (resumes). `keep`: if given,
    only these properties are saved (the rest are dropped before anything is written). Returns
    (features fetched, new pages, bytes received)."""
    pages.mkdir(parents=True, exist_ok=True)
    page = max(1, min(page_size, n))
    npages = (n + page - 1) // page
    started, fetched, new_pages, received = time.time(), 0, 0, 0
    for i in range(npages):
        f = pages / f"{name}-{i:05d}.json.gz"
        want = min(page, n - i * page)
        if f.exists():
            fetched += want
            continue
        params = {"service": "WFS", "version": "2.0.0", "request": "GetFeature", "typeNames": typename,
                  "outputFormat": "application/json", "srsName": srs, "sortBy": key, "count": want}
        filters = [cql] if cql else []
        if i:
            # Continue after the last feature of the previous page (asking by position times out deep in big layers).
            last = _last_key(pages / f"{name}-{i - 1:05d}.json.gz", key)
            filters.append(f"{key}>{last}" if numeric_key else f"{key}>'{last}'")
        if filters:
            params["cql_filter"] = " AND ".join(f"({x})" for x in filters)
        for _attempt in range(6):
            data = get(params)
            received += len(data)
            if not data.lstrip().startswith(b"{"):
                raise RuntimeError(f"{name} page {i}: unexpected response: {data[:200]!r}")
            try:
                got = len(json.loads(data)["features"])
            except ValueError:
                got = -1
            if got == want:
                break
            print(f"  {name} page {i + 1}: incomplete response ({got} of {want}); asking again", flush=True)
            time.sleep(10)
        else:
            raise RuntimeError(f"{name} page {i}: still incomplete after repeated tries")
        if keep:
            doc = json.loads(data)
            for feat in doc["features"]:
                feat["properties"] = {k: v for k, v in (feat.get("properties") or {}).items() if k in keep}
            data = json.dumps(doc, ensure_ascii=False).encode("utf-8")
        tmp = f.with_suffix(".tmp")
        tmp.write_bytes(gzip.compress(data, 6))
        tmp.replace(f)
        fetched += got
        new_pages += 1
        left = (time.time() - started) / new_pages * (npages - i - 1)
        print(f"  {name} page {i + 1}/{npages}: {fetched:,} features, ~{left / 60:.0f} min left", flush=True)
        time.sleep(pause)  # be polite to the service
    return fetched, new_pages, received


def page_files(pages, name):
    return sorted(Path(pages).glob(f"{name}-*.json.gz"))
