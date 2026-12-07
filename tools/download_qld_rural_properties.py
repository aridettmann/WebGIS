"""Download the Queensland Government's "Rural properties - Queensland" layer (named farms and stations).

    python tools/download_qld_rural_properties.py            # -> <data>/downloads/qld/rural-properties-<date>/

Source: the REST service listed on data.qld.gov.au ("rural-properties-queensland", CC BY 4.0):
https://spatial-gis.information.qld.gov.au/arcgis/rest/services/PlanningCadastre/LandParcelPropertyFramework/MapServer/50
(QSpatial's bulk files are only sent through its e-mail order form, so the public query endpoint is used instead.)

Paging is by object id (where objectid > last, ordered by objectid), one request at a time with a short pause, as
the Queensland cadastre download. Pages are kept gzipped in raw/ with a pages.jsonl log (url, count, sha256); an
existing folder is never overwritten. TLS is always verified; the only host contacted is spatial-gis.information.qld.gov.au.
Display only: the layer is not used in AOI rules. Preliminary prospecting information only.
"""
import argparse
import datetime as dt
import gzip
import hashlib
import json
import time
import urllib.parse
import urllib.request
from pathlib import Path

DATA = Path(r"C:\Users\ari.dettmann_bec\code\web-gis-data")
URL = ("https://spatial-gis.information.qld.gov.au/arcgis/rest/services/PlanningCadastre/"
       "LandParcelPropertyFramework/MapServer/50")
UA = "web-gis-prospecting/1.0"
PAGE = 2000


def get(url, tries=4):
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=180) as r:
                return r.read()
        except Exception as e:  # noqa: BLE001 - retried, then raised
            if i == tries - 1:
                raise
            print(f"  retry {i + 1} after {e}", flush=True)
            time.sleep(10 * (i + 1))


def page_url(last, count=PAGE):
    q = {"where": f"objectid > {last}", "outFields": "*", "orderByFields": "objectid",
         "resultRecordCount": count, "outSR": "7844", "geometryPrecision": "7", "returnGeometry": "true",
         "f": "geojson"}
    return URL + "/query?" + urllib.parse.urlencode(q)


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--date", default=dt.date.today().isoformat())
    p.add_argument("--pause", type=float, default=1.0, help="seconds between requests")
    a = p.parse_args(argv)
    out = DATA / "downloads" / "qld" / f"rural-properties-{a.date}"
    if out.exists():
        raise SystemExit(f"{out} exists; not overwritten")
    raw = out / "raw"
    raw.mkdir(parents=True)
    meta = json.loads(get(URL + "?f=json"))
    (raw / "layer.json").write_bytes(json.dumps(meta, indent=1).encode("utf-8"))
    expected = json.loads(get(URL + "/query?where=1%3D1&returnCountOnly=true&f=json"))["count"]
    started = dt.datetime.now().isoformat(timespec="seconds")
    last, n, files, total_gz, log = -1, 0, 0, 0, []
    while True:
        url = page_url(last)
        body = get(url)
        fc = json.loads(body)
        feats = fc.get("features") or []
        if "error" in fc:
            raise SystemExit(f"service error: {fc['error']}")
        if not feats:
            break
        name = f"page-{files:04d}.geojson.gz"
        gz = gzip.compress(body)
        (raw / name).write_bytes(gz)
        ids = [f["properties"]["objectid"] for f in feats]
        last = max(ids)
        n += len(feats)
        files += 1
        total_gz += len(gz)
        log.append({"url": url, "count": len(feats), "file": name, "bytes": len(body),
                    "sha256": hashlib.sha256(body).hexdigest()})
        print(f"  page {files}: {len(feats)} features (total {n:,} of {expected:,}), last objectid {last}", flush=True)
        time.sleep(a.pause)
    (raw / "pages.jsonl").write_text("".join(json.dumps(r) + "\n" for r in log), encoding="utf-8")
    record = {
        "dataset": "rural-properties",
        "title": "Rural properties - Queensland",
        "source_url": URL,
        "catalogue_page": "https://www.data.qld.gov.au/dataset/rural-properties-queensland",
        "publisher": "State of Queensland (Department of Natural Resources and Mines, Manufacturing and Regional and Rural Development)",
        "licence": "Creative Commons Attribution 4.0 (data.qld.gov.au: rural-properties-queensland)",
        "copyright_text": meta.get("copyrightText"),
        "downloaded": a.date,
        "run_started": started,
        "run_finished": dt.datetime.now().isoformat(timespec="seconds"),
        "client": UA,
        "method": "ArcGIS REST query, keyset paging by object id, f=geojson, one request at a time",
        "request_template": {"where": "objectid > <last>", "outFields": "*", "orderByFields": "objectid",
                             "resultRecordCount": PAGE, "outSR": "7844", "geometryPrecision": "7"},
        "expected_count": expected,
        "feature_count": n,
        "complete": n == expected,
        "requests": files + 3,
        "files": files,
        "bytes_gz": total_gz,
        "fields": [f["name"] for f in meta.get("fields", [])],
    }
    (out / "download.json").write_text(json.dumps(record, indent=1), encoding="utf-8")
    print(json.dumps({k: record[k] for k in ("expected_count", "feature_count", "complete", "files")}), flush=True)


if __name__ == "__main__":
    main()
