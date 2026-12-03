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
2. A state-only source needs its own entry (a later step; downloads need the owner's approval).
3. `python tools/build_glossary.py --state qld` writes the state's glossary from the Victorian records of the same layers.
4. The coworker install picks up the state's catalogue and tiles by itself (`tools/make_coworker_package.py`).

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
