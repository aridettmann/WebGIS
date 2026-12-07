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

## Queensland live services (7 Dec 2026)

Queensland also uses the state's live services (decision record: `docs/decisions.md`, 2026-12-07). Needs an internet
connection; everything else on the Queensland map works offline.

- Basemaps "Aerial (Qld)" (with road and place names) and "Topo (Qld)" in `catalog/states.json` (`basemaps`).
  **Aerial licence unconfirmed:** TODO check the QSpatial record; `QLD_AERIAL_ENABLED` /
  `QLD_AERIAL_LICENCE_CONFIRMED` in `app/web/src/qld/qldServices.ts` take it out of a build in one place.
- Click a property (zoom 10+): live lot on plan, tenure, area, locality, council, SmartMap and planning link-outs.
- Search box (`"locator": "qld"`): addresses, places and lot on plan from the state locator.
- Planning: "Open in State planning map" (no extra parameters) and a plain council-scheme note; no verified Qld Globe
  deep link, no council link list. Queensland has no VicPlan-style zoning service.

## Projections (3 Dec 2026)

Each AOI keeps the GDA2020 MGA zone of its middle (54, 55 or 56) as `crs` in its `aoi.json`, and all its maths uses
it. Victorian AOIs are always EPSG:7855 (missing `crs` = 7855), so `defaultCrs` in `states.json` is not used for
AOIs. Details: `docs/architecture.md`, "Projections: each AOI's own MGA zone".
## State border: each state's own outline (5 Dec 2026, owner's request)

- Every state has a "State border" layer (top of the list, on at the start, zooms 3-13): that state's own outline, coast
  and land borders, and nothing else (NSW's used to carry every land border in Australia, so it ran on between
  Queensland and SA and between Victoria and SA; Queensland's was its land borders only; Victoria had none).
- One source for all three: `python tools/state_clip.py outlines <downloads>/national/abs-state-boundaries-2021-2026-12-03/0-ste.gpkg
  <derived>/national/state-outlines-abs-2021.gpkg` (ABS ASGS 2021 STE, CC BY 4.0; each state's polygon rings, islands
  and holes under 1 km2 left out, lines cut into pieces of at most 500 vertices so tiling stays fast). Neighbouring
  outlines share their land-border vertices, so coast and land borders join cleanly. The ABS coastline follows the
  shore, so bays and estuaries (Port Phillip, Moreton Bay, Sydney Harbour) are outlined; Phillip Island, French Island,
  K'gari and the Moreton Bay islands are kept. Lord Howe Island is outside the NSW map box and is not drawn.
- One entry in `tools/tiles.config.json` (Victoria's `state-border`); Queensland and NSW copy it with `"from"` and keep
  only their own row (`WHERE state = '...'`), so the name, look, zooms and default are the same everywhere.
- Look: pale lilac `#f5d0fe`, 1.75 px, over a soft plum casing `rgba(59,7,100,0.55)` 1 px each side. Chosen over pale
  gold (lost among the yellow roads of the Google hybrid imagery) and warm white (looks like the imagery's white roads
  and labels, and fades out on the plain background and in the legend). Screenshots and tile checks:
  `docs/dev/state-borders-2026-12-05/`.

## Victoria cut at its own border (5 Dec 2026, owner's request)

- Owner: "In the Victorian section, the transmission lines go beyond the state border. I don't want that."
- `tools/tiles.config.json` has a top-level `clip_polygons.victoria` (ABS ASGS 2021 STE code 2, sea kept, the other
  states taken out). A Victorian layer opts in with `"clip_polygon": "victoria"`; `tools/build_tiles.py`
  (`resolve_clip_polygons`) then cuts it as the NSW and Queensland blocks cut theirs (`tools/state_clip.py`). Another
  state's copy of the entry (`"from"`) takes that state's border instead.
- Cut: `transmission-lines` (GA lines into SA and NSW), `data-centres` (19 sites in the ACT, NSW and SA), and (owner,
  later the same day: "You can see South Australian projects in South Australia on the Victorian one") `wind-turbines`
  (1,808 SA turbines), `substation-outlines` (footprints in NSW and SA); `energy-projects`, `transmission-projects`,
  `terminal-stations` and `wind-farm-cables` are marked too (nothing of theirs is over the border yet). The SA turbines
  are in the Australia and South Australia maps. The existing-turbine spacing rule, the land rules and Site Finder read
  the source GeoPackages (`app/server/src/referenceSources.ts`, the land-rule index, Site Finder's `prep.py`), never
  these tiles, so turbines just over the border still count there.
- Left whole, because their reach across the border matters to a Victorian check: airports, runways and 5 km
  airport buffers, dwellings (points, clusters, 1 km buffers), road
  buffers and watercourses (setbacks), bird, bat and brolga records and habitat, restricted biodiversity, terrain and
  wind rasters, and the few layers that only overshoot by under 0.05 degrees.
- Land and rule indexes and the engine's reference files are unchanged; only the display tiles and the catalogue.
- On the home PC the sources came from the laptop copy in `E:/WebGIS-data/site-finder/data/inputs/laptop-2026-12-05/`
  (transmission lines) and, for data centres (whose file is only on the work laptop), the points read back out of the
  old tiles. The old tiles are in `E:/WebGIS-data/vic/tiles/_backup-2026-12-05/`. Screenshots:
  `docs/dev/vic-clip-2026-12-05/`.

## Australia (5 Dec 2026, owner's request)

- Owner: "Put an Australia-wide section on there, and that will have all of the data that is Australia-wide on it.
  It's not specific to each state." Last card on the start page (`aus`, "Australia"); home map only: no AOIs,
  sections or address search; All AOIs shows the state's `aoisNote`. `defaultCrs` EPSG:3577 (not used).
- Tiles in `<tiles>/aus/` (home PC: `E:/WebGIS-data/tiles/aus`, with the junction `E:/WebGIS-data/vic/tiles/aus`),
  catalogue `catalog/aus/layers.json`, glossary `catalog/aus/glossary.json`.
- Layers (block `aus` in `tools/tiles.config.json`, never cut at a border; clip box = the whole country): State borders
  (every state's outline, the same look), GA transmission lines, substations and major power stations, AEMO 2024 ISP
  REZs, Ramsar wetlands, BoM weather radar sites, World Heritage areas, National and Commonwealth Heritage Lists, and
  NNTT native title determinations and applications, and RenewMap wind turbines and wind farms (Australia-wide file of 7 Dec 2026, uncut). Styles are the
  Victorian, NSW or Queensland ones.
- Glossary: records from each download's `source.json`; the heritage and native title copies in
  `E:/WebGIS-data/vic/downloads/au` have only a README and `download.json`, so their records are hand-written in
  `tools/aus/glossary_records.json`.
- Not built: G-NAF (skipped by request), the EPBC species and communities of national environmental significance (only
  a Queensland cut and the large national geodatabase are on the home PC; too large for this step), the GA 3-second
  DEM (only a Queensland cut; no national display path), and the BoM radar coverage polygons (IDR00006; no existing
  style).

## South Australia and Western Australia (5 Dec 2026, owner's request)

- Owner: "Can you make a South Australian and Western Australian state as well, even if there's not really any layers
  on Western Australia?" Cards after New South Wales, before Australia (states keep the order they were added in;
  Australia stays last). Home map only, like Queensland and NSW: no AOIs, sections or address search.
- `defaultCrs` (not used yet): SA EPSG:7853 (MGA zone 53, the middle of 52-54); WA EPSG:7850 (zone 50: WA spans 49-52
  with no single middle zone, and zone 50 holds Perth, the South West grid and most wind prospects).
- Blocks `sa` and `wa` in `tools/tiles.config.json`: the Australia layers cut at the state's own border (ABS STE codes 4
  and 5, `clip_polygon`, sea kept) and the state's own outline on top. SA also has AEMO's 2024 ISP REZs and RenewMap's
  turbines; WA has no REZs (not in the National Electricity Market) and no turbines (RenewMap's copy is VIC + SA only).
- Tiles in `<tiles>/sa/` and `<tiles>/wa/` (home PC: junctions `E:/WebGIS-data/vic/tiles/sa` and `.../wa`); glossary
  records for the heritage, native title and border layers in `tools/sa/` and `tools/wa/glossary_records.json`.
- No state-specific datasets yet (nothing downloaded for these two states).

## Queensland v2 (3 Dec 2026, home PC, branch `states-qld`)

Built on the home PC from `E:\WebGIS-data\downloads\{qld,national,buildings}` (each folder's `source.json` names the
publisher, licence, service URL and SHA-256; only folders with `"status": "done"` are used). Layers keep Victoria's group
tree (plus Pipelines and Flooding). Everything is cut at Queensland's real land border (ABS ASGS 2021 STE, state code 3;
`clip_polygon` in the block, `tools/state_clip.py`; the box stays as a fast prefilter; points outside are dropped,
lines and polygons cut; coast and sea kept), and a State border line is drawn on top (since 5 Dec 2026 the same as every state's: see "State border: each state's own outline" below). The border rebuild writes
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

## Private states: the Automated Siting Study (5 Dec 2026)

Owner: "in the app can you show me all the finds but in a section that only I can see". The start page gets an extra
card, **Automated Siting Study**, under the heading "On this PC only", on the home PC alone.

- The card exists only when `<localDataDir>/private-states.json` exists (or the file `WEBGIS_PRIVATE_STATES` names).
  The server (`app/server/src/privateStates.ts`) adds it to `/api/states` and answers its catalogue, glossary and tiles
  (`/private-tiles/<id>/<file>`) to requests from this computer only (loopback). Without the file nothing changes and
  nothing errors; a private entry can never replace a public state.
- The web app adds it at start-up from `/api/states` (`registerStates`, at most 2.5 s wait); it is never in
  `catalog/states.json`, so the repo and the coworker package know nothing of it. AOIs are off.
- Its own tiles come from its own folder; a catalogue layer with `"source": {"base": "vic"}` reuses a Victorian tile
  from `/tiles/` (the context layers: state border, transmission lines, energy projects, wind turbines). A state may
  name its own home layers (`homeLayers`); this one opens on the 16-farm non-overlapping set.
- Data: `python tools/build_siting_study.py [--register <localDataDir>]` reads the design search and Site Finder v5/v6
  release folders (read-only) and writes everything to `E:\WebGIS-data\private\siting-study\` (outside the repo; the
  tool refuses a folder inside it). PFIs, owner names or groups and landowner estimates are dropped.

### The study's AOIs (5 Dec 2026)

Owner: "I want all the AOIs in the AOI view with all of the layers, so I could see the Brolga and grid and airport and
all this in the all AOIs section".

- The private entry may name its own AOI store (`"aoiStore"`). The state then has AOIs and every section, like
  Victoria. Its AOIs are listed, opened, saved and made in `<aoiStore>/aois` only (`AoiStore.rootOf` and
  `rootForNew`), never in the shared folder, and only for requests from this computer. Victoria's list never shows
  them. New AOIs there carry `"state"` and use EPSG:7855, as Victorian AOIs do.
- `"withVictoria": true`: the server adds every Victorian group and layer (from `/tiles/`) and glossary record after
  the state's own, so the AOI view's sections find their layers. The indexes (land, dwellings, rules, fauna,
  addresses, reference, wind roses) are the server's own, as for Victoria.
- All AOIs lists AOIs under headings when they carry `group` / `groupOrder` (set with PATCH `/api/aois/:id`).
- `python tools/load_siting_study_aois.py --server http://127.0.0.1:<port>` loads the study's sites through the
  API: the design search's 16 non-overlapping farms and the rest of the trade-off set (each with its saved full-rules
  settings, turbines and keep-outs), the Site Finder v6 run-2 AOIs (copied from the v6 scratch store) and the v5
  sites. It stops if an AOI does not land in the study's store.
- Still written to the shared folder if used on a study AOI: slides, suggestions, landowner research and change
  requests (the same as any AOI).

## RenewMap wind turbines and wind farms, Australia-wide (7 Dec 2026)

`tools/renewmap_to_gpkg.py` turns the licensed RenewMap download (`web-gis-data/downloads/renewmap/2026-12-07` turbines,
`2026-12-07-3` projects) into `renewmap_australia_2026-12-07.gpkg` in the `layers` root, with a README beside it (the
old `renewmap_wind_turbine_layouts_vic_sa__64ba5c30.gpkg` stays untouched). Layers `wind-turbines` (about 28,400
turbines) and `wind-farms-renewmap` (659 onshore and offshore projects, status-coloured circles) are in the Victoria,
Australia, NSW, Queensland, SA and WA maps, each cut at its own border; the wind farms layer is off by default in
Victoria and on elsewhere. The existing-turbine spacing rule reads `wind-turbines` through its config source, so it now
reads the same Australia-wide file. Raw JSON, the GeoPackage and its README are licensed data and never go to git.

Tile build note (7 Dec 2026, work laptop): the ABS state-border file the border cut needs is not on the laptop, so
these two layers' tiles in every state map were built from a scratch config that selects by RenewMap's `state` field
(`WHERE state = 'VIC'` and so on; the Australia map has no filter) instead of cutting at the border. The committed
config still cuts at the border; rebuild with `python tools/qgis_python.py tools/build_tiles.py [--state x] --force
wind-turbines wind-farms-renewmap` on a computer that has the border file (the different build hash makes them stale).

Whole-state view (owner, 7 Dec 2026: zoomed out to all of Queensland and could not see the turbines): `wind-turbines`
now starts at zoom 3. A light band (z3-5: project name, status and MW only) sits under the unchanged z6-14 detail, in
new files `wind-turbines-far.pmtiles` (Victoria, Australia, SA, WA), `wind-turbines-far-clip.pmtiles` (NSW) and
`wind-turbines-far-border.pmtiles` (Queensland), built the same scratch-config way (state field + box). The old z6-14
files stay as backups. The config entry carries the band and the new file name, so a future rebuild keeps the low zooms.
