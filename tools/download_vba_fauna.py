"""Download the Victorian Biodiversity Atlas fauna records of the bird and bat species of concern (Fauna 25 and
Fauna 100) for all of Victoria, for the Birds & bats section (then run tools/build_fauna.py).

Approved by the owner on 21 Nov 2026 (docs/decisions.md, "Outside services approved by the owner"): only
opendata.maps.vic.gov.au; only layer names, paging, the species filter below and a generic client name are sent.
If the service refuses automated access (403, CAPTCHA, terms page) the script stops; do not work around it.

By default restricted to what the section shows (use --no-filter to send only layer names and paging): the request filters on the 57 concern species' scientific names
(tools/fauna_concern.py; Brolga left out), so the download is small (the old app's samples: about 1.3% of all
records). Fields that name people or hold free text (collector, notes, location descriptions, survey ids) are
dropped before a page is written; the point geometry is kept as the service gives it (EPSG:4326).

    # small test: the first 500 records of each layer into a separate folder
    python tools/download_vba_fauna.py --limit 500 --out C:/Users/ari.dettmann_bec/code/web-gis-data/downloads/vba-fauna-test

    # full run (resumes if interrupted: just run it again)
    python tools/download_vba_fauna.py > C:/Users/ari.dettmann_bec/code/web-gis-data/downloads/vba-fauna.log 2>&1

Writes pages/fauna25-NNNNN.json.gz, pages/fauna100-NNNNN.json.gz and download.json (URL, type names, date, counts,
bytes, licence, complete). Then: python tools/build_fauna.py --force

Licence: Victorian Biodiversity Atlas © State of Victoria (DEECA), CC BY 4.0.
"""
import argparse
import datetime as dt
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fauna_concern import request_names  # noqa: E402
from wfs_pages import URL, Refused, check_space, download_pages, hits  # noqa: E402

LAYERS = {"fauna25": "open-data-platform:vba_fauna25", "fauna100": "open-data-platform:vba_fauna100"}
DEFAULT_OUT = Path(r"C:\Users\ari.dettmann_bec\code\web-gis-data\downloads\vba-fauna")
PAGE = 2000
LICENCE = "Victorian Biodiversity Atlas © State of Victoria (Department of Energy, Environment and Climate Action), CC BY 4.0"
KEEP = {"record_id", "taxon_id", "sci_name", "comm_name", "recordtype", "reliability", "totalcount", "startdate", "start_year",
        "max_acc_km", "ffg", "ffg_desc", "epbc", "epbc_desc", "taxon_type", "vers_date"}


def species_filter():
    names = request_names()
    for n in names:
        if "'" in n:
            raise ValueError(n)
    return "sci_name IN (" + ",".join(f"'{n}'" for n in names) + ")"


def main(argv=None):
    ap = argparse.ArgumentParser(description="Download VBA Fauna 25/100 records of the concern species (owner-approved outside service).")
    ap.add_argument("--limit", type=int, help="only the first N records of each layer (test run)")
    ap.add_argument("--out", default=str(DEFAULT_OUT))
    ap.add_argument("--min-free-gb", type=float, default=10)
    ap.add_argument("--no-filter", action="store_true",
                    help="send no species filter (only layer names and paging): every record of both layers, millions, several GB")
    a = ap.parse_args(argv)
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    check_space(out, 15 if a.no_filter else 1, a.min_free_gb)
    cql = None if a.no_filter else species_filter()
    record = {"url": URL, "typenames": list(LAYERS.values()), "filter": None if a.no_filter else "the 57 concern species by scientific name (tools/fauna_concern.py)",
              "fields_kept": sorted(KEEP), "downloaded": dt.date.today().isoformat(), "licence": LICENCE, "layers": {}}
    complete = True
    try:
        for name, typename in LAYERS.items():
            total = hits(typename, cql)
            n = min(total, a.limit) if a.limit else total
            print(f"{typename}: {total:,} concern records on the service; fetching {n:,}", flush=True)
            got, new_pages, received = download_pages(out / "pages", name, typename, "record_id", n, PAGE, "EPSG:4326", cql=cql, numeric_key=True, keep=KEEP)
            record["layers"][name] = {"typename": typename, "service_total": total, "expected": n, "fetched": got, "new_pages": new_pages, "bytes_this_run": received}
            complete = complete and got == n and not a.limit
    except Refused as e:
        sys.exit(f"STOPPED: {e}. Nothing was worked around; tell the owner.")
    record["complete"] = complete
    (out / "download.json").write_text(json.dumps(record, indent=1), encoding="utf-8")
    print(json.dumps(record, indent=1))


if __name__ == "__main__":
    main()
