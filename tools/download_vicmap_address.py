"""Download the statewide Vicmap Address points from the Victorian Government's open-data WFS, for the address
index (tools/build_address_index.py: address search and the addresses at a property).

Approved by the owner on 21 Nov 2026 (docs/decisions.md, "Outside services approved by the owner"): only
opendata.maps.vic.gov.au; only layer names, paging and a generic client name are sent. If the service refuses
automated access (403, CAPTCHA, terms page) the script stops; do not work around it.

The laptop already holds a copy (the old app's layer-0110.gpkg, 21 Oct 2026, 4,230,488 points) and
build_address_index.py uses it until this download is complete, so this script is only needed to refresh it.

    # small test: the first 2,000 points into a separate folder
    python tools/download_vicmap_address.py --limit 2000 --out C:/Users/ari.dettmann_bec/code/web-gis-data/downloads/vicmap-address-test

    # full run in the background (about 850 pages; resumes if interrupted: just run it again)
    python tools/download_vicmap_address.py > C:/Users/ari.dettmann_bec/code/web-gis-data/downloads/vicmap-address.log 2>&1

    # only rebuild the GeoPackage from pages already saved
    python tools/download_vicmap_address.py --merge

Then: python tools/build_address_index.py --force   (rebuilds the index from the new download)

Writes pages/address-NNNNN.json.gz, vicmap-address.gpkg (layer `features`, EPSG:7855) and download.json
(URL, type name, date, counts, bytes, licence, complete). Standard library + the QGIS GDAL tools only.

Licence: Vicmap Address © State of Victoria (Department of Transport and Planning), CC BY 4.0.
"""
import argparse
import datetime as dt
import json
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_tiles import DEFAULT_CONFIG, gdal_env, load_config, tool  # noqa: E402
from wfs_pages import URL, Refused, check_space, download_pages, hits, page_files  # noqa: E402

TYPENAME = "open-data-platform:address_main"  # the old app's layer 110 (same type name)
DEFAULT_OUT = Path(r"C:\Users\ari.dettmann_bec\code\web-gis-data\downloads\vicmap-address")
PAGE = 5000
LICENCE = "Vicmap Address © State of Victoria (Department of Transport and Planning), CC BY 4.0"


def merge(out, record):
    cfg = load_config(DEFAULT_CONFIG)
    env = gdal_env(cfg)
    gpkg = out / "vicmap-address.gpkg"
    tmp = out / "vicmap-address.building.gpkg"
    if tmp.exists():
        tmp.unlink()
    files = page_files(out / "pages", "address")
    if not files:
        sys.exit("no pages to merge")
    for k, f in enumerate(files):
        cmd = [tool(cfg, "ogr2ogr"), "-f", "GPKG", str(tmp), "/vsigzip/" + str(f), "-nln", "features", "-a_srs", "EPSG:7855", "-gt", "65536"]
        if k:
            cmd.append("-append")
        p = subprocess.run(cmd, env=env, capture_output=True, text=True)
        if p.returncode:
            sys.exit(f"ogr2ogr failed on {f.name}: {p.stderr[-400:]}")
        if k % 50 == 0:
            print(f"  merged {k + 1}/{len(files)} pages", flush=True)
    info = json.loads(subprocess.run([tool(cfg, "ogrinfo"), "-ro", "-so", "-json", str(tmp), "features"], env=env, capture_output=True, text=True).stdout)
    count = info["layers"][0]["featureCount"]
    if gpkg.exists():
        gpkg.replace(out / f"vicmap-address.previous-{dt.datetime.now():%Y%m%d-%H%M%S}.gpkg")
    tmp.replace(gpkg)
    record.update(features=count, file=str(gpkg), complete=bool(record.get("expected")) and count == record["expected"])
    (out / "download.json").write_text(json.dumps(record, indent=1), encoding="utf-8")
    print(json.dumps(record, indent=1))
    print(f"FINAL COUNT: {count:,} address points in {gpkg}")


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description="Download Vicmap Address points (owner-approved outside service).")
    ap.add_argument("--merge", action="store_true", help="only merge pages already saved")
    ap.add_argument("--limit", type=int, help="only the first N points (test run)")
    ap.add_argument("--out", default=str(DEFAULT_OUT))
    ap.add_argument("--min-free-gb", type=float, default=25)
    a = ap.parse_args()
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    record = {"url": URL, "typename": TYPENAME, "downloaded": dt.date.today().isoformat(), "licence": LICENCE}
    try:
        if not a.merge:
            check_space(out, 6 if not a.limit else 0.1, a.min_free_gb)
            total = hits(TYPENAME)
            n = min(total, a.limit) if a.limit else total
            print(f"{total:,} address points on the service; fetching {n:,}", flush=True)
            fetched, new_pages, received = download_pages(out / "pages", "address", TYPENAME, "pfi", n, PAGE, "EPSG:7855")
            record.update(expected=n, service_total=total, bytes_this_run=received, new_pages=new_pages)
        else:
            prev = json.loads((out / "download.json").read_text(encoding="utf-8")) if (out / "download.json").exists() else {}
            record["expected"] = prev.get("expected")
    except Refused as e:
        sys.exit(f"STOPPED: {e}. Nothing was worked around; tell the owner.")
    merge(out, record)
