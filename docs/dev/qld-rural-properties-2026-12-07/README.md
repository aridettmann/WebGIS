# Queensland "Rural properties (named farms)" layer: download and quality check (7 Dec 2026)

Owner's request, 7 Dec 2026: "download it and we'll see how good it is. put it as a layer". Display layer on the
Queensland map only; not used in AOI rules. Preliminary prospecting information only.

- Source: Queensland Government, "Rural properties - Queensland" (data.qld.gov.au, CC BY 4.0), REST layer
  PlanningCadastre/LandParcelPropertyFramework/MapServer/50 on spatial-gis.information.qld.gov.au. QSpatial's bulk
  files need its e-mail order form, so the public query endpoint was paged (55 requests, one at a time).
- Raw copy and README: `web-gis-data/downloads/qld/rural-properties-2026-12-07/`.
- Tools: `tools/download_qld_rural_properties.py`, `tools/build_qld_rural_property_tiles.py`,
  `tools/qld_rural_properties_quality.py` (numbers in `quality.json` here).

## What is in it

- 109,779 features, all named. Each feature is one DCDB lot (or part of a lot) carrying the property's name, so one
  farm is often several features: 21,977 different names, about 28,700 name-and-council pairs.
- Names come mostly from the Department of Agriculture, Fisheries and Forestry (95,552) and the DCDB (13,145); a few
  hundred from owners, valuers and councils. Outlines all from the DCDB, outline dates 2016-2026 (52% still 2016).
- Useful fields: name, local government, area. "Additional names" (11) and "additional information" (1,423) are
  nearly empty; "text note" is empty. No owners, no addresses.
- Sizes: median 65 ha per feature; a quarter under 19 ha (hobby and small farms are in it too); largest 543,000 ha.

## Coverage (sample of 3,000 rural lots per area: freehold or lands lease, 40 ha or more)

| Area | Lots with a named property, by count | by area |
| --- | --- | --- |
| Queensland | 64.5% | 95.8% |
| Darling Downs (Dalby-Toowoomba-Goondiwindi) | 73.8% | 85.5% |
| Central Qld around Rockhampton | 74.7% | 86.7% |
| North Qld around Hughenden (492 lots fully inside the box) | 95.1% | 99.1% |

The big grazing leases and stations are almost all covered; smaller freehold lots in the farming districts are the
ones most often missing.

## Fit with the cadastre (400 random features against `index/land-qld.sqlite`)

- 67% are exactly one whole lot (95%+ both ways), 32% are part of one lot (a farm on part of a lot, or the lot has
  been re-surveyed since the outline was taken), 0.5% do not match lot edges.
- Median share of a feature outside every current lot: 0%; no sampled feature had 5% or more outside.

## Verdict

Good as a "who is the named farm here" display layer: the outlines follow the cadastre and the big rural holdings are
nearly all named. Limited because names are not owners, a farm is split into many lot-sized pieces, about a third of
40 ha+ rural lots (by count) have no name, and half the outlines date from 2016.

## Map layer and browser check

- Tiles: `web-gis-data/tiles/qld/qld-rural-properties.pmtiles` (158 MB, 423,367 tiles, zoom 5-14, largest tile
  271 KB; zooms 5-7 only features of 1,000 ha or more, 8-9 of 50 ha or more). Catalogue: `catalog/qld/layers.json`
  (top level, just under the cadastral parcels), glossary record in `catalog/qld/glossary.json`, build entry in
  `tools/tiles.config.json` (`states.qld`). Style: dashed amber-brown outline, almost no fill, off by default.
- Checked on a scratch copy (port 8873, scratch shared store) on 8 Dec 2026: the layer is listed for Queensland,
  draws near Hughenden and Jimbour East, and a click shows name, council and area (zooms 8-9) plus name source,
  outline source and outline date from zoom 10 (`hughenden-popup.jpg`, `darling-downs-popup.jpg`). Once, zoomed right
  in at Hughenden, the app's "map is struggling to keep up" note named this layer while tiles were loading.
