"""One-off helper used on 19 Nov 2026 to add the remaining home-screen layers to
tiles.config.json (kept for the record; edit tiles.config.json directly from now on)."""
import json
from pathlib import Path

P = Path(__file__).with_name("tiles.config.json")
cfg = json.loads(P.read_text(encoding="utf-8"))
have = {l["id"] for l in cfg["layers"]}

VIC = "Vicmap © State of Victoria (DEECA/DTP), CC BY 4.0"
VBA = "Victorian Biodiversity Atlas © State of Victoria (DEECA)"


def local(n, layer="features"):
    return {"root": "local", "path": f"layer-{n}.gpkg", "layer": layer}


def pkg(n):
    return {"root": "package", "path": f"layer-{n}.geojson", "layer": f"layer-{n}"}


def fill(id, old, src, sql, name, group, color, identify, minz=6, maxz=13, attribution=VIC, bands=None,
         fill_opacity=None, notes=None, visible=False, **extra):
    style = {"color": color, "outline": color}
    if fill_opacity is not None:
        style["fillOpacity"] = fill_opacity
    style.update(extra.pop("style", {}))
    e = {"id": id, "old_id": old, "source": src, "sql": sql, "minzoom": minz, "maxzoom": maxz,
         "catalog": {"name": name, "group": group, "kind": "fill", "defaultVisible": visible, "defaultOpacity": 0.7,
                     "style": style, "identify": identify, "attribution": attribution}}
    if bands:
        e["bands"] = bands
    if notes:
        e["catalog"]["notes"] = notes
    e.update(extra)
    return e


def line(id, old, src, sql, name, group, color, identify, minz=8, maxz=14, width=1.5, attribution=VIC, notes=None, **extra):
    e = {"id": id, "old_id": old, "source": src, "sql": sql, "geometry_type": "MULTILINESTRING", "minzoom": minz, "maxzoom": maxz,
         "catalog": {"name": name, "group": group, "kind": "line", "defaultVisible": False, "defaultOpacity": 1.0,
                     "style": {"color": color, "width": width, **extra.pop("style", {})}, "identify": identify, "attribution": attribution}}
    if notes:
        e["catalog"]["notes"] = notes
    e.update(extra)
    return e


def circle(id, old, src, sql, name, group, color, identify, minz=8, maxz=14, radius=4, attribution=VIC, notes=None, **extra):
    e = {"id": id, "old_id": old, "source": src, "sql": sql, "geometry_type": "POINT", "minzoom": minz, "maxzoom": maxz,
         "catalog": {"name": name, "group": group, "kind": "circle", "defaultVisible": False, "defaultOpacity": 1.0,
                     "style": {"color": color, "outline": "#ffffff", "radius": radius, **extra.pop("style", {})},
                     "identify": identify, "attribution": attribution}}
    if notes:
        e["catalog"]["notes"] = notes
    e.update(extra)
    return e


def I(*pairs):
    return [{"field": f, "label": l} for f, l in pairs]


VBA_SQL = ("SELECT comm_name, sci_name, '{tag}' AS source_grid, extra_info, recordtype, reliability, "
           "CAST(totalcount AS INTEGER) AS totalcount, substr(startdate, 1, 10) AS record_date, start_year, "
           "ffg_desc, epbc_desc, geom FROM {table}")
VBA_ID = I(("comm_name", "Species"), ("sci_name", "Scientific name"), ("record_date", "Date"),
           ("totalcount", "Count"), ("extra_info", "Notes"), ("reliability", "Reliability"),
           ("ffg_desc", "FFG status"), ("epbc_desc", "EPBC status"), ("source_grid", "VBA grid (25 m / 100 m)"))

new = [
    # ---------------- Land & planning ----------------
    fill("land-use", 463, local("0463"),
         "SELECT lu_category, principal_lu_code, principal_lu_desc, tenure_desc, ROUND(hectares, 2) AS hectares, parcel_pfi, parcel_spi, geom FROM {table}",
         "Land use classifications", "land-planning", "#81868b",
         I(("lu_category", "Land use"), ("principal_lu_desc", "Principal use"), ("principal_lu_code", "Code"),
           ("tenure_desc", "Tenure"), ("hectares", "Area (ha)"), ("parcel_spi", "Parcel SPI")),
         minz=8, maxz=13, attribution="Victorian Land Use Information System 2021-22 © State of Victoria",
         bands=[{"name": "z8", "minzoom": 8, "maxzoom": 10, "where": "hectares >= 10", "fields": ["lu_category", "principal_lu_code"], "simplify_m": 40}],
         style={"categories": {"field": "lu_category", "values": [
             {"value": v, "label": v.title(), "color": c} for v, c in [
                 ("CROPPING", "#9dbb4e"), ("LIVESTOCK GRAZING", "#58a455"), ("LIVESTOCK GRAZING DAIRY", "#4f995f"),
                 ("SPECIALISED LIVESTOCK PRODUCTION", "#66a36b"), ("HORTICULTURE ANNUAL CROPS", "#c0a03d"),
                 ("HORTICULTURE PERENNIAL CROPS", "#c08b3e"), ("HORTICULTURE SPECIALISED CROPS", "#a68f3b"),
                 ("VINEYARD", "#9b6e9e"), ("TIMBER PRODUCTION", "#276f61"), ("NATIVE VEGETATION", "#9253aa"),
                 ("NATIONAL PARKS AND RESERVES", "#d33682"), ("RESIDENTIAL", "#d38c42"),
                 ("RESIDENTIAL RURAL/RURAL LIFESTYLE", "#d6ae58"), ("COMMERCIAL", "#bf526d"), ("INDUSTRIAL", "#8660b9"),
                 ("EXTRACTIVE INDUSTRIES", "#61758d"), ("INFRASTRUCTURE/UTILITIES", "#5d8097"),
                 ("COMMUNITY SERVICES", "#4a99a6"), ("SPORT, HERITAGE AND CULTURE", "#b96f8c"),
                 ("BUILT UP AREA", "#b78067"), ("ROAD", "#7c8792")]],
             "other": {"label": "Other / unclassified", "color": "#81868b"}}},
         notes="Colours from the old app (thematic_styles.py LAND_USE). Zooms 8-10 show only areas >= 10 ha, simplified."),
    fill("crown-land-areas", 469, local("0469"),
         "SELECT clten_tenure_type AS tenure_type, clten_tenure_code AS tenure_code, clten_tenure_id AS tenure_id, clten_lga_code AS lga_code, geom FROM {table}",
         "Crown land tenure — areas", "land-planning", "#7e9f5c",
         I(("tenure_type", "Tenure"), ("tenure_code", "Code"), ("tenure_id", "Tenure id"), ("lga_code", "LGA code")),
         minz=8, maxz=13, bands=[{"name": "z8", "minzoom": 8, "maxzoom": 9, "fields": ["tenure_type"], "simplify_m": 40}]),
    line("crown-land-lines", 468, local("0468"), "SELECT * FROM {table}", "Crown land tenure — lines", "land-planning", "#7e9f5c",
         [], minz=10, maxz=14),
    line("easements", 467, local("0467"), "SELECT status, geom FROM {table}", "Mapped easements", "land-planning", "#b07aa1",
         I(("status", "Status")), minz=12, maxz=14, width=1.2, notes="1.31 M easement lines; from zoom 12 only."),
    fill("road-corridors", 470, local("0470"), "SELECT locality_name, lga_code, geom FROM {table}",
         "Road corridor areas", "land-planning", "#b0b7bf", I(("locality_name", "Locality"), ("lga_code", "LGA code")),
         minz=12, maxz=14, fill_opacity=0.3),
    fill("government-roads", 471, local("0471"), "SELECT parish, parish_code, dual_status, geom FROM {table}",
         "Government road areas", "land-planning", "#8a939c", I(("parish", "Parish"), ("dual_status", "Dual status")),
         minz=9, maxz=14),

    # ---------------- Environment ----------------
    fill("native-vegetation", 415, local("0415"),
         "SELECT CASE WHEN lower(evc_bcs_desc) = 'not applicable' OR evc_bcs_desc = '' OR evc_bcs_desc IS NULL THEN 'Not applicable' ELSE evc_bcs_desc END AS status, "
         "x_evcname AS evc_name, evc, bioregion, x_groupname AS evc_group, ROUND(hectares, 2) AS hectares, geom FROM {table}",
         "Native vegetation communities — 2005", "environment", "#5a9e4b",
         I(("evc_name", "Vegetation community (EVC)"), ("status", "Conservation status"), ("evc", "EVC no."),
           ("bioregion", "Bioregion"), ("evc_group", "EVC group"), ("hectares", "Area (ha)")),
         minz=7, maxz=13, attribution="NV2005 EVC/BCS © State of Victoria (DEECA)",
         bands=[{"name": "z7", "minzoom": 7, "maxzoom": 9, "where": "hectares >= 25", "fields": ["status", "evc"], "simplify_m": 60},
                {"name": "z10", "minzoom": 10, "maxzoom": 11, "where": "hectares >= 2", "fields": ["status", "evc", "evc_name"], "simplify_m": 10}],
         style={"categories": {"field": "status", "values": [
             {"value": "Endangered", "label": "Endangered", "color": "#c0392b"},
             {"value": "Vulnerable", "label": "Vulnerable", "color": "#e67e22"},
             {"value": "Rare", "label": "Rare", "color": "#8e44ad"},
             {"value": "Depleted", "label": "Depleted", "color": "#d4ac0d"},
             {"value": "Least Concern", "label": "Least concern", "color": "#5a9e4b"},
             {"value": "Not applicable", "label": "Not applicable", "color": "#95a5a6"}]},
             "subCategoryField": "evc_name", "subCategoryNote": "Each endangered EVC gets its own red shade (REQ195) — derive in the app from evc."},
         notes="2.39 M polygons. Zooms 7-9: patches >= 25 ha; 10-11: >= 2 ha; all from 12."),
    circle("brolga-breeding-records", 403, local("0403"), VBA_SQL, "Brolga breeding records", "environment", "#b0306a", VBA_ID,
           minz=6, maxz=14, radius=5, attribution=VBA, extra_sources=[{**local("0404"), "tag": "25 m"}],
           notes="VBA 100 m (old 403) and 25 m (old 404) merged; field source_grid tells which."),
    circle("brolga-sighting-records", 405, local("0405"), VBA_SQL, "Brolga sighting records", "environment", "#e07bb0", VBA_ID,
           minz=6, maxz=14, radius=4, attribution=VBA, extra_sources=[{**local("0406"), "tag": "25 m"}],
           notes="VBA 100 m (old 405) and 25 m (old 406) merged."),
    circle("birds-bats", 393, local("0393"), VBA_SQL, "Birds & bats (fauna records, excl. Brolga)", "environment", "#6d4c9f", VBA_ID,
           minz=6, maxz=14, attribution=VBA,
           extra_sources=[{**local(f"0{n}"), "tag": ("100 m" if n % 2 else "25 m")} for n in range(394, 403)],
           style={"categories": {"field": "comm_name", "values": [
               {"value": "Southern Bent-wing Bat", "label": "Southern bent-wing bat", "color": "#4b3f8f"},
               {"value": "Grey-headed Flying-fox", "label": "Grey-headed flying-fox", "color": "#7a5cb8"},
               {"value": "Orange-bellied Parrot", "label": "Orange-bellied parrot", "color": "#e08a1e"},
               {"value": "Swift Parrot", "label": "Swift parrot", "color": "#2aa198"},
               {"value": "Wedge-tailed Eagle", "label": "Wedge-tailed eagle", "color": "#8a5a2b"}]}},
           notes="Old layers 393-402 (5 species x VBA 25 m/100 m) merged. The old app's Probable/Precautionary concern ranking of raw fauna is not in these tiles."),
    fill("brolga-breeding-wetlands", 408, {"root": "layers", "path": "Brolga_Modelled_Suitable_Breeding_Wetlands__da1d6731.shp", "layer": "Brolga_Modelled_Suitable_Breeding_Wetlands__da1d6731"},
         "SELECT Breeding AS breeding, ROUND(Shape_Area / 10000.0, 2) AS hectares, GEOMETRY FROM {table}",
         "Wetlands — Brolga breeding wetlands (modelled suitability)", "environment", "#c23fae",
         I(("breeding", "Breeding suitability"), ("hectares", "Area (ha)")), minz=6, maxz=13, attribution="DEECA modelled Brolga breeding wetlands"),
    fill("wetlands-international", 409, local("0409"), "SELECT site_name, ramsar, ROUND(hectares, 1) AS hectares, geom FROM {table}",
         "Wetlands — international significance", "environment", "#1f5f8b",
         I(("site_name", "Ramsar site"), ("ramsar", "Ramsar no."), ("hectares", "Area (ha)")), minz=5, maxz=13),
    fill("wetlands-national", 410, local("0410"), "SELECT wetname, refcode, ROUND(hectares, 1) AS hectares, geom FROM {table}",
         "Wetlands — national significance", "environment", "#2e86c1",
         I(("wetname", "Wetland"), ("refcode", "Directory ref."), ("hectares", "Area (ha)")), minz=5, maxz=13),
    fill("wetlands-state", 411, local("0411"),
         "SELECT wetland_no, name_main, wetland_type, aq_sys, sal_regime, wtrreg, dom_veg, origin, ROUND(hectares, 2) AS hectares, geom FROM {table}",
         "Wetlands — state significance", "environment", "#5dade2",
         I(("name_main", "Wetland"), ("wetland_no", "Wetland no."), ("wetland_type", "Type"), ("wtrreg", "Water regime"),
           ("sal_regime", "Salinity"), ("dom_veg", "Dominant vegetation"), ("hectares", "Area (ha)")),
         minz=7, maxz=13, bands=[{"name": "z7", "minzoom": 7, "maxzoom": 9, "where": "hectares >= 5", "fields": ["name_main", "hectares"], "simplify_m": 30}],
         notes="Victorian Wetland Inventory (current). Zooms 7-9 only wetlands >= 5 ha."),
    fill("brolga-flocking-areas", 420, pkg("0420"), "SELECT Id AS id, hectares, geometry FROM \"layer-0420\"",
         "Brolga flocking areas", "environment", "#e88fa0", I(("hectares", "Area (ha)")), minz=5, maxz=13, attribution="DEECA / project data"),
    fill("brolga-screening", 419, pkg("0419"), "SELECT status, includes, geometry FROM \"layer-0419\"",
         "Brolga screening — combined preliminary", "environment", "#4a5ad8", I(("status", "Status"), ("includes", "Includes")),
         minz=5, maxz=13, fill_opacity=0.3, attribution="Prospecting workflow output (preliminary)"),
    fill("restricted-biodiversity", 414, local("0414"),
         "SELECT comm_name, sci_name, substr(startdate, 1, 10) AS record_date, ffg_desc, epbc_desc, restriction, geom FROM {table}",
         "Restricted biodiversity records", "environment", "#6b8e23",
         I(("comm_name", "Species"), ("sci_name", "Scientific name"), ("record_date", "Date"), ("ffg_desc", "FFG"), ("epbc_desc", "EPBC")),
         minz=8, maxz=13, attribution=VBA, notes="1 km generalised squares for sensitive species."),
    fill("key-biodiversity-areas", 437, local("0437-complete"), "SELECT name, nationalid, hectares, triggers, geom FROM {table}",
         "Key Biodiversity Areas", "environment", "#2e8b57", I(("name", "KBA"), ("triggers", "Trigger species"), ("hectares", "Area (ha)")),
         minz=5, maxz=13, attribution="Key Biodiversity Areas Partnership"),

    # ---------------- Heritage ----------------
    fill("heritage-register", 390, local("0390"), "SELECT site_name, vhr_num, hermes_num, heritage_object, geom FROM {table}",
         "Victorian Heritage Register sites", "heritage", "#c0392b",
         I(("site_name", "Site"), ("vhr_num", "VHR no."), ("hermes_num", "Hermes no."), ("heritage_object", "Object")), minz=8, maxz=14,
         attribution="Heritage Victoria © State of Victoria"),
    fill("heritage-inventory", 391, local("0391"), "SELECT site_name, vhi_num, hermes_num, heritage_object, geom FROM {table}",
         "Victorian Heritage Inventory sites", "heritage", "#d35480",
         I(("site_name", "Site"), ("vhi_num", "VHI no."), ("hermes_num", "Hermes no.")), minz=8, maxz=14,
         attribution="Heritage Victoria © State of Victoria"),
    fill("cultural-heritage-sensitivity", 392, local("0392"), "SELECT sensitivity, geom FROM {table}",
         "Cultural heritage sensitivity areas", "heritage", "#e0709a", I(("sensitivity", "Sensitive")),
         minz=8, maxz=13, bands=[{"name": "z8", "minzoom": 8, "maxzoom": 10, "simplify_m": 30}],
         attribution="First Peoples-State Relations © State of Victoria"),

    # ---------------- Other constraints ----------------
    circle("airports", 387, local("0387-complete"), "SELECT name, feature_type_code, hierarchy, geom FROM {table}",
           "Airport locations", "other-constraints", "#22c55e", I(("name", "Airport"), ("feature_type_code", "Type"), ("hierarchy", "Hierarchy")),
           minz=5, maxz=14, radius=5),
    fill("airport-buffers-5km", 384, local("0384-complete"),
         "SELECT name, runway_number, ST_Buffer(ST_PointN(geom, CAST((ST_NumPoints(geom) + 1) / 2 AS INTEGER)), 5000, 64) AS geom FROM {table} WHERE ST_NumPoints(geom) > 0",
         "Airport runways (5 km circles)", "other-constraints", "#06b6d4", I(("name", "Airport"), ("runway_number", "Runway")),
         minz=6, maxz=13, fill_opacity=0.0, notes="5 km circle around the middle vertex of each runway line (old id 384, Vicmap runway lines), 64-segment circles. Clear ring, no fill."),
    fill("mining-licences", 427, local("0427"),
         "SELECT tno, layer, typedesc, statusldsc AS status, own_name AS holder, site_name, min_desc, ROUND(hectares, 1) AS hectares, geom FROM {table} WHERE tag <> ' '",
         "Mining and quarrying — current tenements", "other-constraints", "#7b5e3b",
         I(("tno", "Tenement"), ("typedesc", "Type"), ("status", "Status"), ("holder", "Holder"), ("site_name", "Site"), ("min_desc", "Minerals"), ("hectares", "Area (ha)")),
         minz=6, maxz=13,
         style={"categories": {"field": "layer", "values": [
             {"value": "min", "label": "Mining licences", "color": "#7b5e3b"},
             {"value": "rl", "label": "Retention licences", "color": "#a47148"},
             {"value": "pl", "label": "Prospecting licences", "color": "#c19a6b"},
             {"value": "el", "label": "Exploration licences", "color": "#8d8d6e"},
             {"value": "ewa", "label": "Quarry work authorities", "color": "#5d6d7e"}]}},
         attribution="Earth Resources (minten) © State of Victoria",
         notes="Old 421-425 are filters of this same source (tag <> ' ' and layer = min/rl/pl/el/ewa) — one layer with categories. Quarry slate-grey, distinct from bushfire orange."),
    fill("mineral-sands", 426, local("0426-complete"), "SELECT name, feature, type, hectares, geom FROM {table}",
         "Mineral sands", "other-constraints", "#b8860b", I(("name", "Name"), ("type", "Type"), ("hectares", "Area (ha)")), minz=6, maxz=13),
    line("road-buffers-250m", 430, local("0430"), "SELECT road_name, road_type, class_code, geom FROM {table}",
         "Road buffers — 250 m", "other-constraints", "#95a5a6", I(("road_name", "Road"), ("road_type", "Type"), ("class_code", "Class")),
         minz=9, maxz=14, style={"bufferMetres": 250},
         notes="Tiles hold the named road centre-lines (old filter: road, not UNNAMED). The app draws the 250 m buffer as a metre-scaled line width (500 m wide)."),
    line("watercourses", 431, local("0431-complete"), "SELECT name, hierarchy, usage, geom FROM {table}",
         "Mapped watercourses", "other-constraints", "#3498db", I(("name", "Watercourse"), ("hierarchy", "Hierarchy")),
         minz=8, maxz=14, width=1.2, notes="Major and high hierarchy watercourses only (old filter)."),
    fill("wind-farm-exclusion-areas", 495, local("0495"), "SELECT id, comment_ AS comment, geom FROM {table}",
         "Wind farm exclusion areas — source reference", "other-constraints", "#e74c3c", I(("comment", "Comment")), minz=4, maxz=13),
    line("elevation-contours", 494, local("0494"), "SELECT altitude, geom FROM {table}",
         "Elevation contours", "other-constraints", "#8d6e63", I(("altitude", "Altitude (m)")), minz=12, maxz=14, width=0.8),

    # ---------------- Reference areas ----------------
    fill("reference-areas-refined", 544, pkg("0544"), "SELECT * FROM \"layer-0544\"", "Reference prospecting areas — refined",
         "reference-areas", "#ff8c00", [], minz=5, maxz=13, fill_opacity=0.15, attribution="Wind Pioneers"),
    fill("reference-areas-all", 545, pkg("0545"), "SELECT Name AS name, geometry FROM \"layer-0545\"", "Reference prospecting areas — full list",
         "reference-areas", "#f5b041", I(("name", "Area")), minz=5, maxz=13, fill_opacity=0.15, attribution="Wind Pioneers"),
    fill("reference-areas-broad", 546, pkg("0546"), "SELECT Name AS name, geometry FROM \"layer-0546\"", "Reference prospecting areas — broad",
         "reference-areas", "#d4ac0d", I(("name", "Area")), minz=5, maxz=13, fill_opacity=0.1, attribution="Wind Pioneers"),

    # ---------------- Buildings ----------------
    circle("building-points", 383, local("0383"), "SELECT pfi, feature_type, feature_subtype, geom FROM {table}",
           "Dwellings", "buildings", "#3f7ca6", I(("feature_type", "Type"), ("feature_subtype", "Subtype"), ("pfi", "Vicmap PFI")),
           minz=10, maxz=14, radius=3,
           notes="Building points — unverified candidates (Vicmap building_point, 735k). Labelled 'Dwellings' per spec."),
    circle("building-cluster-centres", 382,
           {"root": "layers", "path": "building_cluster_results__c14b9ff2.gpkg", "layer": "cluster_centres"},
           "SELECT cluster_id, count_150m, dwelling, class, geom FROM {table}",
           "Building cluster centres", "buildings", "#287a80", I(("cluster_id", "Cluster"), ("count_150m", "Buildings within 150 m"), ("dwelling", "Dwelling (1/0)"), ("class", "Class")),
           minz=9, maxz=14, radius=3),
    fill("building-buffers-1km", 381,
         {"root": "layers", "path": "building_cluster_results__c14b9ff2.gpkg", "layer": "cluster_buffers_1km"},
         "SELECT cluster_id, count_150m, dwelling, class, buffer_m, geom FROM {table}",
         "Buffers around building groups — 1 km", "buildings", "#287a80",
         I(("cluster_id", "Cluster"), ("count_150m", "Buildings within 150 m"), ("dwelling", "Dwelling (1/0)"), ("buffer_m", "Buffer (m)")),
         minz=8, maxz=13, fill_opacity=0.3, bands=[{"name": "z8", "minzoom": 8, "maxzoom": 9, "fields": ["cluster_id", "dwelling"], "simplify_m": 20}],
         notes="126,621 overlapping 1 km circles; used by Create AOI."),
]

for e in new:
    if e["id"] not in have:
        cfg["layers"].append(e)

# Raster / not-yet-sourced home-screen layers (catalogue entries only, "built": false).
def planned(id, old, name, group, kind="raster", notes="", **c):
    return {"id": id, "oldId": old, "name": name, "group": group, "kind": kind,
            "source": {"type": "pmtiles", "file": id + ".pmtiles", "sourceLayer": id},
            "defaultVisible": c.pop("defaultVisible", False), "defaultOpacity": c.pop("defaultOpacity", 0.7), "notes": notes, **c}

cfg["planned"] = [
    planned("grid-connections-research", None, "Wind-farm grid connections (research)", "grid-energy", kind="line",
            notes="Owner's researched routes (REQ211/220/342); source file still to be located."),
    planned("wind-value-power-price", 457, "Wind value — power-price weighted (150 m)", "wind",
            notes="Float32 raster 9106x5231 (~100 m). Needs raster tiles (GDAL here writes vector PMTiles only)."),
    planned("wind-speed-blended-150m", 459, "Blended wind speed at 150 m", "wind", notes="Float32 raster; shared purple-red ramp."),
    planned("wind-speed-day-150m", 460, "Daytime wind speed at 150 m", "wind", notes="Float32 raster."),
    planned("wind-speed-night-150m", 461, "Night-time wind speed at 150 m", "wind", notes="Float32 raster."),
    planned("wind-shear-alpha", 458, "Wind shear exponent (alpha)", "wind", notes="Float32 ASCII grid 3640x2240."),
    planned("brolga-habitat-modelled", 417, "Brolga habitat — modelled", "environment", notes="Rendered RGBA raster (75 m)."),
    planned("golden-plains-brolga-buffers", 10001, "Golden Plains brolga buffers — preliminary (2023)", "environment", kind="fill",
            notes="Old local layer 10001; source file still to be located."),
    planned("willatook-brolga-setbacks", None, "Willatook published Brolga setbacks", "environment", kind="fill", notes="REQ252; source to be located."),
    planned("bat-habitat-modelled", 418, "Southern bent-wing bat habitat — modelled", "environment", notes="Rendered RGBA raster (75 m)."),
    planned("habitat-value-2024", 416, "Habitat value — 2024", "environment", notes="Byte raster 13636x9234 (75 m)."),
    planned("combined-biodiversity-value", 444, "Combined biodiversity value", "environment", notes="Rendered raster (250 m)."),
    planned("habitat-importance", 445, "Habitat importance", "environment", notes="Rendered raster (~1.1 km) + numeric copy."),
    planned("telecom-buffer", 389, "Telecom buffer", "other-constraints",
            notes="Source is a Float32 distance-to-telecom-line raster (ACMA). Solid edges on both sides (REQ198): best rebuilt as a vector buffer (contour of the distance raster at the buffer distance) - not done yet."),
    planned("military-areas", 432, "Military areas (OpenStreetMap)", "other-constraints", notes="Float32 raster from OSM; could be vectorised with gdal_polygonize."),
    planned("hvp-forestry", 10000, "HVP forestry estate — Victoria", "my-files", kind="fill", notes="Old local layer 10000; source file still to be located."),
    planned("satellite-imagery", 549, "Satellite imagery", "basemap", defaultVisible=True, defaultOpacity=1.0,
            notes="Basemap; source to be confirmed with the owner (old app used Google tiles online)."),
]

P.write_text(json.dumps(cfg, indent=2, ensure_ascii=False), encoding="utf-8")
print(len(cfg["layers"]), "layers,", len(cfg["planned"]), "planned")
