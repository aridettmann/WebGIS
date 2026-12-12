"""Undersea telecommunication cables landing in Australia (12 Dec 2026).

Source: "Australia's Submarine Telecommunication Cable Locations 2021", compiled by Geoscience Australia from ACMA
spreadsheets, served by CSIRO's GeoServer (layer becrc:becrc_wp2_acma_submarine_cable_locations_2021), CC BY 4.0.
16 international cable systems landing at Sydney and Perth. It is not every cable: Bass Strait, Darwin and other
domestic cables are not in it.

    <web-gis-data>/.venv/Scripts/python.exe tools/cables/build_submarine_cables.py prepare    # clean copy into derived
    ... build_submarine_cables.py tiles        # one tile file per map
    ... build_submarine_cables.py catalogue    # add or replace only this entry in each catalogue and glossary
    ... build_submarine_cables.py remove       # take the entries out again
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "windfarms"))
import build_wind_layouts as wl  # noqa: E402  (same per-map settings and careful catalogue saving)

bt = wl.bt
ID = "submarine-cables"
RAW = "aus/submarine-cables-acma-2021-2026-12-12/acma-submarine-cable-locations-2021.geojson"
RAW_SHA256 = "e3f217b90545f86bd4f92a058a70e27826e912673733229dc17498c149f9af72"
DATA = "submarine-cables/submarine-cables-acma-2021.gpkg"
WFS = "https://www.cmar.csiro.au/geoserver/becrc/wfs"
URL = (WFS + "?service=WFS&version=1.1.0&request=GetFeature&typeName=becrc:becrc_wp2_acma_submarine_cable_locations_2021"
       "&outputFormat=application/json&srsName=EPSG:4326")
CREDIT = ("Commonwealth of Australia (Australian Communications and Media Authority) 2021, compiled by Geoscience Australia, "
          "CC BY 4.0")
NOTE = ("Cable routes as published in 2021, not survey grade, and only the 16 international cables landing at Sydney and "
        "Perth. Check with the cable owner and ACMA before any work at sea; ACMA protection zones off Sydney and Perth "
        "restrict activity near these cables.")
GROUP = "constraints-telecommunications"


def prepare():
    import pyogrio
    roots = wl.CFG["settings"]["roots"]
    df = pyogrio.read_dataframe(Path(roots["downloads"]) / RAW)
    df["cable"] = df["cable"].str.split().str.join(" ")
    df["abbrev"] = df["abbrev"].fillna("").str.strip().replace("", None)
    df["source"] = "ACMA submarine cable locations 2021 (Geoscience Australia)"
    df["data_date"] = "2021"
    out = Path(roots["derived"]) / DATA
    out.parent.mkdir(parents=True, exist_ok=True)
    if out.exists():
        out.unlink()
    pyogrio.write_dataframe(df[["cable", "abbrev", "source", "data_date", "geometry"]], out, layer="cables", driver="GPKG")
    print(out, len(df), "cables")


def layers_for(state, present):
    return [{
        "id": ID, "source": {"root": "derived", "path": DATA, "layer": "cables"}, "minzoom": 2, "maxzoom": 12,
        "sql": "SELECT cable, abbrev, source, data_date, geom FROM {table}",
        "catalog": {"name": "Undersea telecommunication cables", "group": GROUP, "order": 3, "kind": "line",
                    "defaultVisible": False, "defaultOpacity": 1.0,
                    "style": {"color": "#e879f9", "width": 2, "halo": "#3b0764", "haloWidth": 1},
                    "popupTitle": "cable", "popup": [{"field": "abbrev", "label": "Short name"}],
                    "identify": [{"field": f, "label": l} for f, l in [("cable", "Cable"), ("abbrev", "Short name"),
                                                                     ("data_date", "Route as of"), ("source", "Source")]],
                    "attribution": CREDIT, "notes": NOTE}}]


def present_in(state):
    import pyogrio
    n = len(pyogrio.read_dataframe(Path(wl.CFG["settings"]["roots"]["derived"]) / DATA, layer="cables", read_geometry=False))
    return {"counts": {ID: n}}


def main():
    what = sys.argv[1] if len(sys.argv) > 1 else ""
    if what == "prepare":
        return prepare()
    if what not in ("tiles", "catalogue", "remove"):
        sys.exit(__doc__)
    spec = {"present_in": present_in, "layers_for": layers_for}
    for state in wl.STATES:
        cfg, p = wl.state_cfg(state, spec)
        if what == "tiles":
            for layer in cfg["layers"]:
                r = bt.build_layer(cfg, layer, force=True)
                if r and r["status"] != "ok":
                    sys.exit(f"{state} {layer['id']} failed: {r}")
            continue
        folder = wl.REPO / "catalog" / ("" if state == "vic" else state)
        tmp = Path(wl.CFG["settings"]["work_dir"]) / f"cables-{state}.json"
        bt.write_catalog(cfg, tmp)
        new = json.loads(tmp.read_text(encoding="utf-8"))["layers"] if what == "catalogue" else []
        f = folder / "layers.json"
        old = f.read_bytes()
        c = json.loads(old)
        c["layers"] = sorted([l for l in c["layers"] if l["id"] != ID] + new, key=lambda l: (str(l.get("group")), l.get("order") or 0))
        wl.save(f, c, old)
        g = folder / "glossary.json"
        old = g.read_bytes()
        c = json.loads(old)
        rec = [{"id": l["id"], "name": l["name"], "group": "Constraints / Telecommunications",
                "what": "Routes of the 16 international undersea telecommunication cables that land at Sydney and Perth, "
                        "as published by ACMA in 2021.",
                "kind": "Line", "coverage": "Australia (cables landing at Sydney and Perth)",
                "count": p["counts"][ID], "cells": None, "bytes": l.get("fileBytes"), "crs": "EPSG:4326",
                "publisher": "Geoscience Australia, from Australian Communications and Media Authority (ACMA) data; served by CSIRO",
                "dataset": "Australia's Submarine Telecommunication Cable Locations 2021",
                "obtained": "downloaded from " + WFS + " (WFS GetFeature, GeoJSON)", "obtainedDate": "2026-12-12",
                "sourceFile": "E:\\WebGIS-data\\downloads\\" + RAW.replace("/", "\\"), "sourceFileDate": "2026-12-12",
                "dataDate": "2021", "dataDateFrom": "the dataset says current as of 2021", "newestInData": None,
                "builtDate": "2026-12-12", "nature": "official",
                "rely": NOTE + " Preliminary prospecting information only.",
                "landRules": [], "sections": [], "display": "built", "updates": "No",
                "refresh": "Download it again from " + URL + " (a download needs the owner's approval), then run "
                           "tools/cables/build_submarine_cables.py prepare, tiles and catalogue.",
                "licence": "Creative Commons Attribution 4.0 International (CC BY 4.0)", "credit": CREDIT,
                "sourceUrls": [URL], "sha256": [RAW_SHA256], "rating": "Old",
                "ratingReason": "routes current as of 2021; newer cables are missing", "notRecorded": []} for l in new]
        c["layers"] = [l for l in c["layers"] if l["id"] != ID] + rec
        wl.save(g, c, old)
        print(state, "entries:", len(new))


if __name__ == "__main__":
    main()
