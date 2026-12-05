"""NSW: glossary records for the NSW layers (tools/nsw/glossary_records.json), read by build_glossary.py --state nsw.

Each record says what the layer shows and where our copy came from: publisher, service URL, licence and the date of
the download from the dataset's source.json (E:/WebGIS-data/downloads/<state>/<dataset>-<date>/source.json on the home
PC), the size and count of the built tiles, and the hand-written sentences below. A Victorian layer reused for NSW
("from" in tools/tiles.config.json) gets its own NSW record here, so the Victorian record (a Victorian source) is not
copied. Reads only; no network. Rerun after rebuilding tiles:

    python tools/nsw/make_glossary_records.py
    python tools/build_glossary.py --state nsw
"""
import datetime as dt
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
sys.path.insert(0, str(HERE.parent))

import build_tiles as bt  # noqa: E402

OUT = HERE / "glossary_records.json"

# id -> (dataset folder under downloads, what it shows, how far to rely on it, kind of data)
TEXT = {
    "state-border": ("national/abs-state-boundaries-2021", "New South Wales's own outline: the coast and the land borders with Queensland, South Australia, Victoria, the ACT and "
                     "Jervis Bay Territory (islands under 1 km2 left out), drawn on top of every layer in the same style as Victoria's and "
                     "Queensland's. Every NSW layer is cut at its land border.",
                     "Statistical boundaries (ABS ASGS 2021), close to the legal border; along the Murray the line follows the river's south bank. Not a survey.", "official"),
    "transmission-lines": ("national/ga-electricity-infrastructure", "High-voltage electricity transmission lines, coloured by voltage.",
                           "Good for where the main lines run; check the network operator (Transgrid, Essential Energy, Ausgrid, Endeavour) for current lines, easements and capacity.", "official"),
    "terminal-stations": ("national/ga-electricity-infrastructure", "Electricity substations and switchyards.",
                          "Good for locating existing substations; connection capacity is not shown. Check with the network operator.", "official"),
    "power-stations": ("national/ga-electricity-infrastructure", "Major power stations by fuel (wind, solar, hydro, fossil, biomass).",
                       "Major stations only; smaller generators may be missing.", "official"),
    "rez-2024-isp": ("national/aemo-rez-2024-isp", "AEMO's indicative Renewable Energy Zones from the 2024 Integrated System Plan.",
                     "Indicative boundaries only. The NSW declared REZs (EnergyCo) and the 2026 ISP boundaries are not in this copy.", "official"),
    "wetlands-international": ("national/ramsar-wetlands", "Wetlands of international importance listed under the Ramsar Convention.",
                               "Official boundaries; any nearby development may need EPBC referral.", "official"),
    "nsw-wetlands": ("nsw/nsw-wetlands", "The NSW wetlands inventory: floodplain, lake, estuarine, coastal and saline wetlands.",
                     "A broad state-wide inventory of mixed age and scale; check on the ground and with recent imagery.", "official"),
    "wsp-prescribed-wetlands": ("nsw/water-sharing-plan-wetlands", "Wetlands named in inland unregulated-river water sharing plans.",
                                "Statutory for water sharing; useful as a wetland constraint flag.", "official"),
    "key-fish-habitat": ("nsw/key-fish-habitat", "Waterways mapped as key fish habitat under the Fisheries Management Act.",
                         "Works on or across these waterways (crossings, cable trenches) may need a Fisheries permit or consultation.", "official"),
    "key-fish-habitat-areas": ("nsw/key-fish-habitat", "Water bodies mapped as key fish habitat.",
                               "As for the waterways layer.", "official"),
    "hevae-instream": ("nsw/hevae-instream-value", "High ecological value aquatic ecosystems: instream value of freshwater rivers, from very low to very high.",
                       "A state-wide model of river value; a screening input, not a site assessment.", "model"),
    "threatened-fish": ("nsw/threatened-freshwater-fish", "Indicative ranges of threatened freshwater fish, crayfish and other aquatic species.",
                        "Indicative only: shows where a species may occur, not survey records.", "model"),
    "gde-high": ("nsw/gde-probable-vegetation-central-west", "Vegetation that is likely (high probability) to depend on groundwater, from the 15 regional packs.",
                 "A probability model; only the high class is shown. Check the GDE Atlas and the water sharing plan for the site.", "model"),
    "ibra-subregions": ("nsw/ibra-subregions", "IBRA7 bioregions and subregions (the units of the NSW Biodiversity Assessment Method).",
                        "Stable national framework; used to pick BAM species and vegetation lists.", "official"),
    "lalc-boundaries": ("nsw/local-aboriginal-land-councils", "Local Aboriginal Land Council areas.",
                        "Shows which Land Council to contact early; it does not show Aboriginal sites (AHIMS is restricted).", "official"),
    "native-title-determinations": ("nsw/native-title", "Native title determinations and whether native title was found to exist.",
                                    "Public NNTT register data; check the Tribunal's register for the current position.", "official"),
    "native-title-claims": ("nsw/native-title", "Registered native title claims and other scheduled applications.",
                            "Claims change; check the Tribunal's register before relying on it.", "official"),
    "native-title-iluas": ("nsw/native-title", "Indigenous Land Use Agreements.",
                           "Public NNTT register data; the agreements' terms are not shown.", "official"),
    "sepp-zoning": ("nsw/sepp-zoning", "Land zoning set by State Environmental Planning Policies (growth areas and precincts).",
                    "Only SEPP zoning; most rural land is zoned by the council's LEP, which is not in this copy. Check the NSW Planning Portal.", "official"),
    "transport-corridors": ("nsw/transport-infrastructure-corridors", "Future transport and infrastructure corridors and rail protection zones (SEPP Transport and Infrastructure 2021).",
                            "Statutory corridors; check the Planning Portal for the current maps.", "official"),
    "strategic-ag-land": ("nsw/agricultural-clusters", "Biophysical Strategic Agricultural Land and the equine and viticulture critical industry clusters (SRLUP), with two SEPP overlays.",
                          "Statutory mapping; BSAL is a gateway issue for mining and gas, a consideration for other development.", "official"),
    "land-soil-capability": ("nsw/land-soil-capability", "Land and soil capability classes 1 (best) to 8 (worst), by the most limiting hazard.",
                             "Mapped at regional scale; field checks decide the class of a paddock.", "official"),
    "easements": ("nsw/easements", "Easements recorded in the NSW cadastre (polygons).",
                  "Shows where easements are, not who holds them or what they allow; a title search gives the terms.", "official"),
    "road-corridors": ("nsw/road-corridors-road-parcels", "Road corridors from the NSW cadastre.",
                       "Cadastral road reserves, including unformed (paper) roads.", "official"),
    "building-cluster-centres": ("buildings/ms-global-ml-building-footprints-au-east",
                                 "Dwelling candidates: groups of Microsoft building footprints (>= 50 m2, within 150 m of each other), plus G-NAF address places with no footprint within 250 m.",
                                 "Candidates, not checked dwellings: footprints include sheds and some are trees or dams; address-only points are often empty lots. Check each on imagery.", "derived"),
    "building-buffers-1km": ("buildings/ms-global-ml-building-footprints-au-east", "1 km circles around every dwelling candidate.",
                             "As the candidates: a screening aid, not a setback assessment.", "derived"),
}

# Planned rows (not built): a record of their own so Victoria's record of the same id is not shown for NSW.
PLANNED_NOTE = "Not built for New South Wales: "


def source_record(downloads, prefix):
    """The dataset's source.json (newest date folder)."""
    base = downloads / Path(prefix).parent
    name = Path(prefix).name
    folders = sorted(base.glob(f"{name}-20*"))
    if not folders:
        return None, None
    f = folders[-1] / "source.json"
    return (json.loads(f.read_text(encoding="utf-8")) if f.exists() else None), folders[-1]


def records(catalog, downloads, tiles_dir):
    out = []
    for layer in catalog["layers"]:
        if layer["id"] not in TEXT:
            if not layer.get("built") and layer.get("notes"):
                out.append({"id": layer["id"], "name": layer["name"], "group": None, "what": PLANNED_NOTE + layer["notes"],
                            "kind": layer.get("kind"), "coverage": "New South Wales", "publisher": "not recorded",
                            "dataset": None, "obtained": "not on this computer" , "obtainedDate": None,
                            "sourceFile": "not built", "rating": "Unknown", "ratingReason": "not built",
                            "nature": None, "rely": None, "landRules": [], "sections": [], "display": "not built",
                            "updates": "No", "refresh": None, "licence": None, "credit": None,
                            "notRecorded": ["publisher", "licence", "source file"]})
            continue
        prefix, what, rely, nature = TEXT[layer["id"]]
        src, folder = source_record(downloads, prefix)
        if prefix.startswith("buildings/"):
            src = dict(src or {}, dataset="Microsoft Global ML Building Footprints + G-NAF (tools/nsw/build_nsw_dwellings.py)",
                       publisher="Microsoft (footprints), Geoscape Australia (G-NAF); grouping by this project",
                       licence="ODbL 1.0 (footprints and the derived candidates) + CC BY 4.0 / Open G-NAF EULA (G-NAF)")
        if layer["id"] == "gde-high":
            src = dict(src or {}, dataset="Probable Vegetation Groundwater Dependent Ecosystems (15 regional packs)")
        urls = (src or {}).get("url") or []
        date = (src or {}).get("date")
        stamp = tiles_dir / (Path(layer["source"]["file"]).stem + ".build.json")
        built = json.loads(stamp.read_text(encoding="utf-8")).get("built", "")[:10] if stamp.exists() else None
        rec = {
            "id": layer["id"], "name": layer["name"], "group": None, "what": what,
            "kind": {"fill": "Fill", "line": "Line", "circle": "Point", "raster": "Raster"}.get(layer["kind"], layer["kind"]),
            "coverage": "New South Wales (clipped)" if prefix.startswith(("nsw/", "buildings/")) else "Australia (clipped to New South Wales and nearby)",
            "count": None, "cells": None, "bytes": layer.get("fileBytes"), "crs": "EPSG:4326 (download); tiles EPSG:3857",
            "publisher": (src or {}).get("publisher") or "not recorded",
            "dataset": (src or {}).get("dataset") or Path(prefix).name,
            "obtained": ("downloaded from " + ", ".join(urls[:2]) + (f" and {len(urls) - 2} more" if len(urls) > 2 else "") + f" on {date}") if urls else "not recorded",
            "obtainedDate": date,
            "sourceFile": str(folder) if folder else "not recorded",
            "sourceFileDate": date,
            "dataDate": date, "dataDateFrom": "the day our copy was taken (copy of the publisher's service or file)",
            "newestInData": None, "builtDate": built,
            "rating": "Current" if date else "Unknown",
            "ratingReason": f"copy taken on {date}" if date else "no date stated",
            "nature": nature, "rely": rely, "landRules": [], "sections": [],
            "display": "built" if layer.get("built") else "not built",
            "updates": "No",
            "refresh": "Download the dataset again (owner's approval first; E:/WebGIS-data/scripts/dl.py on the home PC), then "
                       "python tools/nsw/prepare_nsw_sources.py --replace (if it is one of its outputs), "
                       "python tools/build_tiles.py --state nsw --force <layer> and python tools/build_glossary.py --state nsw.",
            "licence": (src or {}).get("licence") or "not recorded",
            "credit": layer.get("attribution"),
            "notRecorded": [k for k, v in (("publisher", src), ("licence", src)) if not v],
        }
        out.append(rec)
    return out


def main():
    cfg = bt.load_config(bt.DEFAULT_CONFIG)
    downloads = Path(cfg["settings"]["roots"]["downloads"])
    catalog = json.loads((REPO / "catalog" / "nsw" / "layers.json").read_text(encoding="utf-8"))
    tiles_dir = Path(catalog.get("tilesDir", ""))
    recs = records(catalog, downloads, tiles_dir)
    OUT.write_text(json.dumps({"version": 1, "state": "nsw", "generated": dt.datetime.now().isoformat(timespec="seconds"),
                               "note": "Made by tools/nsw/make_glossary_records.py; preliminary prospecting information only.",
                               "layers": recs}, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    print(json.dumps({"out": str(OUT), "records": len(recs)}))


if __name__ == "__main__":
    main()
