# States: the start page and one home map per state

Owner, 3 Dec 2026: "I want to roll the app out to new states… build the new queensland part", "the first page you see
for the app will now be which state you want to look at", "just start with layers that are similar to the categories
of the vic map and then we might move to other things later". Decision record: `docs/decisions.md`, 2026-12-03 "States".

## How it works

- **Start page** (`app/web/src/states/StatePicker.tsx`): a card per state in `catalog/states.json` with a small
  outline. Shown on a browser's first visit, from "State: … ▾ > Start page", or at `#pick-state`.
- **The chosen state** (`app/web/src/state/states.ts`) is fixed for the page: `main.tsx` decides it before the rest of
  the app loads (address bar `#state=` first, then an AOI link = Victoria, then this browser's last state, otherwise
  the start page). Switching state reloads the page. Victoria keeps every key, path and folder it had.
- **Per state** (`catalog/states.json`): `bounds` (first view), `centre`, `defaultCrs` (not used until a state has
  AOIs), `catalog`, `glossary` (relative to `catalog/`), `tiles` (sub-folder of the tiles folder, '' for Victoria),
  `sections` (`"all"` or a list; none for Queensland yet), `aois`, `addressSearch`, `basemaps`, `outline`, and for
  states other than Victoria `clip` (the box their layers are clipped to).
- **Server** (`app/server/src/states.ts`): `GET /api/states` (with `installed`: the state's catalogue is on this
  computer); `?state=` on `/api/catalog`, `/api/glossary`, `/api/aois`, `/api/views`; tiles from `/tiles/<tiles>/`.
  No `state` (or `vic`) = Victoria, read from the configured paths exactly as before. AOIs and saved views carry an
  optional `state`; missing = Victoria. AOIs cannot be created outside Victoria yet.
- **Browser storage:** `webgis.state` (last state); another state's view and place are kept under
  `webgis.view.v1.<state>` and `webgis.place.<state>`.

## Adding layers for a state

1. If a Victorian layer's source already covers the state, add `{ "from": "<victorian layer id>" }` (with any
   catalogue changes, e.g. `notes`) to the state's block under `states` in `tools/tiles.config.json`.
   `python tools/build_tiles.py --state qld` builds it into `web-gis-data/tiles/qld/`, clipped to the state's
   `clip`, and writes `catalog/qld/layers.json` with the Victorian group tree (so the groups mirror Victoria's).
2. A state-only source gets its own entry in the same block: an `id` and a `source` (no `from`), with its catalogue
   block (group, order, style, identify, attribution). The block may add `extra_groups` (e.g. Queensland's Pipelines
   and Flooding) and default `roots` (Queensland's `qld_downloads`). Downloads need the owner's approval.
3. `python tools/build_glossary.py --state qld` writes the state's glossary from the Victorian records of the same
   layers; a layer whose files have a `source.json` beside them (the home PC's downloads) gets its record from it
   instead: publisher, licence, service URLs, feature counts, SHA-256, personal fields removed and the copy date. Run it
   under QGIS's Python (`python tools/qgis_python.py tools/build_glossary.py --state qld`; on the home PC set
   `WEBGIS_QGIS_BIN=C:\Program Files\QGIS 3.32.3\bin`).
4. The coworker install picks up the state's catalogue and tiles by itself (`tools/make_coworker_package.py`).
5. Machine-specific settings (GDAL folder, tiles and work folders, roots) go in the untracked
   `tools/tiles.config.local.json` (or the file in `WEBGIS_TILES_LOCAL`), laid over the config's `settings`. With
   `"engine": "pyogrio"` the tiles are written by the pyogrio package's own GDAL (3.12, PMTiles writer;
   `tools/tiles_pyogrio.py`) instead of the GDAL command-line tools; used on the home PC, whose QGIS 3.32 has GDAL 3.7
   (PMTiles needs 3.8). That route does not build low-zoom "bands". In a `--state` run, a layer whose source file is
   not on the computer is skipped with a message.

## Queensland v1 (3 Dec 2026)

Home map only: transmission lines (Geoscience Australia) and data centres (RenewMap), Google satellite / Plain / Esri
aerial backgrounds, Local files and the measuring and identify tools. No AOIs, sections, address search or rules yet.
Next steps (owner approval needed for each download) are in the Victoria-only audit, section 5: national downloads
(substations, KBA, Ramsar/DIWA, native title, REZ, DEM, ACMA, airports, G-NAF), Queensland government data (DCDB,
heritage, regional ecosystems, wetlands, QLUMP, mining and petroleum tenure, roads, watercourses, SPP layers), and
per-AOI MGA zones before the first Queensland AOI.

## Projections (3 Dec 2026)

Each AOI keeps the GDA2020 MGA zone of its middle (54, 55 or 56) as `crs` in its `aoi.json`, and all its maths uses
it. Victorian AOIs are always EPSG:7855 (missing `crs` = 7855), so `defaultCrs` in `states.json` is not used for
AOIs. Details: `docs/architecture.md`, "Projections: each AOI's own MGA zone".
## Queensland v2 (3 Dec 2026, home PC, branch `states-qld`)

Built on the home PC from `E:\WebGIS-data\downloads\{qld,national,buildings}` (each folder's `source.json` names the
publisher, licence, service URL and SHA-256; only folders with `"status": "done"` are used). Layers keep Victoria's group
tree (plus Pipelines and Flooding). Everything is cut at Queensland's real land border (ABS ASGS 2021 STE, state code 3;
`clip_polygon` in the block, `tools/state_clip.py`; the box stays as a fast prefilter; points outside are dropped,
lines and polygons cut; coast and sea kept), and a yellow State border line is drawn on top. The border rebuild writes
new tile files (`file_suffix` "-border"); the earlier box-clipped files stay in the tiles folder until removed. Personal fields are never in the tiles: no owners or holders, native title claim and applicant names left out
(Tribunal numbers kept), WildNet localities (some are street addresses) left out. Preliminary prospecting information
only.

- Grid: Geoscience Australia power lines (replaces the laptop's older national file; all 3,147 lines), substations, major power stations; petroleum pipeline
  licences; AEMO 2024 ISP REZs and the North Queensland renewable energy investigation areas.
- Airports (areas, landing grounds, runways and taxiways, helipads) and BoM weather radar sites.
- Heritage register, Aboriginal cultural heritage parties and bodies, native title determinations, claims and ILUAs.
- Environment: protected areas and state forests, nature refuges, world heritage, essential habitat, remnant regional
  ecosystems (highest biodiversity status), regulated vegetation (A, B, C, R), SEQ koala habitat and priority areas,
  biodiversity corridors, protected plants trigger map, legally secured offsets; Ramsar, DIWA, HES wetlands and their
  trigger areas, fish habitat areas; MSES wildlife habitat (endangered or vulnerable), MSES HES and HEV wetlands,
  all mapped wetland areas; WildNet birds and bats of conservation concern and Brolga records.
- Other: Water Act watercourses and drainage features, floodplain assessment overlay, referable-dam PMF and failure
  extents, stock routes, mining and petroleum tenure (three layers).
- Planning: cadastre (lot on plan, tenure, area; zoom 13+, tiles up to 2 MB), non-freehold state land, QLUMP land use, agricultural land
  classes A/B, important agricultural areas, SCL trigger map, Regional Planning Interests Act areas, state development
  areas, state-controlled roads.
- Buildings: Microsoft building footprints (ODbL, unverified), cut to the box by `tools/prep_ms_buildings.py` into
  `E:\WebGIS-data\derived\qld\`, as points (50 m2 or more, zoom 9+) and outlines (zoom 13+).
- Data centres (RenewMap) stays in the block but its file is only on the work laptop, so the home PC skips it.
## New South Wales v1 (3 Dec 2026)

Home map only, built on the home PC from local downloads: `docs/spec/06-states-nsw.md`.
