# AOI data model and API (contract, v1)

Manager's contract for the AOI slice, 19 Nov 2026. Spec: `docs/spec/02-aoi-layout-dwellings.md`.
Workers build to this; propose changes to the manager rather than drifting from it.

## Principles

- An AOI saves **what was chosen** (ids, drawn shapes, settings). Boundaries and counts are **derived**.
- Shared work is many small JSON files. A saved version file is **never modified** after it is written.
- The same geometry code (`app/geometry`, pure TypeScript) computes the preview in the browser and the
  saved result on the server, so preview, saved and reopened results are identical (spec rule 3).
- Coordinates in files are longitude/latitude (GDA2020, treated as WGS84), GeoJSON. All area, distance
  and buffer maths runs in EPSG:7855 (GDA2020 / MGA zone 55).
- Nothing personal (owner names, title details) goes into git, logs or reports.

## Where things live

`webgis.config.json`:

- `sharedDataDir` — team data. For now `C:/Users/ari.dettmann_bec/code/web-gis-data/shared`
  (local only; later the SharePoint-synced folder, by changing this one setting).
- `localDataDir` — this computer only (drafts, caches): `C:/Users/ari.dettmann_bec/code/web-gis-data/local`.
- `landIndexPath` — `C:/Users/ari.dettmann_bec/code/web-gis-data/index/land.sqlite`.

```
<sharedDataDir>/aois/<aoiId>/
  aoi.json                              identity; small; replaced atomically (temp file + rename)
  variations/<variationId>/
    variation.json                      { id, name, createdAt, createdBy, binned: null | {at, by} }
    versions/0001.json, 0002.json, …    immutable; created with exclusive-create (fails if it exists)
  legacy/…                              raw migrated old-app payloads; kept, not read by the app yet
<localDataDir>/draft.json               the one unfinished create/edit draft on this computer
```

Ids are lowercase `[a-z0-9-]`, generated once, never derived from names (AOI 7 must never merge with AOI 70).

### aoi.json

```json
{ "schema": 1, "id": "aoi-70-v2-7f3a", "name": "AOI 70 V2", "number": 70,
  "color": "#e4572e", "createdAt": "2026-11-05T03:12:00Z", "createdBy": "ari",
  "abandoned": null,
  "activeVariationId": "v2-91bc", "variationOrder": ["v2-91bc"],
  "legacy": { "projectId": "…", "family": "…" } }
```

`number` orders the list (numeric, then name); `null` sorts after numbered AOIs.
`abandoned` is `null` or `{ "at", "by" }`. Nothing is ever hard-deleted.

### Owners and people (as built, 7 Dec 2026)

- `aoi.json` may carry `owner: { name, login, at?, by?, byName? }` (set when the AOI is made, and by
  `PATCH /api/aois/:id { owner: { name, login? } | null }`) and `ownerChanges: [{ at, by, byName?, from, to }]`
  (oldest first, at most 200; `to: null` = back to the creator). Older AOIs have neither and load as before: their
  owner is worked out when read, never written back: `createdBy` (the same login as the first version's `savedBy`), or
  the first version's `savedBy` when `createdBy` is missing; `"migrated"` (the old app's AOIs) is the app owner
  (owner, 7 Dec 2026), named by `migratedAoiOwner: { name, login }` in this computer's git-ignored
  `webgis.config.json` (no personal details in git; "No owner yet" without it), changeable like any owner, and `"unknown"`
  is nobody ("No owner yet").
- Lists and `GET /api/aois/:id` return the resolved `owner: { name, login, set, … }` (`set` false = the creator);
  a login shows as the name its person gave (People folder), else readably ("jane.citizen_abc" -> "Jane Citizen").
- Version files get `savedByName` right after `savedBy` when this computer's person has given their name; a name
  from the base version is never carried into someone else's save. Version lists return it (or the saver's name from
  the People folder for older saves).
- People: `<localDataDir>/me.json` `{ schema, name, savedAt }` for this install, and one file per person,
  `<People>/<login>.json` `{ schema, login, name, updatedAt }`, written only by that person's own copy (no two
  computers write the same file). `<People>` is "People" beside the shared store, as "Change requests"
  (`app/server/src/people.ts`, `peopleDir`); `<localDataDir>/people` without a shared folder. Never inside an AOI.
- The name box has "Not now": it closes for 12 hours in that browser (`webgis.namePrompt.notNow.v1`), then asks again.

### AOI types (as built, 7 Dec 2026)

- `aoi.json` may carry `type: { primary: "wind" | "solar" | "battery", hybridWith: [...] }` (`hybridWith` = the other
  kinds, in the order wind, solar, battery; never the primary, no repeats) and `typeChanges: [{ at, by, byName?, from,
  to }]` (oldest first, at most 200). `POST /api/aois` takes an optional `type` (Wind when missing; 400 and nothing
  written when it cannot be read). `PATCH /api/aois/:id { type }` changes it (400 when unreadable; a change to the
  same type records nothing). Lists and `GET /api/aois/:id` always return `type`; an AOI without one reads as Wind,
  worked out when read and never written back.
- Rules in one pure module, `@webgis/geometry/aoiType` (`checkAoiType`, `readAoiType`, `sectionsForType`): Wind shows
  every section as before. Solar and Battery show Layout, Dwellings, Native vegetation, Cultural heritage, Available
  land, Grid, Topography, Regional context, Planning, Landowners, Next steps; they hide Wind, Brolga & wetlands,
  Birds & bats, Airports, Telecom and Turbines, and Topography drops its turbine views. A hybrid shows the sections
  of each of its kinds (with wind, the free land stays in Turbines). "Available land" uses the wind land rules with
  the note "Solar rules coming — currently using wind rules." Placeholders for later solar-only sections (sunshine,
  solar land rules) are comments in `SECTIONS_BY_KIND`.

### Version file

```json
{ "schema": 1, "aoiId": "…", "variationId": "…", "version": 3, "basedOn": 2,
  "savedAt": "…", "savedBy": "ari", "label": "Layout edit",
  "dataVersions": { "properties": "vicmap-property-2026-11-19" },
  "settings": { "gapJoinM": 30, "setbacks": { "internalM": 1000, "externalM": 1500, "shedM": 0 } },
  "pieces": [ … ],
  "dwellings": [], "constraints": [],
  "derived": { "by": "geometry@1", "boundary": { "type": "MultiPolygon", "coordinates": [] },
               "areaHa": 7071.2, "propertyCount": 31, "hasOtherLand": false },
  "carried": { "legacyFile": "legacy/….json", "sections": ["dwellings", "turbines", "constraints"] } }
```

`derived.by` is `"geometry@<n>"` when computed by `app/geometry`, or `"migrated-legacy"` when the
boundary is the old app's saved boundary (made valid, otherwise unchanged). `carried` lists parts of the
old payload not yet converted; later slices convert them from the legacy file.

### Land pieces (`pieces[]`, ordered)

| kind | fields | notes |
|---|---|---|
| `property` | `pfi` | whole Vicmap property; geometry comes from the land index |
| `shape` | `id`, `geometry`, `origin`, `pfi?`, `note?` | geometry stored in the file. `origin`: `drawn`, `legacy-property` (old saved property shape not reproducible from the index, keeps its `pfi`), `legacy-residual` (old boundary land not explained by listed properties) |
| `parcel` | `parcelPfi`, `parentPfi?` | later slice |
| `property-less-parcels` | `pfi`, `excludedParcelPfis[]` | later slice |
| `split` | `pfi`, `line`, `keep`, `note?` | a property cut along `line` (lon/lat polyline, 2+ points, both ends outside the property); `keep` is a lon/lat point inside the kept side. See "Draw, split, other land (as built)" |
| `source` | `layerId`, `featureId` | later slice |

Unknown kinds must be preserved untouched when a version is re-saved.

## Land index

SQLite file built offline by `tools/build_land_index.py`, read by the server with Node's built-in
`node:sqlite` (no native add-ons).

`properties(pfi TEXT PRIMARY KEY, wkb BLOB, area_ha REAL, propnum TEXT, lga TEXT, minx, miny, maxx, maxy)`
— `wkb` is plain ISO WKB, lon/lat, full source precision. `meta(key, value)` holds
`properties_version` (e.g. `interim-10ha-2026-11-19`, later `vicmap-property-<date>`), source and counts.
Built first from the interim ≥10 ha source; rebuilt from the full Vicmap Property download when it exists.

## API (local server, JSON)

| Method and path | Purpose |
|---|---|
| `GET /api/me` | `{ user, name, readable }`: the operating-system account name, the name this computer's person gave (null until "What's your name?" is answered) and the login in readable form (7 Dec 2026) |
| `PUT /api/me` | `{ name }`: saves the name in `<localDataDir>/me.json` and `<People>/<login>.json` (see "Owners and people") |
| `GET /api/people` | `{ people: [{ login, name }] }`: everyone who has given their name |
| `GET /api/aois?all=1` | every state's AOIs, each with `state` (private states' only for requests from this computer) |
| `GET /api/aois` | every AOI (abandoned included, flagged): identity, variations (id, name, latest version number, binned), and for the active variation its latest `derived` (boundary, areaHa, propertyCount, hasOtherLand) |
| `GET /api/aois/:id` | identity + variations + each variation's version list (version, savedAt, savedBy, label) |
| `GET /api/aois/:id/variations/:vid/versions/:n` | one version file (`latest` allowed for `:n`) |
| `PATCH /api/aois/:id` | `{ name?, activeVariationId?, color? }` |
| `POST /api/aois/:id/abandon`, `POST /api/aois/:id/restore` | recoverable; recorded with who/when |
| `PATCH /api/aois/:id/variations/:vid` | `{ name?, binned? }` |
| `GET /api/land/properties?ids=a,b,c` | GeoJSON FeatureCollection of authoritative geometries from the land index; unknown ids listed in `missing` |
| `GET /api/land/meta` | land index versions |
| `POST /api/aois` | create: `{ name, pieces, settings }` → server computes `derived`, writes version 1 of a first variation |
| `POST /api/aois/:id/variations` | `{ name, pieces, settings, basedOn: { variationId, version } }` → new variation, version 1 |
| `POST /api/aois/:id/variations/:vid/versions` | `{ basedOn, label, pieces, settings }` → `201`, or `409 { latest }` if `basedOn` is not the latest |
| `GET/PUT/DELETE /api/draft` | the one local draft |

The three create/save `POST`s arrive with the geometry module (phase 2). Phase 1 is read, rename,
abandon/restore and the land endpoints.

Errors: `{ error: { code, message } }` with a plain-English message the panel can show as-is.

## Phase 2 contract: geometry module, saving, drafts (added 19 Nov 2026)

### `app/geometry` (workspace package `@webgis/geometry`)

Pure TypeScript, no DOM and no Node APIs, so the browser preview and the server's saved result run the
same code. Input and output are lon/lat GeoJSON; all maths is done in EPSG:7855.

```ts
export const GEOMETRY_VERSION = 1;                       // derived.by = `geometry@${GEOMETRY_VERSION}`
export interface LandPiece {
  key: string;                                           // stable within a layout: the pfi, or the shape id
  geometry: Polygon | MultiPolygon;                      // never modified (rule 9)
  propertyPfi?: string;                                  // set when the piece is (part of) a Vicmap property
  whole: boolean;                                        // true only for a whole property from the land index
}
export interface LayoutSettings { gapJoinM: number }
export interface Derived {
  boundary: MultiPolygon | null;                         // land plus bridges, valid, no seams/slivers/holes < 1 m2
  bridges: MultiPolygon | null;                          // the gap-join strips on their own
  areaHa: number;                                        // of `boundary`, EPSG:7855
  propertyCount: number;                                 // distinct propertyPfi
  hasOtherLand: boolean;                                 // any piece with whole === false
}
export function deriveLayout(pieces: LandPiece[], settings: LayoutSettings): Derived;
/** Same answers as deriveLayout, but keeps per-piece work so one click costs little. */
export class LayoutSession {
  constructor(settings: LayoutSettings);
  set(pieces: LandPiece[]): Derived;
  add(piece: LandPiece): Derived;
  remove(key: string): Derived;
}
export function areaHa(geometry: Polygon | MultiPolygon): number;
```

Rules it must pass as tests: spec 02 "Rules the geometry must always obey" 1-9, and defects 1, 2, 6, 11, 12.
The result depends only on the set of pieces and the settings, never on the order of clicks.
Bridges join two *different* pieces whose gap is `gapJoinM` or less; a notch or hole of a single piece
is never filled. `gapJoinM: 0` means no bridging.

### Saving

- The browser sends chosen pieces and settings; **the server computes `derived`** with `@webgis/geometry`
  after resolving each `property` piece from the land index. A pfi missing from the index is refused
  (`422`, code `unknown-property`, listing the ids) rather than saved without its land.
- A new version copies `carried` and unknown fields from the version it is based on. `settings.gapJoinM`
  stays whatever the AOI already uses (30 for new AOIs) unless the person changes it.
- "Save as new variation" = `POST /api/aois/:id/variations`; "Replace current" = a new version of the
  same variation (`POST …/versions`), never an overwrite. `409 { latest }` when `basedOn` is stale.
- A migrated AOI's first edit moves it from the old app's boundary (`migrated-legacy`) to a computed one.
  The editor shows the area before and after, so any difference is seen before saving.
- New AOIs: `number` is read from the name when it has one ("AOI 19" -> 19); the colour is chosen by the
  server the same way the migration chose colours; `createdBy`/`savedBy` is the `/api/me` user.

### Draft (`<localDataDir>/draft.json`, `GET/PUT/DELETE /api/draft`)

```json
{ "schema": 1, "mode": "create | edit", "name": "AOI 19",
  "aoiId": null, "variationId": null, "basedOn": null,
  "settings": { "gapJoinM": 30 }, "pieces": [], "undo": [], "updatedAt": "..." }
```

One draft at a time. It is written as the person works and survives a reload or crash; opening the app
with a draft resumes it. Finish (saved) and Cancel delete it.

## Phase 2 as built (geometry and saving worker, 19 Nov 2026)

What was built to the contract above, and where it differs. All outputs remain preliminary prospecting information.

### `@webgis/geometry` (`app/geometry/src/index.ts`)

- Exports the contract API unchanged, plus the types `Position`, `Polygon`, `MultiPolygon`, `RepairNote`.
- **Addition:** `Derived.repaired: { key, areaChangeM2 }[]` lists pieces whose own geometry was invalid
  (self-crossing rings, overlapping multipolygon parts) and was repaired on a copy (even-odd fill), with
  the area change, so the editor can show it before saving (rule 4). Repairs under 0.01 m² are not listed.
- Libraries: `clipper-lib` 6.4.2 (Angus Johnson's Clipper; exact integer union/difference/offset) and
  `proj4`. Each piece's working copy is on a **1 mm grid** in EPSG:7855; the source geometry passed in is
  never changed. jsts is used only by the server (validity check) and the tests. A first version on jsts
  overlay was 10-100× too slow on cadastral shared edges, and a Clipper2 TypeScript port produced
  self-crossing output, so both were dropped.
- Boundary = union of all pieces and pair bridges. Bridge(A, B) = close(A∪B) − close(A) − close(B) − A − B
  with close = round-joined offset +r then −r, r = gapJoinM/2, arcs within 0.2 m of a true circle; only for
  pairs whose boxes are within gapJoinM, and computed only in the window where both pieces are within
  gapJoinM of each other. Each piece is dilated and closed once and reused for all its pairs.
- Consequences of closing that the owner should know (tested, documented):
  - A bridged strip has slightly concave, rounded ends (a 20 m road gap between two 100 m frontages gives
    about 1,890 m² rather than 2,000 m²); a gap very close to the limit gives a lens-shaped strip.
  - Two pieces that only face each other **corner to corner** are not joined, even under 30 m.
  - Where two pieces touch (share an edge or a point), the rounded fillet closing would put into the inside
    corner they form is **not** kept (it is a real corner of a hole or notch, rule 6); a bridge fragment is
    dropped when all of it lies within r of where the pieces touch.
  - Bridges are pairwise: a void bounded by three or more pieces is filled only as far as some pair's
    closing reaches.
- Clean-up (rule 8): holes and parts under 1 m², or narrower than 10 cm everywhere, are removed. Output
  rings are made OGC-valid by threading any edge that passes within 1.5 mm of another vertex through that
  vertex and splitting self-touching rings (rounding to the grid otherwise leaves sub-millimetre twists).
  Open cracks between pieces narrower than 10 cm are **not** filled when gapJoinM is 0.
- Results depend only on the set of pieces and settings (pieces and pairs are processed in key order);
  `LayoutSession` caches prepared pieces, per-pair strips and per-4-km-tile land unions and gives
  byte-identical results to `deriveLayout`. Remove-then-add returns exactly the earlier result.

### Saving (`app/server/src/layoutSaving.ts`, `layoutInput.ts`)

- `POST /api/aois` → `201 { id, variationId, version: 1, aoi, derived }`.
  `POST /api/aois/:id/variations` → `201 { id, variationId, version: 1, derived }`.
  `POST …/versions` → `201 { id, variationId, version, derived }`.
- `409` bodies: `{ error: { code, message }, latest: { version, savedAt, savedBy, label } }`; codes `stale`
  (basedOn not the latest, or another save took that number first), `abandoned`, `binned`.
  `422`: `{ error: { code: "unknown-property", message, ids } }`.
- `derived` in a version file: `by`, `boundary`, `areaHa`, `propertyCount`, `hasOtherLand`, plus
  **`bridges`** (the gap-join strips), `repaired` (when any) and `piecesNotIncluded` (count of pieces of
  kinds this version cannot turn into land yet; they are kept in `pieces` untouched and make
  `hasOtherLand` true). The boundary is checked for OGC validity with jsts before writing.
- A new variation's version 1 has `basedOn: null` and **`from: { variationId, version }`** (the version it
  started from), copies that version's `carried` and unknown fields, and **becomes the active variation**.
- New AOI: first variation is named after the AOI; label of version 1 is "Created" unless sent; settings
  default to `{ gapJoinM: 30, setbacks: { internalM: 1000, externalM: 1500, shedM: 0 } }`. Save bodies may
  be up to 50 MB.
- `PUT /api/draft` now checks the contract draft shape (`mode` create|edit, ids, settings, pieces) and
  stamps `updatedAt`; unknown fields are kept.
- Evidence on the migrated AOIs: `docs/data/geometry-check.md` (kept on this computer only, not in git) (`node app/server/scripts/geometryCheck.ts`).

## Draw, split and other land (as built, 20 Nov 2026)

Spec 02 features 2 (Draw an area), 3 (Draw extra land), 4 and 6 (Split property), and removing "other land".
All outputs remain preliminary prospecting information.

### Stored pieces

- **Drawn area**: `{ kind: "shape", id: "drawn-<10 hex>", origin: "drawn", geometry: Polygon }`, one closed
  anticlockwise ring. Checked in the browser and again by the server (`checkDrawnGeometry`): no self-crossing
  ring, at least 100 m². The five drawn shapes already in the migrated store pass these checks.
- **Split property**: `{ kind: "split", pfi, line: [[lon, lat], ...], keep: [lon, lat] }`.
  - The property's geometry always comes from the land index; the source geometry is never changed.
  - **Kept side = the side of the line that `keep` lies on**, where a point's side is the side of the line's
    nearest point (corner rule: the sum of both segments' left normals). This does not depend on which way the
    line was drawn, where the person clicked, or the order of parts in the property's geometry, and it never
    "loses" the side when reloaded. A part of a multi-part property that the line does not touch goes with the
    side it faces.
  - `keep` is not the click position: when a side is chosen, the app stores a point well inside that side (the
    middle of its widest span), returned by `splitProperty`.
  - Validation (server, `layoutInput.ts`): pfi valid and not also present as a whole property (same "twice"
    rule), 2 to 2,000 line points inside Victoria, line does not cross itself, `keep` a lon/lat pair. A cut that
    cannot be made when saving (line misses the property, ends inside it, ...) is refused with
    `422 { error: { code: "bad-split", message, problems } }`.
  - It counts as that property (`propertyPfi = pfi`, `whole: false`), so the count stays and shows `*`.
- Piece keys (undo, preview cache, `LandPiece.key`): whole property = pfi; shape = id; split =
  `split:<pfi>:<fnv1a of JSON [line, keep]>` (`splitPieceKey`, the same in the browser and on the server).

### `@webgis/geometry` additions

- `splitProperty(geometry, line) -> { left, right, propertyHa }`, each side `{ geometry: MultiPolygon, areaHa,
  point }`; throws `SplitError` (`problem`: short-line, line-crosses-itself, ends-inside, misses, one-side,
  keep-on-line) with a plain message.
- `splitKeptSide(geometry, line, keep) -> MultiPolygon`, `splitLandPiece(property, { pfi, line, keep }) -> LandPiece`
  (used by the server's `resolvePieces` and by the preview worker).
- How the cut is made (1 mm grid, Clipper): a 1 cm strip along the line separates the property into pieces;
  each piece takes the side of the line it touches (a piece touching both sides means the line stops inside
  the property or in a hole: refused); the strip's own land is given back (left half to the left side), so
  left + right = the property. On synthetic properties the two sides add up to the property within 0.01 m².
  **On real Vicmap properties the sum can differ from the property by up to about 0.6 m²** (7 of 11 sampled
  properties were over 0.05 m², the largest 0.61 m² on 214 ha): the existing 1 mm clean-up (threading near-touching vertices on km-long edges, dropping
  sub-1 m² slivers) moves that much. The saved and previewed areas are still identical to each other (same code).
- `@webgis/geometry/drawing` (no dependencies, safe on the browser's main thread): `checkDrawnArea`,
  `checkDrawnGeometry`, `checkSplitLine`, `drawnPolygon`, `approxAreaM2` (local approximation scaled to MGA
  zone 55, for the running area and the "other land" rows; within about 0.06 % of the saved figure),
  `splitPieceKey`.

### Editor

- One selection model: `editor.tool` is `select` (property clicks), `draw` or `split`; while drawing or
  splitting, map clicks never add or remove properties. Draft operations (`draft.ts`): `addPiece`,
  `removePiece`, `splitPropertyIn` (replaces the whole property in place) — each one undo step; `undo` now
  removes added pieces of any kind. Clicking a split property removes it like any other property.
- Drawing: click corners; double-click, Enter or clicking the first corner finishes; Backspace (or Ctrl+Z)
  takes back the last point; Escape cancels. A rubber band and the running area follow the mouse. The
  in-progress shape or line is not saved in the draft (a reload loses only the points not yet finished).
- Split: Split property -> click a whole property in the layout -> draw the line (double-click / Enter) -> both
  sides are previewed in orange and blue with their areas -> click a side (map or panel button). Escape /
  Cancel split leaves the draft unchanged. The cut runs in the preview worker; on reload or reopen each split's
  kept side is worked out again in the worker from `line` and `keep`.
- "Other land" rows: every shape without a pfi (`legacy-residual`, `drawn`), with its approximate area; hover
  highlights it on the map; Remove (or clicking it on the map where no property is under the mouse) removes
  it; Undo brings it back.

## Dwellings contract (manager, 20 Nov 2026)

Spec: `docs/spec/02-aoi-layout-dwellings.md` features 11-15 and rules 14-15. Built 20 Nov 2026: see
"Dwellings (as built, 20 Nov 2026)" below.

### Candidates (reference data, read only)

- The old app's `dwelling_source` was layer 382, the **building cluster centres** (126,621 points, fields
  `cluster_id, count_150m, component_n, other_n, dwelling, max_span_m, class`), not the raw building points.
  Source: `1 Prospecting/Layers/building_cluster_results__c14b9ff2.gpkg`, layer `cluster_centres` (EPSG:7854).
  Follow the old app for which of these count as candidates (check its code, read only) and write the rule here.
- `tools/build_dwelling_index.py` builds `<data>/index/dwellings.sqlite` (config key `dwellingIndexPath`):
  one row per candidate with a stable `id` (the `cluster_id`), lon/lat in GDA2020, the fields the app shows,
  a spatial lookup, and a `meta` table like the land index (`dwellings_version`, count, source, built_at).
- `GET /api/dwelling-candidates?bbox=minLon,minLat,maxLon,maxLat` -> `{ version, candidates: [...] }`.
  The bbox is limited in size (reject with 400 beyond it); the response is compact. No candidate is copied
  into an AOI until the user touches it.

### Stored in a version file

```json
"settings": { "gapJoinM": 30, "setbacks": { "internalM": 1000, "externalM": 1500, "shedM": 0 } },
"dataVersions": { "properties": "…", "dwellings": "building-clusters-…" },
"dwellings": [
  { "id": "dw-…", "candidateId": "<cluster_id>" , "lon": 143.1, "lat": -38.1,
    "class": "residential", "custom": false, "setbackM": null,
    "note": "", "by": "ari", "at": "2026-11-20T01:00:00Z" } ]
```

- `dwellings[]` holds **only touched records**: classified, moved, added by hand, or given their own setback.
  `candidateId` is `null` for a dwelling added by hand. `lon/lat` is always the record's current position.
- `class`: `unverified` (moved but not classified), `residential`, `not-exist`, `shed`, `other`.
  `custom: true` means residential with its own `setbackM` (the C key). `other` also has its own `setbackM`;
  `null` means "use the default for where it sits".
- **Never stored:** internal/external, distance to the boundary, circles. They are derived (rule 14).

### Derived (pure functions in `@webgis/geometry`, used by the browser and the server alike)

- Effective dwellings = candidates within the search distance (2,000 m) of the boundary, with a record
  replacing its candidate (matched by `candidateId`), plus hand-added records within that distance.
  A record outside the distance is kept in the file but not shown.
- `internal` if and only if the point lies inside the current boundary; otherwise `external`.
- Setback radius: `not-exist` none; `shed` `shedM`; `custom`/`other` own `setbackM` when set; otherwise
  `internalM` or `externalM` by location. Circles must look smooth at every zoom.
- Distances and containment are worked out in EPSG:7855, like everything else.

### Saving

- `POST /api/aois/:id/variations/:vid/dwellings` body `{ basedOn, dwellings: [...], setbacks?: {...}, label }`
  -> 201 `{ version }`. It writes a new version that copies everything else (pieces, derived, carried, unknown
  fields) from `basedOn`. Same 409 answer as layout saving when `basedOn` is not the latest. Labels:
  "Verify dwellings", "Setbacks". Validate every record (class, finite coordinates inside Victoria's extent,
  setback 0 to 20,000 m, unique ids) and answer 422 with the offending ids.
- Layout saves (`…/versions`) keep `dwellings` and `settings.setbacks` unchanged.
- Verify saves in the background: about 5 s after the last change and when leaving Verify. The map updates
  first; if the save fails the change is rolled back with a message. One version per batch, not per key press.
- Every record carries who and when (`by`, `at`, set by the server from the signed-in name).

### Migration (old app -> records)

- `tools/migrate_aois.py` converts each old layout's dwellings into `dwellings[]` for the matching versions
  and its `inside/outside/shed_setback_m` into `settings.setbacks`, then drops `"dwellings"` from
  `carried.sections`. Only **touched** old records are converted: status other than `unverified`,
  `manually_added`, `custom_setback`, an own setback, a `reviewed_at`, or a position that differs from its
  candidate. Across the 17 migrated AOIs that is about a dozen records out of 3,678; the rest are plain
  candidates and come from the index. Decide from the old app's code which old notes are the user's and which
  were generated; notes are private and are never printed, logged or put in reports.
- Old statuses: `residential_dwelling` -> `residential`, `does_not_exist` -> `not-exist`,
  `shed_storage` -> `shed`, `other` -> `other`.
- As before, `--force` replaces only migrated AOIs the new app has not written to.

## Dwellings (as built, 20 Nov 2026)

Built to the contract above except where noted. All outputs remain preliminary prospecting information.

### Candidates
- **Rule taken from the old app** (`runtime/layout_engine.py` `import_dwellings`, `layout_edit_commit._new_candidates`,
  `sources.collection`): every cluster centre of layer 382 within `dwelling_search_m` (2,000 m) of the boundary was
  imported, with no filter on `dwelling` or `class` (old records include both `dwelling` 0 and 1). The new index
  therefore holds all 126,621 centres (45,570 "dwelling candidate", 81,051 "small building cluster").
- `tools/build_dwelling_index.py` -> `index/dwellings.sqlite`: `candidates(id = cluster_id, lon, lat, dwelling,
  class, count_150m, component_n, other_n, max_span_m)`, index on `(lat, lon)` (the spatial lookup), `meta`
  (`dwellings_version` = `building-clusters-<source file date>`, currently `building-clusters-2026-09-11`).
  Reprojected EPSG:7854 -> 7844, 7 decimals. About 30 s; written to a temp file then renamed; `--force` to replace.
- `GET /api/dwelling-candidates?bbox=w,s,e,n` -> `{ version, candidates: [{ id, lon, lat, dwelling }] }`.
  400 for a malformed box or one larger than 1° × 1°; 503 `no-dwelling-index` when `dwellingIndexPath` is not
  set or the file is missing (the server still starts; `/api/health` reports `dwellingIndex`).
  The browser asks by 0.1° cells (cached for the session), for the boundary's box grown by 0.035°.

### Stored model after the section rethink (20 Nov 2026; overrides the class list in the contract above)
- `class`: `unverified` | `house` | `not-house`. Unchecked buildings count as houses (the setback applies).
- Optional `exception` on a house: `{ use: inside | nearby | own, m (own only, 0-20,000), reason: agreement |
  involved | other, note }`. Optional record `note` (for example why it is not a house). `custom`, record
  `setbackM` and `settings.setbacks.shedM` are retired; new saves write only `{ internalM, externalM }`.
- **Reading older files:** `normaliseRecord` / `normaliseDwellings` in `@webgis/geometry/dwellings`, used by the
  browser on load and by the server before it compares or copies records. `residential` -> house (`custom` with
  a setback -> exception own/other, including 0 m); `shed` / `not-exist` -> not-house (empty note -> "Shed" /
  "Nothing there"); `other` with setback > 0 -> house + exception own/other; `other` with 0 m -> not-house;
  `other` with none -> house. Every new version (dwelling or layout save) is written in the new form.
- Migration writes the new form too (`normalise_record` in `tools/aoi_migration_dwellings.py`, same mapping).

### Rules (`@webgis/geometry/dwellings`, proj4 only, safe on the main thread and in the worker)
- `dwellingPoints` (records replace their candidate by `candidateId`), `BoundaryIndex` (EPSG:7855 strip index for
  even-odd containment, 500 m grid for distances; `reaches(lon, lat, d)`), `placePoints`, `effectiveDwellings`,
  `setbackRadius`, `circleRing` (true circle in EPSG:7855, 64 to 512 segments so the chord stays within 0.25 m of
  the arc), `distanceM`.
- Radius: not-house none; exception inside -> internalM, nearby -> externalM, own -> m; otherwise by where it sits.
- `canAffect` (AOI view and check queue): inside, or its circle reaches the boundary. The preview worker does not
  work it out (left true there).
- Point key on the map and in selections = `candidateId`, or the record id for a dwelling added by hand.

### Saving
- `POST …/dwellings` as contracted; labels "Check dwellings" and "Setbacks". 422 codes `bad-dwellings` (with
  `ids`) and `bad-setbacks` (with the field names). Checks: class in the new list; an exception only on a house,
  valid use, `m` 0-20,000 for own only, valid reason; notes ≤ 1,000 characters; unique ids and candidate ids;
  Victoria box lon 140.8 to 150.2, lat −39.3 to −33.8. The server sets `by`/`at` only on records that are new or
  changed (older stored records are normalised before comparing); unchanged ones keep their stamp.
- Layout saves (`…/versions`, new variations) copy `dwellings` (normalised) and force `settings.setbacks` to the
  base version's.

### Migration (`tools/aoi_migration_dwellings.py`, called by `migrate_aois.py`; needs `--dwelling-index`)
- Touched = status not `unverified`, `manually_added`, `custom_setback`, `buffer_override_m` > 0,
  `other_setback_m` set, `reviewed_at`, or (layer-382 points only) moved more than 0.5 m from its candidate.
  `buffer_override_m` is 0 on every untouched record (the old app writes 0 on import), so it is not a decision.
- Old points from other per-AOI dwelling layers (`s14`, `s98`, `s138`, `s157`, `s170`, `s201`, `s226`, `s287`,
  `s291`, `s324`, `s328`, `s374`; 2,024 of the 3,678 old records) are matched to the index by id only within
  50 m; untouched ones are not copied (manager's decision, 20 Nov).
- **Notes rule:** the old app created every dwelling with `notes=''` and only a person editing a point could set
  one, so a note is kept only on layer-382 or app-added records. In the data the only non-empty notes (123, all
  one identical text) are on untouched `manual_*` points imported from per-AOI layers, so no note is carried.
- Records are written in the new form (above); Site D's old "Other, 0 m" becomes not-house. The old shed
  setback is no longer written to `settings.setbacks`.
- The same candidate touched twice in one layout (imported from two old layers): the later `reviewed_at` wins.

### Browser
- AOI view: a grid of section tiles, 3 per row, under the header (the owner's choice, like the old app): 16 tiles
  in the old app's order; Layout and Dwellings work and toggle (several can be on the map, a tick shows which);
  the others are greyed with "Not built yet". **One section's controls at a time:** the tile switched on last is
  shown in full; other sections that are on shrink to a one-line header that brings them forward. Switching never
  moves the map. Layout off hides the land fills but keeps the boundary; Layout shows dwelling points, no circles.
- Dwellings section: headline "27 inside · 35 nearby (23 can affect the site) · 61 not checked yet" (the bracket
  only when some nearby houses cannot reach the AOI); "Setbacks: 1,000 m inside · 1,500 m nearby — change"
  (change shows two boxes that apply by themselves on Enter, on leaving the box, or 0.7 s after typing stops);
  main button **Check dwellings**; Undo (button and Ctrl+Z); "Exceptions (n)" with one row per house (click goes
  to it and opens its card, × removes the exception); "n marked not a house". No Save or Discard buttons.
- **Legend is the only show/hide control** for dwellings: "This AOI" rows Houses inside / inside, checked /
  nearby / nearby, checked / Not a house / Setback circles, inside / nearby each have a switch; hidden rows stay
  listed in grey. Only these AOI rows have switches; catalogue legend rows are unchanged.
- **Check mode** (Check dwellings; Done or Escape leaves and returns to the view it had): a queue of unchecked
  buildings (can affect the site first, then "dwelling candidate" before "small building cluster", nearest-
  neighbour path from the map centre). The map glides (0.3 s) to each at zoom 17 with a blue ring; the panel says
  "Building 3 of 61 not checked" with House (H), Not a house (N), Skip (Space; skipped ones come round again
  last), Back (←). Holding Shift and dragging over empty map draws a selection box; H or N then applies to
  all. Click a point: it becomes the current one. Drag a point: moves it. Double-click empty map: a house added by
  hand (checked). Delete removes a point added by hand (also "Remove point" on its card). The map pans with a plain drag and zooms with the wheel as usual (changed by the manager after the worker's
  build, which used right-button panning; map keyboard panning is off while checking, because ← is Back). Keys never fire while typing in a box.
- **Card** (Dwellings section on, in or out of check mode): clicking a dwelling opens a card beside it instead of
  the details box: "House, checked by <name> on 20 Nov" / "Not checked yet" / "Not a house — Shed", House / Not a
  house buttons, an optional note box for not-a-house, and "Different setback for this house…" (inside distance,
  nearby distance, its own distance; reason; note; Back to the default). Changes apply at once and save themselves.
- Saving: optimistic, about 5 s after the last change and on leaving check mode; a failed save rolls back with a
  message; a 409 reloads the AOI. Undo takes back the last change of the session, also after it was saved (the
  earlier state is saved as a new version).
- Colours: inside purple `#a98be8` / checked `#6a3fd1`, nearby orange `#ffa94d` / checked `#f76707`, not a house
  grey; selection ring yellow, current building ring blue.
- Edit layout: the preview worker labels the points after every outline update; "Houses (N inside, M nearby)",
  "Setback circles, inside", "Setback circles, nearby" beside the 1 km reference buffers.
- Console helpers: `__webgisVerifyTimings()` (key to map data, key to frame, key to the map arriving at the next
  building), `__webgisDwellingScreen(key)` (a dwelling's screen position, for testing).
- Not done: available land is not marked stale (constraints are a later slice).

## Turbines and available land contract (manager, 20 Nov 2026)

Design: `docs/spec/05-section-rethink.md` (Turbines, and rules 2, 3, 5, 7) and `docs/decisions.md` "Section
rethink". Algorithm and defaults: `docs/spec/03-turbines-wind-environment.md` "Turbine layout algorithm".
Where they disagree, spec 05 wins. Nothing here is built yet; the worker adds an "as built" section.

### Land rules (what cuts the land)

Available land = the AOI boundary minus every rule that is on. Rules and defaults:

| key | what | default | source |
|---|---|---|---|
| `dwellings` | setback circles of every house (from the Dwellings rules; no distance of its own) | on | derived |
| `wetlands` | wetlands of international / national / state significance | on, 50 m | old layers 409-411 |
| `watercourses` | watercourses | on, 100 m | old layer 431 |
| `transmission` | existing transmission lines | on, 300 m | old layer 448 |
| `roads` | roads | on, 200 m | old layer 430 (check what the old app buffered) |
| `airports` | circles centred on each airport (the same centres the 5 km display layer uses) | on, 5,600 m (5.6 km since 30 Nov 2026; was 5,000 m) | old layers 384/387 |
| `keepOuts` | keep-out areas drawn in this AOI | on | stored in the version |
| `terrain` | steep ground (over `slopePct`, default 20 %) or valleys (`valleyM`, default 10 m, below the ground 250 m around) | off | ground elevations (DEM-H) |

- Rule source shapes come from a local index built offline (`tools/build_land_rules_index.py` ->
  `<data>/index/land-rules.sqlite`, config key `landRulesIndexPath`), served by bbox
  (`GET /api/land-rules/:key?bbox=…`), never from map tiles. The server must start without the index.
- All geometry (buffers, union, difference, point tests) is pure code in `@webgis/geometry`, in EPSG:7855, and
  runs in the browser's worker so the land updates by itself when the boundary, dwellings, a rule or a keep-out
  changes. Each rule's exclusion shape is cached separately so one change does not recompute the others.
- Kept per rule for "why can't I put one here": which rule(s) cover a point, in words.
- Published Brolga areas and the optional reference sections are later slices; the old settings for them stay
  in `carried`.

### Stored in a version file

```json
"settings": {
  "turbine": { "model": "Generic 6.8 MW", "ratingMw": 6.8, "rotorM": 175, "hubM": 150,
               "spacing": null, "minM": 300 },
  "wind": { "fromDeg": 225, "source": "default" },
  "rules": { "wetlands": { "on": true, "m": 50 }, "watercourses": { "on": true, "m": 100 },
             "transmission": { "on": true, "m": 300 }, "roads": { "on": true, "m": 200 },
             "airports": { "on": true, "m": 5000 }, "dwellings": { "on": true }, "keepOuts": { "on": true } } },
"turbines": [ { "id": "T001", "lon": 143.1, "lat": -38.1, "kept": false, "by": "ari", "at": "…" } ],
"keepOuts": [ { "id": "ko-…", "geometry": { "type": "Polygon", "coordinates": [] }, "note": "" } ]
```

- `spacing: null` means 8 rotor diameters along the wind and 3 across; otherwise `{ "alongM", "acrossM" }`.
- `kept: true` = placed or moved by hand; it stays exactly where it is when the land is filled again.
  This replaces locked / manual. Every turbine uses the AOI's turbine model (no per-turbine rating).
- `wind.source`: `default`, `manual`, `legacy` (from the old app), later `gwa`. The Wind section will own it.
- Never stored: available land, exclusion shapes, problems, spacing ellipses. All derived.

### Generation and problems (pure, in `@webgis/geometry`)

- The generator (spec 03 "How generation works"; rewritten 30 Nov 2026, `turbinePacking.ts`): rescale so the spacing
  ellipse is a circle, gather candidate sites (best regular grids, an even fine grid, the free land's edge and
  corners, sites touching kept turbines), fill, then a counted, seeded search of small moves that swaps one turbine
  for two wherever it can; the layout with the most turbines. Optional terrain screening (built 21 Nov 2026, see
  "Terrain screening (as built)" below).
  Deterministic for the same input. Runs in the worker with progress and cancel.
- Problems, recomputed by themselves: outside the AOI; in excluded land (naming the rule); closer than `minM` to
  another turbine; inside another turbine's spacing ellipse. Problem turbines are never removed or moved.
- New ids continue T001, T002, … skipping ids in use.

### Saving

- `POST /api/aois/:id/variations/:vid/turbines` body `{ basedOn, turbines, keepOuts, settings: { turbine?, wind?,
  rules? }, label }` -> 201 `{ version }`; copies everything else from `basedOn`; 409 and 422 as for dwellings.
  Labels: "Generate layout", "Edit turbines", "Land rules", "Turbine model".
- Layout and dwelling saves keep turbines, keep-outs and these settings unchanged.

### Migration

- `tools/migrate_aois.py`: each old layout's turbines -> `turbines[]` (`kept` = old `locked` or `manual_move`),
  centre pivots / no-go shapes -> `keepOuts[]`, `settings.turbine` (model, rating, rotor, hub, spacing if not
  linked, `wind_from_deg` -> `wind.fromDeg` with source `legacy`), old `constraints[]` -> `rules` for the keys
  above (on/off and distance). Unknown old constraints stay in `carried` and are listed in the report. Then
  `"turbines"` and `"constraints"` leave `carried.sections` where fully converted.

## Turbines and available land (as built, 20 Nov 2026)

Built to the contract above except where noted. Engine only: no screens yet. All outputs are preliminary prospecting
information.

### Land rules data
- `tools/build_land_rules_index.py` -> `<data>/index/land-rules.sqlite` (config key `landRulesIndexPath`; about 90 s,
  510 MB; `--force` to replace; written to a temp file and renamed). Table `features(key, id, kind, cx, cy, minx, miny,
  maxx, maxy, g)`: one row per source shape, or per piece of a shape larger than a 0.05° cell (cut at the cell lines;
  buffering the pieces gives exactly the buffer of the whole), `g` = GeoJSON text, lon/lat GDA2020, 6 decimals. Index
  on `(key, cx, cy)`; `meta` has `land_rules_version` (`land-rules-<build date>`), per-source paths, dates and counts.
- Sources (read only): wetlands 409/410/411 polygons; watercourses 431 (H and M hierarchy lines); transmission 448
  (all lines touching Victoria and its borders, any status); **roads 430 = named road centre-lines** (the old layer is
  called "Road 250m buffer" but holds 771,691 centre-lines; the old app buffered them by the rule distance, 200 m, so
  the new rule does the same); airports = the middle vertex of each runway in 384 (the same centres as the 5 km display
  layer) plus each airport point in 387; `brolgaGoldenPlains` = old local layer 10001
  (`03 Brolga Wetlands Editor\…\Golden Plains 2023 Brolga buffers.gpkg`, 3 polygons); `brolgaWillatook` = old local
  layers 10009-10011 (`16 Local Web Prospecting Workbench\…\Willatook_Brolga_Published_Setbacks_2026-11-10_v1\data\*.geojson`,
  50 polygons). The Brolga file paths were read from the old app's `sources` table (a copy).
- `GET /api/land-rules/:key?bbox=w,s,e,n` -> `{ version, key, features: [{ id, g }] }` (ids sorted; sent as stored
  text). 404 unknown key; 400 malformed box or larger than 1° × 1°, or over 200,000 rows / 60 MB; 503
  `no-land-rules-index` without the index (the server still starts; `/api/health` reports `landRulesIndex`).
  `GET /api/land-rules` -> `{ version, meta }`. Measured in-process (boundary box + rule distance + 50 m): the largest
  AOI 1.62 MB for all seven rules, slowest rule 26 ms; a mid-sized AOI 0.46 MB, slowest 9 ms.
  (`node app/server/scripts/landRulesCheck.ts`.)

### Rules (`@webgis/geometry/rules`, no dependencies)
- Keys `dwellings, wetlands, watercourses, transmission, roads, airports, keepOuts, terrain, brolgaGoldenPlains,
  brolgaWillatook`; `RULE_INFO` (name, has a distance, default, section that owns it, where its shapes come from);
  `defaultRules`, `normaliseRules` (every key present, unknown keys dropped, bad values -> default), `ruleLabel`.
- Brolga rules: polygons as drawn (no distance); Golden Plains 2023 **default on** (owner, 30 Nov 2026: a turbine
  constraint that applies by default, like the flocking areas, but still switchable), Willatook 2026 **default off**,
  flocking areas always on; listed in the roll-up only when on or when their shapes come within the AOI's reach. A
  saved on/off is kept; only a save without the setting takes the default.

### Available land (`@webgis/geometry/land`, Clipper, 1 cm grid in EPSG:7855)
- `LandSession.update(input)` / `deriveLand(input)`; input `{ boundary, rules, sources (per indexed rule),
  dwellingCircles, keepOuts }`. Each rule's exclusion = union(buffer(shapes, m)) ∩ boundary, cached per rule (key:
  boundary, distance, shapes); the final difference is cached on the set of rules that are on. Off rules cost a box test.
- Points and lines need a distance above 0 m; polygons at 0 m are used as drawn. House circles = the Dwellings rules'
  circles (houses with a radius). Arcs within 25 cm.
- Speed: lines are thinned (Douglas-Peucker, 0.5 m) before buffering and buffered in groups of 64; only source segments
  in 250 m cells within the rule distance of the boundary are used (exact). Parts and holes under 1 m² are dropped.
- Result: `available` (lon/lat MultiPolygon, made on first use), `availableHa`, `boundaryHa`, `rules[]` (`on, m, loaded,
  present, excludedHa, label`), `waitingFor`, `whyExcluded(lon, lat)` (rules covering a point in roll-up order;
  `outside` outside the AOI; for houses, the setback of the house the point is deepest inside), `isAvailable`,
  `exclusion(key)`, `availableIndex()`, `boundaryIndex()`, `fillableLand()` (for the generator: a point counts only when
  it and points 5 cm either side are available, inside the boundary and in no exclusion), `timing`.
- `ruleSourceBox(boundary, m)`: the box to ask the index for.
- Measured cold / one rule changed (roads 200 -> 250 m) / one house fewer, ms: Site K 335 / 78 / 47; Site C 543 / 116 /
  69; Site B 1,727 / 435 / 225; Site D with every rule on 2,116 / 1,043 / 184 (its saved settings have roads
  off: about 1.1 s). Wetland polygons and roads dominate. (`node app/server/scripts/landCheck.ts`.)

### Terrain screening (as built, 21 Nov 2026)
- Pure functions in `@webgis/geometry/terrain`: `terrainMeasures(grid)` (slope % from the ground 250 m N/S/E/W, height
  above the average of the eight neighbours), `terrainFlag`, `terrainWords` ("On a 24% slope; the limit is 20%"; "In a
  valley 14 m below the ground around it; the limit is 10 m"), `flaggedRects` (runs of flagged cells), `siteScorer`
  (65 % wind, 35 % terrain position). Grid: `{ id, x0, y0, step, cols, rows, z, wind? }` in EPSG:7855 metres.
- Rule `terrain` (`RULE_INFO.from = 'terrain'`; setting `{ on, slopePct, valleyM }`, ranges 1-100 % and 1-200 m;
  server validation in `turbineInput.ts`). `LandInput.terrain`: undefined = loading (the rule waits), null = no
  elevations on this computer (cuts nothing; the roll-up says "no elevations here"). Exclusion = union of the flagged
  cells' squares ∩ boundary, cached on (grid id, limits); `whyExcluded` gives the words for the cell under the point.
- `GenerateInput.siteScore` (optional): tie-break only, after the search (see docs/decisions.md): further moves that keep
  the count and do not lower the total score.
- Server: `POST /api/terrain/grid { boundary }` -> `{ id, x0, y0, step, cols, rows, z (base64 float32), wind | null,
  source }`, the AOI box + 500 m at 25 m (coarser above 1.5 million cells); 503 `no-elevation` without the file;
  `/api/capabilities.terrain`. The export samples the same grid when the rule is on.
- Web: Turbines > More > "Avoid steep ground and valleys" with the two numbers; the grid loads once per boundary while
  the rule is on (also after Undo); the worker passes the site score to the generator.
- Tools: `tools/download_dem.ts` (DEM-H tiles, `--probe`, `--dry-run`, `--source copernicus`), `tools/build_terrain.py`
  (any CRS in; `ground-elevation.values` + `.json`, `ground-slope.pmtiles` + `.build.json`; `--inputs`, `--out`).
- Checked 21 Nov on a scratch copy built from the six 25 m site clips (Site F over the VIC001 clip): rule on 213 ha
  at 20 %; at 6 % two generated turbines showed "This turbine is in excluded land: On a 9% slope; the limit is 6%." and
  refilling placed 57 instead of 60 with no problems; the Ground slope map drew from the scratch tiles.

### Turbines (`@webgis/geometry/turbines`, proj4 only; runs in a worker)
- Stored model as contracted; readers `normaliseTurbineModel`, `normaliseWind`, `normaliseTurbines`, `normaliseKeepOuts`,
  `normaliseTurbineSettings`. `spacingOf` (8D along / 3D across unless set; both at least `minM`, along at least across),
  `ellipseAngleDeg` ((90 − FROM) mod 180), `spacingEllipse`, `capacityMw`, `nextTurbineIds`.
- `findProblems(turbines, model, wind, land | null)`: `outside-aoi`, `excluded` (with the rules), `too-close` (< minM),
  `in-ellipse`, `duplicate-id`; spacing problems are listed for both turbines; plain messages.
- `generateSteps` / `generateLayout` (async: progress, `signal.aborted` cancel, yields every 30 ms) / `generateLayoutSync`:
  since 30 Nov 2026 the packing of `turbinePacking.ts` (`packSteps`: sites, pairs of sites too close together, first
  layout, 20,000 seeded moves; no imports at run time). `FillableLand.edges()` (the available land's edge lines, from
  `RingIndex.edges()`; `fillableLand()` gives them) feeds the edge and corner sites and lets empty country be skipped.
  `GenerateResult` carries `sites`, `moves` and `stoppedEarly` (the 20 s limit; the panel then says so);
  `GenerateInput.searchMoves` shortens the search for tests only. The worker posts progress at most about 12 times a
  second. The generator before that (regular grids, 30,000-site limit) is gone; its counts on the test shapes are kept in
  `app/geometry/test/packingFixtures.ts` and the packing must never place fewer. **Kept from before:** the generator
  works with an ellipse 3 cm larger each way, because positions saved to 7 decimals could otherwise pull a touching
  pair just inside each other's ellipse.
- (Before the 30 Nov 2026 rewrite.) Old saved vs new count, old layout's settings and rules on today's data (generation time): Site K 170 vs 147 (0.15 s;
  18 old turbines stand on land excluded today), Site J 82 vs 80 (0.13 s), Site D 122 vs 122 (0.28 s), Site H
  49 vs 52 (1 kept; 0.29 s). (`node app/server/scripts/turbineCheck.ts`.)

### Saving
- `POST /api/aois/:id/variations/:vid/turbines` `{ basedOn, turbines, keepOuts?, settings?: { turbine?, wind?, rules? },
  label? }` -> 201 `{ id, variationId, version, savedAt, savedBy, label, turbines, keepOuts, settings }`. `keepOuts`
  omitted = unchanged. Sent rules may name only the rules that change (laid over the base version's). New and changed
  turbines / keep-outs get `by` / `at`; unchanged ones keep theirs. `dataVersions.landRules` is recorded.
- 409 `stale` / `abandoned` / `binned` as for dwellings; 422 `bad-turbines` (ids 1-20 letters, digits, - or _, unique;
  position inside Victoria; `kept` boolean), `bad-keep-outs` (one closed polygon inside Victoria, not crossing itself, at
  least 100 m², note ≤ 1,000 characters), `bad-settings` (field names: model text ≤ 80; rating 0.01-100 MW; rotor and hub
  1-500 m; minM 300-20,000; spacing null or along ≥ across ≥ minM; wind 0-360° with a known source; known rule keys, `m`
  0-20,000 only on rules with a distance). At most 2,000 turbines and 500 keep-outs.
- Layout saves keep `turbines`, `keepOuts` and `settings.turbine / wind / rules` of the base version whatever is sent;
  dwelling saves copy them.

### Migration (`tools/aoi_migration_turbines.py`, called by `migrate_aois.py`)
- Turbines: every point; `kept` = `locked` or `manual_move`; old id kept when valid and unused, else the next free T###.
  One turbine in Site H has `manual_move` true, so it migrates as kept.
- Keep-outs: enabled no-go shapes (the three Site H centre pivots), note "Centre pivot"; old notes are never copied.
- Settings: model, rating, rotor, hub, minM; spacing `{ alongM: a_m, acrossM: b_m }` only when `spacing_linked` was off;
  wind `{ fromDeg: wind_from_deg, source: "legacy" }`. Rules from the old constraint rows (a missing row -> off, e.g.
  watercourses in Site H); `golden_plains_brolga_2023` / `willatook_published_brolga_2026` -> the Brolga rules'
  on/off; other keys stay in `carried`. `carried.sections` loses `turbines`, `no_go`, `constraints` and
  `wind-and-turbine-settings` when fully converted (the last stays where old wind data exists: GWA, NASA or a rose).

### Browser engine (`app/web/src/turbines/`, no components)
- `ruleSources.ts` (session cache per rule; refetch only when the box grows; boxes at least 1 km past the boundary),
  `turbineProtocol.ts` (worker messages and `createTurbineEngine`), `turbineWorker.ts`, `turbineClient.ts` (latest-wins
  land updates, problems, why, generate with progress and cancel), `turbineState.ts` (pure: `TurbineView`, `headline`,
  `machineLine`, `rollUp`, edits, `saveBody`), `turbineActions.ts` (store field `turbines`; follows the open AOI and the
  dwellings; background saving like dwellings: 5 s after the last change, at once after generating; Undo; 409 reload).
- The Dwellings section's effective dwellings drive the house circles when loaded, so a dwelling check updates the land
  by itself; otherwise the engine loads candidates itself.

## Turbines (screens, as built, 20 Nov 2026)

The screens on top of the engine above (`app/web/src/turbines/`: `TurbinesSection.tsx`, `turbineUi.ts`,
`turbineScreens.ts`, `turbineInteraction.ts`, `turbineMap.ts`, `turbineCardHost.ts`). Preliminary prospecting
information only.

- **Panel** (Turbines tile, one section's controls at a time): headline "49 turbines · 333 MW · 2 problems" (no
  problem words when there are none; "2 problems" is a link that walks through the problem turbines one at a time
  with Previous / Next: the map goes there, the card opens, the problems are listed in words); "Free land: 4,917 of
  15,577 ha" with "updating…" while the land is worked out; "Turbine: 6.8 MW · 175 m rotor · 150 m hub — change"
  (three boxes that apply on Enter, on leaving the box, or 0.7 s after typing stops). **More**: spacing along /
  across (setting either fixes the spacing by hand; "back to the rotor rule" clears it), minimum distance, and
  "Rows face wind from 225°" (small text: the Wind section will look after it). Main button **Generate layout**
  while there are no turbines (progress bar with the engine's step in words, Cancel); afterwards **Edit turbines**
  plus **Fill the free land again** (no confirmation; Undo brings the earlier layout back). Undo and the saving state
  sit beside them. **What limits the land**: the engine's roll-up rows: switch, name, distance (click to change it;
  saved by itself) or "set in Dwellings" for houses (a link that brings the Dwellings section forward), hectares
  taken. Rules owned by sections that are not built yet (wetlands, transmission, airports, Brolga areas) are set
  here for now.
- **Map** (only with Turbines on, no layout edit): turbines as blue dots (kept turbines with a dark ring, problem
  turbines with a red ring, selection yellow, the turbine whose card is open blue), free land soft green, excluded
  land grey (each rule's exclusion), keep-out areas pink, spacing ellipses amber outline. Dwelling points show
  (no circles) while Turbines is on, as in Layout.
- **Legend** ("This AOI"): Turbines, Free land, Excluded land (off at first), Keep-out areas, Spacing ellipses (off
  at first), each with a switch; "Kept when refilling (dark ring)" and "Turbine with a problem (red ring)" are listed
  without a switch when present. The switches last for the browser session.
- **Cards**: a turbine (id, "Kept when refilling — release" / "Keep when refilling", its problems in words,
  Remove); a keep-out area (Remove); "No turbine here:" with the rules from `whyExcluded` when land inside the AOI
  that is not free is clicked (free land and land outside the AOI do nothing; outside the AOI the map's usual
  details box answers).
- **Edit turbines** (same moves as checking dwellings): click selects and opens the card, Shift+click adds to the
  selection, Shift+drag over empty map selects with a box, a plain drag pans, drag a turbine to move it (it becomes
  kept), double-click empty land adds a kept turbine, Delete (or Backspace, or "Remove selected") removes the
  selection, Escape closes the card or leaves, Done leaves, Undo and Ctrl+Z. While a turbine is dragged its spacing
  ellipse and its neighbours' are drawn (one redraw per animation frame); the marker turns red when the spot is too
  close to a neighbour or inside its spacing (checked at once with `findProblems` on the neighbours only) or on
  excluded land (asked of the worker, one question at a time). **Draw a keep-out area**: click the corners,
  double-click or Enter finishes (checked with the Edit layout drawing checks: closed, not crossing itself, at least
  100 m²), Backspace takes back a corner, Escape cancels. Entering Edit turbines ends Checking dwellings and the other
  way round.
- **Fixed in the engine's browser side:** a save by one section (Dwellings or Turbines) made the other section reload
  its working copy from the new version, losing its unsaved changes, and its next save then failed with "someone
  else saved". Both now keep working on top of the newer version when it holds exactly what they were based on.
  Two saves sent at the very same moment can still clash (the second is rolled back with the usual message).
- Console helpers for testing: `__webgisTurbines()`, `__webgisTurbineScreen(id)`, `__webgisScreen(lon, lat)`.

## Turbine layouts (as built, 30 Nov 2026)

Owner: "Can you make it so that I can create an alternate wind turbine layout if I want?" and, asked how, "Saved layouts
to switch". Several named turbine layouts on the same land in one variation, one shown at a time. Preliminary
prospecting information only.

- **What belongs to a layout:** its name, its turbines (ids, kept flags, who/when) and its turbine model with spacing
  and minimum distance (`settings.turbine`). **Shared by the variation:** land rules, keep-out areas, the wind (they
  describe the land), and everything else in the version.
- **Stored** (`@webgis/geometry/turbineLayouts`): the shown (active) layout stays where turbines always were: the
  version's `turbines` and `settings.turbine`. So every reader of those (problems, legend, map, Topography and 3D, the
  KMZ, Airports' tip heights, exports, the land worker, older app builds on coworker computers) reads the active layout
  unchanged. The other layouts and the names sit in

  ```json
  "turbineLayouts": { "active": "layout-2",
                      "list": [ { "id": "layout-1", "name": "Layout A", "turbines": [ … ], "turbine": { … } },
                                { "id": "layout-2", "name": "Layout B" } ] }
  ```

  The active entry has only its id and name. Ids `layout-1`, `layout-2`, … (lowercase letters, digits, dashes, ≤ 40);
  names 1-40 characters, different from each other ignoring case; 1 to 12 layouts.
- **Old versions:** a version without `turbineLayouts` reads as one layout "Layout A" (`layout-1`) holding its
  turbines and model (`readLayouts`). Nothing is migrated; the new field is written with the first layout change.
  A broken list still gives the version's own turbines as a layout; bad entries are dropped, repeated names renamed.
- **Saving:** the ordinary turbine save, `POST …/turbines`, takes an optional `layouts: { active, list }` (the stored
  form). Sent only when a layout is added, renamed, deleted or switched to; omitted = the base version's list is
  carried over and the save edits the active layout. Every other entry needs its `turbines` (checked as turbines are)
  and a complete `turbine` model; 422 `bad-layouts` with the offending ids otherwise (400 for a wrong shape or more
  than 12). Who/when stay on turbines that were already in that layout unchanged, including when a layout moves in
  or out of the version's `turbines`. The response carries `turbineLayouts`. Layout, dwelling, wetland, Grid, wind,
  Airports and next-step saves carry `turbineLayouts` over unchanged; a new variation starts with its source's layouts.
- **Browser** (`turbineState.ts` `layouts`, `currentLayouts`, `layoutsKey`; `turbineActions` `newLayout`,
  `switchLayout`, `renameLayout`, `deleteLayout`): the working copy keeps the active layout's turbines and model in
  `turbines` / `settings.turbine` as before. A switch puts the shown layout's current turbines and model into the list
  and takes the other's out. Each of new / switch / rename / delete is one change: shown at once, saved at once as one
  version (label "Turbine layouts"), and taken back by Ctrl+Z (header words "Turbines: switch to Layout A", "Turbines:
  new layout (Layout B)", "Turbines: rename Layout B to …", "Turbines: delete Layout A"); Redo puts it back.
  Switching is refused while a fill is running; it closes the turbine card, selection and problem walk-through.
- **Screen:** at the top of the Turbines section, one button per layout "Layout A · 69 · 469 MW" (name · turbines ·
  MW), the shown one highlighted with a pencil (rename) beside it; × on each when there are two or more; double-click
  renames (Enter or leaving the box keeps it, Escape cancels, a name in use is refused); "+ New layout" copies the
  shown layout (named "Layout B", "C", …).
- **Exports:** the shown layout. The Turbines part of the README begins "Layout “Layout B” (the active one; not
  exported: Layout A)" when there are several, and the turbines layer has a `layout` column. Topography's "Open in
  Google Earth" KMZ is named "<AOI> <layout> turbines 3D.kmz" when there are several.
- Grid uses no turbine positions or MW (only the shared transmission rule), so it needs nothing per layout.
- Checked 30 Nov 2026 on the scratch copy of Site D (V2): Layout B made, given a 220 m rotor and 7.2 MW and
  filled again (50 turbines, 360 MW against Layout A's 69, 469 MW); switching moved the map, counts, problems and
  Topography's view-from-here (50 then 69 turbines); rename, delete, Ctrl+Z and a page reload kept everything.

## Brolga & wetlands contract (manager, 20 Nov 2026)

Design: `docs/spec/05-section-rethink.md` (Brolga & wetlands; same shape as Dwellings). Old behaviour for reference:
spec 03 "Brolga & wetlands" and the old `wetland_rules.py`. Nothing here is built yet.

- **Wetlands to check** = polygons of the modelled Brolga breeding wetlands (old layer 408, the old app's wetland
  source) and the significance wetlands (409-411) within 3,000 m of the boundary, from the land-rules index. Each
  has a stable id from the index. Brolga breeding and sighting records (403-406) are points for display and for the
  headline count; they never cut land.
- **Four answers**, each stating its setback: `not-wetland` 0 m (no exclusion at all), `wetland` = the AOI's plain
  wetland distance (`settings.rules.wetlands.m`, default 50 m), `possible-breeding` 300 m, `breeding` 900 m. A
  wetland with no answer counts as `wetland`. A `possible-breeding` wetland within 2,000 m of a `breeding` one gets
  900 m. These numbers are the owner's agreed preliminary method.
- **Stored** in the version file, touched wetlands only:
  `"wetlands": [ { "id": "wl-…", "sourceId": "<index id>" | null, "geometry"?: Polygon (only when drawn by hand),
  "answer": "breeding", "note": "", "by": "…", "at": "…" } ]`. Derived, never stored: setbacks, exclusion shapes.
- **Land rule:** the `wetlands` rule uses these per-wetland distances (pure, in `@webgis/geometry`); the published
  Brolga rules (`brolgaGoldenPlains`, `brolgaWillatook`) are switched from this section, and the Turbines roll-up
  then links here for all three.
- **Saving:** `POST /api/aois/:id/variations/:vid/wetlands` body `{ basedOn, wetlands, rules?: { wetlands?,
  brolgaGoldenPlains?, brolgaWillatook? }, label }` -> 201 `{ version }`; 409 / 422 as elsewhere. Labels:
  "Check wetlands", "Wetland rules". Other saves keep `wetlands` unchanged.
- **Migration:** old imported wetlands that carry a decision (status or habitat other than unchecked /
  unresolved) become records, matched to the index by source id or by shape; unmatched ones keep their own
  geometry. Mapping: not a wetland -> `not-wetland`; habitat breeding -> `breeding`; potential ->
  `possible-breeding`; otherwise wetland -> `wetland`. Old reviewer notes are private: counts only in reports.

## Brolga & wetlands (as built, 20 Nov 2026)

Built to the contract above. Preliminary prospecting information only; the setbacks are the owner's agreed
preliminary screening method, not an ecological assessment.

### Data (`tools/build_land_rules_index.py`)
- The land rules index now also holds the modelled Brolga breeding wetlands (408) in the `wetlands` key beside
  409-411 (ids `408:<fid>`, pieces `408:<fid>:<k>`), and three reference keys that never cut land:
  `brolgaBreeding` (403 + 404, one category), `brolgaSightings` (405 + 406, one category) and `brolgaFlocking`
  (420). Served like the rules: `GET /api/land-rules/<key>?bbox=`. Rebuild with
  `python tools/build_land_rules_index.py --force` (scratch build: 534 MB, about 2.5 minutes).

### Rules (`@webgis/geometry/wetlands`, pure)
- `effectiveWetlands(boundary, sources, records, plainM)`: index wetlands (pieces joined by `wetlandKey`) within
  3,000 m of the boundary, plus hand-drawn records; each has its family (modelled / international / national /
  state / drawn), answer (no record = `wetland`), setback, `nearBreeding` (a possible-breeding wetland within
  2,000 m of a breeding one gets 900 m) and `canAffect` (its 900 m could reach the AOI). Order independent.
- `answerSetback`: not a wetland 0 m; wetland = the plain distance; possible breeding max(plain, 300 m); breeding
  max(plain, 900 m) (as the old app: `max(wetland_setback_m, review distance)`).
- `wetlandSetbacks(effective)` -> `LandInput.wetlandSetbacks`; the land's `wetlands` rule then buffers each wetland by
  its own distance (not-a-wetland cuts nothing), cached per rule as before; `whyExcluded` says "Wetland setback
  (50 m)", "Possible Brolga breeding wetland (300 m)", "Brolga breeding wetland (900 m)".
- `normaliseWetlands` reads stored records defensively.

### Saving and migration
- `POST /api/aois/:id/variations/:vid/wetlands` as in the contract (`app/server/src/wetlandInput.ts`,
  `layoutSaving.saveWetlands`); rules restricted to `wetlands`, `brolgaGoldenPlains`, `brolgaWillatook`.
- Migration (`tools/aoi_migration_wetlands.py`): only old wetlands with a decided `status` become records (the old
  `habitat` was set to `potential` for every imported 408 wetland, so habitat alone is not a decision); matched
  to the index by shape (overlap at least 80 % of both, in EPSG:7855), unmatched keep their own outline; evidence
  becomes the note; reviewer names are not copied. The plain wetland distance comes from the old
  `wetland_setback_m` when the layout had reviewed wetlands (the old constraint row's buffer was ignored then);
  the old "wetland only" mode has no equivalent and is only reported.

### Screens (`app/web/src/wetlands/`)
- **Panel** (Brolga & wetlands tile): headline "145 wetlands near the site · 128 not checked yet · 17 Brolga
  sightings within 3 km" (breeding records and sightings named when present); "Plain wetland setback: 50 m —
  change" with the wetland rule's switch in front; "Use the published Brolga areas (Golden Plains 2023)" /
  "(Willatook 2026)" switches when their areas are near the AOI (or already on); **Check wetlands**, Undo, saving
  state; "Checked: …" counts per answer; a selection shows "N selected" with the four answers; **More** -> Draw a
  wetland.
- **Check mode**: wetlands whose 900 m could reach the site first, then the rest, a nearest-neighbour path in
  each; the map fits each wetland's outline (highlighted). Answers are big buttons with their distance and keys:
  Not a wetland (1) · 0 m, Wetland (2) · plain, Possible Brolga breeding (3) · 300 m, Brolga breeding (4) · 900 m;
  Skip (Space), Back (←), Undo (Ctrl+Z), Done / Escape returns the camera and saves at once. Shift+drag selects
  wetlands with a box (a plain drag pans), click goes to a wetland.
- **Card** (click a wetland when not checking): its family in words, its answer and setback, the four answers,
  an optional note; a drawn wetland has "Remove this wetland". Keys 1-4 answer the open card or the selection.
- **Drawing a wetland**: click the corners, double-click or Enter finishes (same checks as keep-out areas),
  Backspace takes back a corner, Escape stops. It counts as a wetland until answered otherwise.
- **Map and legend** (owner's order, top to bottom, each row with a switch): Brolga breeding records (hot pink
  #ff1493, dark rim, white halo), Brolga sightings (yellow #ffdf00, same style), Modelled Brolga breeding wetlands
  (catalogue 408 colours, drawn above the others), Wetlands by significance (a swatch per type present), Wetland
  setbacks (dashed orange line, light fill: the setbacks in force on the land, with their distances in the row),
  Published Brolga areas (about 14 % fill), Brolga flocking areas (magenta, only when present). Checked wetlands
  keep their fill and get a calm outline per answer (blue wetland, violet possible breeding, dark rose breeding,
  grey dashed and faded for not a wetland).
- **Rules live in one place**: the wetland distance and the two published Brolga switches are read from the
  Turbines working copy and changed through `turbineActions.adoptRules` (working copy and its saved copy, so
  Turbines neither saves them again nor reloads); they are saved with the next wetlands save. The Turbines roll-up
  shows "set in Brolga & wetlands" for all three. The land follows each answer at once (only the wetlands rule and
  the free land are recomputed); Turbines uses the saved answers when the section has not been opened.
- Saving: in the background 5 s after the last change ("Check wetlands" or "Wetland rules"), at once on Done;
  a failed save rolls back with a message; other sections' saves are taken on top (rebase) as for Dwellings and
  Turbines.
- Console helpers for testing: `__webgisWetlands()`, `__webgisWetlandScreen(key)`, `__webgisWetlandTimings()`.

## Wind (as built, 20 Nov 2026)

Preliminary prospecting information only. The wind maps are the 20 October data package's rasters; values and
resolution are the source's.

### Wind maps (`tools/build_wind_rasters.py`, helpers `tools/wind_rasters.py`)
- Sources (read only): `Documents\1 Prospecting\Layers\Rasters\` — 459 `wind 150 2__5a03f96d.tif`, 460
  `WP-VIC-Day-WS150__75195bd0.tif`, 461 `WP-VIC-Night-WS150__fbfbf618.tif` (Float32, 9106 × 5231, 0.00099°,
  EPSG:4326, no-data -9999), 458 `VIC-ShearAlpha__a2b4294e.asc` (3640 × 2240, 0.0025°, no CRS in the file: used
  as EPSG:4326 like the old app), 457 `WP-VIC5-Overall Value 3-WS150 Merged__63211e82.tif`. **457 holds exactly the
  same cells as 459** (checked cell by cell); it is built anyway with its own percentile scale. No file states
  units: every legend and card says "units not stated in the source".
- Per map, in the tiles folder (`tiles.config.json` `rasters`; never replaces a file):
  `<id>.pmtiles` palette-PNG tiles (Web Mercator, zooms 5-11; 5-10 for shear: the first zoom finer than the
  source cell; deeper zooms enlarge them, nearest), each pixel the colour of the source cell under its centre;
  `<id>.values` the original float32 cells, 256-cell blocks, byte-shuffled and deflated; `<id>.build.json`.
  Scales as the old app: speeds share one 3-10 scale in quarter units (dark purple/blue -> green -> yellow ->
  orange -> red, pale tail only above 9.95), shear -0.2 to 0.5, value 41 percentile stops. 288 MB in all
  (69 MB tiles, 219 MB values); about 4.5 minutes.
- `python tools/build_tiles.py --catalog` puts them in the catalogue (Wind Maps group) with `legend` (stops,
  ticks, note) and `values` (file, measure, units). `--catalog-path` writes a copy elsewhere for testing.
- Server: `GET /api/raster-values/:layerId?lon=&lat=` returns the exact source cell value (null for no-data);
  `POST /api/raster-values/:layerId/average {geometry}` averages cells whose centre is inside (`valueGrid.ts`).

### Wind settings
- `settings.wind = { fromDeg, source: default | manual | legacy | gwa | csv | bom, rose? }`, `rose = { kind: "frequency",
  source: gwa | csv | bom, sourceName, heightM, period, samplePoint, capturedAt, sectors: [{ deg, pct }] }`
  (`@webgis/geometry/wind`). Duplicate directions and 0°/360° are summed; a tie for the top sector keeps the
  current direction. Saved through the turbine save (label "Wind direction"); the ellipses and problems follow.
- Migration: an old saved Global Wind Atlas rose (`gwa_wind`) becomes `settings.wind.rose` (source gwa when the old
  direction is its dominant direction, else manual). Saved NASA roses stay in `carried` as history.
- Global Wind Atlas stays off for good (its terms forbid automatic access): the server route and its tests stay,
  switched off by config; the Wind section no longer shows its button (21 Nov 2026).
- Bureau of Meteorology roses (`source: "bom"`, as built 21 Nov 2026): `POST /api/aois/:id/variations/:vid/wind/bom
  { replace? }` reads the local file `windRosesPath` (default `<data>/index/wind-roses.json`, built by
  `tools/download_barra_wind.ts --build`), takes the grid square (0.11°, about 12 km) whose centre is NEAREST the saved
  sample point (else a point well inside the AOI), and saves `settings.wind.rose = { kind: "frequency", source: "bom",
  sourceName, heightM: 150, period, samplePoint (the AOI's point), capturedAt (the file's builtAt), sectors }` as a new
  version labelled "Wind rose (Bureau of Meteorology)". A direction set by hand is kept; otherwise the direction becomes
  the top sector (a tie keeps it). A rose from another source is kept (409 `has-rose`) unless `replace` is true.
  Outside the grid: 422 `outside-grid`; no file: 503 `no-wind-roses`; `/api/capabilities.windRoses`. No outside request.
- Automatic (web `wind/bomRose.ts`): when the capability is on and the open variation has no rose, the rose is fetched
  and saved without a button as soon as Wind or Turbines is in front (once per variation per session; never for an
  abandoned AOI or a binned variation); a new AOI asks once in the background after it is created.

### Screens (`app/web/src/wind/`)
- Sentence "Strongest wind from WNW (300°) — Global Wind Atlas, 150 m" ("Turbine rows face wind from … — set by
  hand" when typed), "Average over this AOI: 8.53 (mean wind speed at 150 m; units not stated in the source)".
- The rose: frequency sectors with % rings, N/E/S/W, the FROM arrow (drag it to change the direction), the
  turbine rows' axis (dashed amber) and a dot at the atlas value when set by hand. Without a rose: a plain compass.
  Caption: frequency rose, source, height, period, sample point and date; a note when sampled outside the AOI.
- Change direction (degrees box); Back to the atlas value / the rose's direction; More: Import a wind rose file
  (preview with what changes, Use this rose / Cancel) and, for an AOI holding another source's rose, "Use the Bureau of
  Meteorology rose instead". The Bureau rose's caption adds "about 12 km squares; preliminary prospecting information"
  and "For the square nearest … (roses file built …)".
- Legend rows: mean speed (on), day, night, shear, value (off), each with a switch and its colour scale (half-unit
  ticks). Clicking the map with Wind in front shows the values of the visible maps. The home Layers list's Wind
  Maps group shows the same maps (not "heavy": 12-19 MB each); a plain click on them, or Identify, reads the value.

## Brolga & wetlands — handbook pass (as built, 21 Nov 2026)

Rules brought into line with the Victorian renewable energy handbook's Brolga appendix (summary:
`docs/reference/handbook-brolga-2025.md`). Preliminary prospecting information only.

- **Defaults when nobody has answered:** a modelled Brolga breeding habitat wetland (408) of 0.10 ha or more is a
  potential breeding wetland, 300 m; under 0.10 ha it has no Brolga buffer (plain wetland setback). Significance
  wetlands (409-411) keep the plain distance. The owner's answers always win.
- **Suggested breeding wetlands:** a Brolga breeding record (index `brolgaBreeding`, 403/404) made within the last
  20 years that lies in a wetland, or whose accuracy circle (its `max_acc_km`, at least 500 m) holds exactly one
  wetland, marks that wetland "breeding suggested by a record (year)", 900 m by default; several wetlands in a circle
  under 1 km -> the nearest; 1 km or more -> none. The index now keeps `a = {year, date, accM}` for records
  (`start_year`, `startdate`, `max_acc_km`; nothing personal). The source's "25" / "100" layers are accuracy
  classes (under / at least 500 m), not ages. Records from 2006-2026 are in the data.
- **2 km home range:** every wetland within 2,000 m of a breeding wetland (answered, or suggested and not
  overruled) that is not "not a wetland" and not under 0.10 ha gets 900 m.
- **Movement corridors** (our reading of "straight lines from the widest extent of each wetland"): for each breeding
  wetland B and each member W of its home range, the convex hull of their two 900 m buffers; for each pair of other
  members, the convex hull of their two outlines. Hulls are taken over the wetlands' outer rings in EPSG:7855 and
  unioned into the `wetlands` rule (`LandInput.wetlandCorridors`, `wetlandCorridors()` in wetlands.ts). `whyExcluded`
  says "Brolga movement corridor" only where no wetland buffer covers the point; the map draws corridors in a
  deeper shade with a dotted edge (`LandResult.corridors()`).
- **Flocking areas:** a land rule `brolgaFlocking` (index 420, used as drawn), always applied: `normaliseRules`
  forces it on; no switch in Brolga & wetlands; the Turbines roll-up lists "Brolga flocking areas — always" with its
  hectares where it reaches the AOI; `whyExcluded` "Brolga flocking area". The section says "Part of this AOI (n ha)
  is inside a Brolga flocking area: no turbines there." The data has no area names (only Id, hectares).
- **Wording:** Not a wetland · no setback; Wetland, not Brolga habitat · 50 m; Potential Brolga breeding wetland ·
  300 m; Brolga breeding wetland · 900 m (keys 1-4). Labels: "Brolga breeding wetland buffer (900 m)", "Potential
  Brolga breeding wetland buffer (300 m)", "Brolga movement corridor", "Wetland setback (50 m)", "Brolga flocking
  area". The card shows the area, why the distance ("900 m: within 2 km of a breeding wetland", "300 m: modelled
  potential breeding wetland", "No Brolga buffer: under 0.10 ha"), a suggestion with its year, and one-click reasons
  for "not a wetland" / "not Brolga habitat" (stored as the note). The headline adds "N suggested breeding wetlands";
  a "Based on the Victorian renewable energy handbook (Brolga appendix)" link opens the explanation.
- **Speed:** each wetland piece is grown once per distance and kept between updates, and corridor hulls are grown
  per distance group, so one answer on Site B recomputes the wetlands rule in about 0.5-0.9 s.
- Limitations: only wetlands within 3 km of the AOI are considered, so a home range that reaches in from a breeding
  wetland further out is not seen; wetland boundaries are the model's; no survey data.

## Grid (as built, 21 Nov 2026)

Preliminary prospecting information only. Distances are from the AOI boundary (0 when the line or station touches
or is inside the AOI).

### Data
- Land rules index: `substationOutlines` (446, reference only, not a rule) added; `transmission` and
  `substationOutlines` rows carry attributes in column `a` (`{name, kv}` from `capacitykv`). Rebuild with
  `python tools/build_land_rules_index.py --force`.
- Terminal stations (447) are read straight from their GeoPackage by `GET /api/reference/:layerId?bbox=` (server
  `referenceSources.ts`): the tile SQL from `tools/tiles.config.json` with `{table}` replaced, the GeoPackage R-tree for
  the box, GeoPackage geometry decoded and reprojected from 7855/7854/3111 to lon/lat. At most 20,000 features and
  boxes of at most 2°; 503 when the source file is missing. Layers whose SQL needs SpatiaLite functions (for example
  `airport-buffers-5km`) cannot be read this way.

### Stored per version (`@webgis/geometry/grid`)
- `substations: [{id "ss-…", name, lon, lat, by, at}]`, `routes: [{id "rt-…", name, coordinates [[lon,lat]…], by, at}]`,
  `settings.grid = { routeM }` (houses-near-route distance, default 100 m, 0-5000). At most 100 of each, 2,000 points a
  route, names up to 80 characters.
- `POST /api/aois/:id/variations/:vid/grid {basedOn, substations, routes, grid?, rules?}` (label "Grid"; saves from 30 Nov 2026 may say "Connection"); `rules` may
  only carry `transmission`. 422 `bad-substations` / `bad-routes` with the ids; 409 when stale. Every other save
  (layout, dwellings, turbines, wetlands) carries `substations` and `routes` over unchanged.
- `POST /api/land/crossed {line}` returns the land index rows a line crosses (route card "crosses N properties").

### Migration (`tools/aoi_migration_grid.py`, called by `migrate_aois.py`)
- Old saved routes (`routes` in the layout file) become `routes` with their names; old proposed substations become
  `substations`; the largest old route buffer becomes `settings.grid.routeM`. Ids are hashed from the variation and
  the old record so re-runs give the same ids. When everything converts, the old `routes`, `active-route` and
  `route-analysis` copies are dropped from `carried`; old route analysis numbers are not kept (they are recomputed).
- Scratch run (21 Nov): 3, 1, 1, 5 and 4 routes converted on five versions; 0 substations in the old store.

### Screens (`app/web/src/grid/`)
- Headline: "Nearest line: 220 kV, 4.2 km · nearest terminal station: Moorabool, 18 km" (lines searched within about
  35 km; ties go to the higher voltage; "crosses the AOI" at 0).
- "Transmission lines keep turbines 300 m away — change" with its switch (the turbine rule, saved with the grid).
- Legend rows (section layers, `app/web/src/sections/sectionLayers.ts`): transmission lines by voltage, terminal
  stations, substation outlines (on when Grid opens), transmission projects under development (off); proposed
  substations and connection routes are drawn by the section.
- With Grid in front: double-click the map adds "Substation N" with its card open and the name selected; drag moves
  it; the card has the name box and Remove. "Draw a connection route": click corners, double-click or Enter ends,
  Backspace takes back a corner, Escape stops. The route card shows length (km), properties crossed and houses (house
  records plus unchecked candidates) within the route distance; it recomputes when the route or distance changes.
  Clicking an existing line shows its voltage, name and distance from the AOI; a station or outline shows its name.
  Undo (Ctrl+Z) for the last change; saving is in the background (5 s).
- Checked in a browser on a scratch copy (8801): the grid headline on two AOIs ("Nearest line: … kV, … km · nearest
  terminal station: …, … km");
  add / rename / drag / remove a substation, draw and remove a route (12.9 km · crosses 21 properties · 0 houses
  within 100 m), line card.

## Reference sections and Regional context (as built, 21 Nov 2026)

Preliminary prospecting information only. Every answer is worked out from local data on this computer; no outside
service is called.

### Sections (`app/web/src/reference/`)
- One shared component (`ReferenceSection.tsx`) for Airports, Native vegetation, Telecom, Cultural heritage,
  Planning and Regional context. Each opens with the answer in words, then the section's layers with their switches
  and the home legend's category controls (`SectionLayerList`, show/hide, Only, All, Hide all, Undo, search over 12
  categories, hover both ways), then the rule line.
- Answers (`referenceActions.ts`, words in `@webgis/geometry/reference`), worked out when the section comes to the
  front and kept per AOI boundary for the session:
  - Airports: "Nearest airport: BENALLA, 5.7 km — outside the 5 km ring" (airport points 387, searched 25 / 50 / 100 km
    out; the ring is the airports rule distance). Opening Airports frames the AOI and that airport (the only section
    that moves the map).
  - Cultural heritage: "1 heritage place inside the AOI, 0 within 2 km" (register 390 + inventory 391) and "Cultural
    heritage sensitivity covers N ha of the AOI" (392).
  - Planning: "Planning overlays on the AOI: LSIO1 (1,235 ha), …" by overlay code (464), and "Zones: …" by zone code (462).
  - Native vegetation: "Endangered vegetation communities on the AOI: N (x ha)" (distinct EVC names with status
    Endangered, 415) and the other statuses' hectares.
  - Telecom: "x ha of the AOI is inside the telecommunications buffer".
  - Regional context: "N wind, N solar, N battery projects within 50 km" (453, distance from the AOI boundary), radius
    10 / 25 / 50 / 100 km, list nearest first (one row per project name and type); clicking a row zooms to it. The old
    optional "Nearby energy projects" section is this one.
- Hectares are worked out in EPSG:7855 (each category's shapes united first, `insideHaByGroup` in land.ts).
- Birds & bats is a disabled tile ("Needs bird and bat records — waiting on approval to download"): the local
  layers 393-402 are the rejected five-species prototype, and the old app's raw fauna cache covers only the Gippsland
  extents (146.3-147.1°E), not the AOIs here. Needed: the Victorian Biodiversity Atlas Fauna 25 and Fauna 100 records
  for Victoria (or the AOIs' surroundings), downloaded once with the owner's approval and turned into a local layer;
  then spec 03's legend (Brolga removed, 46 Probable + 12 Precautionary concern species, searchable).
- Cards: clicking a feature of a shown layer gives its card (name and key attributes, as on the home map); with a
  reference section in front, a polygon layer with categories also shows its category and "Only this category" /
  "Hide this category" (they change the home legend's category list).

### Reading the sources (`GET /api/reference/:layerId?bbox=`)
- The layers' source GeoPackages, read by box through their R-tree (server `referenceSources.ts`), with the tile SQL
  from `tools/tiles.config.json`; `reader.layer` names another table to read (telecom reads `pieces`). Boxes up to 3°
  × 3°, at most 20,000 features. EPSG 7855 / 7854 / 28355 / 28354 / 3111 / 7899 / 4326 / 4283 / 7844.
- Only shapes within reach of the AOI are read (the AOI's box, 2 km for heritage places, the chosen radius for
  Regional context); native vegetation (2.15 GB) answers in about 1-2 s for these AOIs.

### Land rules
- New rules `planning`, `vegetation`, `telecom`, `heritage` (`CATEGORY_RULE_KEYS`), off by default, distance 0 m,
  set in their sections ("Keeps turbines out: off — turn on"; when on: "on — N categories chosen when it was turned
  on, plus 0 m — change · use the N categories shown now"). Stored as
  `settings.rules.<key> = { on, m, categories? }`; `categories` lists `<layerId>:<value>` keys for layers with
  categories (planning-overlays by `overlay_prefix`, native-vegetation by `status`) and `<layerId>` for the others
  (heritage-register, heritage-inventory, cultural-heritage-sensitivity, telecom-buffer); absent = every category.
  Turning a rule on stores the categories shown at that moment (all shown: absent). Saved with the turbine settings
  (label "Land rules"); the server refuses `categories` on other rules or with non-strings (422 bad-settings).
- Their shapes come from `/api/reference/...` per layer (not the land rules index) and are loaded only while the rule
  is on; the land engine cuts them like any indexed rule (buffer by the distance). The Turbines roll-up lists them
  with "set in <section>" links. Airports (on, 5,000 m) is now set in the Airports section.

### Telecommunications buffer (389)
- `tools/build_telecom_buffer.py` turns the ACMA distance raster into polygons: cells closer than 200 m to a telecom
  line, which is what the old QGIS project showed (its style made 200-70,000 m transparent). Output
  `web-gis-data/derived/telecom-buffer-200m.gpkg` (26 MB; layer `features`, 38 polygons, for the tiles; layer
  `pieces`, 3,071 polygons cut into 128-cell blocks, for reading by box). Tiles `telecom-buffer.pmtiles` (2.2 MB, zooms
  6-11, built in 70 s; a z13 build of the whole corridors did not finish overnight). Catalogue: a fill layer with a
  solid 2 px edge in the fill colour (REQ198). New tiles root `derived` in `tools/tiles.config.json`.

### Checked in a browser (scratch copy on 8801)
- Two AOIs checked: airports, heritage, planning overlays and zones, vegetation, telecom and regional counts
  all showed with sensible values (the per-AOI figures are kept out of git).

## Landowners (as built, 21 Nov 2026)

The most private part of the app: owner names, title documents, contacts and research notes. Shown to everyone with
access to the shared folder (decisions.md, People and access); never logged, never in error messages, never in the repo.
The app never buys anything and never talks to Terrain or Dye & Durham. Preliminary prospecting information only.

### Storage (`<sharedDataDir>`, server `app/server/src/landowners/landownerStore.ts`)
- `titles/<sha256>.pdf` the original PDF, unchanged, stored once (same file again: "already held", no duplicate);
  `titles/<sha256>.json` its record: `filename, bytes, pages, uploadedBy, uploadedAt, extracted {readable, volume,
  folio, produced, landDescription, spis[], owners[], address, ownerType, tenure, coOwnership, registration, evidence,
  matchingNote, parcelReferenceComplete}, owners[] (as shown; corrected names have ownersFrom "typed"), link {pfis[],
  parcels[] (SPI keys covered), method parcel|chosen|none, confirmed, reason}, binned {by, at}|null, revision,
  updatedBy, updatedAt, history[] (latest 50 earlier states), migratedFrom?`.
- `ownership/<pfi>.json` owners confirmed by other means: `entries [{id, owners[], parcels[], by, at, note}], revision,
  history[]`. Always shown as "not registry-verified".
- `research/<key>.json`, key `own-<16 hex of sha256(owner set key)>` (one record per owner) or `prop-<pfi>` while a
  property's owner is unknown: `owners[], pfis[], status (To research / Contacted / In discussion / Not interested /
  Done), reportedOwner, notes, links[], contacts [{id, name, business, phone, email, status (verified business /
  unverified lead / possibly outdated / appointed representative), source, checked, note}], files [{id (sha256),
  filename, bytes, uploadedBy, uploadedAt, binned}], revision, updatedBy, updatedAt`. Every save writes the previous
  revision to `research/history/<key>/<n>.json` (restorable); attachments in `research/files/<sha256>`.
- `orders/<aoiId>.json` history only: `{events: [{at, by, kind download|received|legacy-batch, properties, parcels,
  titleRows, notIncluded, attached?, needsProperty?, alreadyHeld?, note?}]}`. Preparing a list changes no status.
- `plans/<sha256>.pdf` + `.json` plan PDFs (migrated; attached to properties, no owners).
- Every change names the revision it was based on; 409 `stale` with the latest record when it changed meanwhile.

### Reading titles (`@webgis/geometry/titles`, server `landowners/pdfText.ts`)
- Text by pdfjs-dist 6.5.438 (added to the server; it also pulled its optional `@napi-rs/canvas`, unused): lines
  rebuilt from the text items' positions. The reading is the old app's (title_library.py, title_proprietors.py,
  title_classification.py) ported to TypeScript: volume/folio, land description, `Lot n on <plan>` references and
  verified Crown allotments, every registered proprietor (qualifiers such as "both of" dropped, wrapped company names
  joined), owner type / tenure / co-ownership / registration from explicit words only.
- A title dropped on a property links itself when one of its parcel references is one of the property's parcels
  (confirmed, parcels recorded); otherwise it is still filed under that property as "Owner from upload, parcel not
  confirmed: <why>". Image-only PDFs are kept and the card asks for the names. "Add what you bought" (PDFs or the zip)
  matches each title to the AOI's parcels; no match: "needs you to choose the property".
- Checked against the 35 old titles (counts only): 35 read; volume/folio identical for 35; parcel references
  identical for 33 (2 where the new reader finds a reference the old one missed); owner sets identical for 34 (1 where
  the new reader finds two joint proprietors and the old one read one name).

### Parcels (`landowners/parcels.ts`)
- Vicmap parcels (465) read from their GeoPackage by the property's box (`reader.sql` in tools/tiles.config.json, no
  spatial functions); a parcel belongs to a property when at least half of it is inside; road parcels are left out.
  Alternative references (TP number, allotment / section / parish code) only from the parcel data.

### Owners and groups
- A property's owners: the owner set of its titles (not binned); two different sets: a conflict, shown apart, never
  merged; no title: the team's confirmation. Title status: full (every layout parcel has a confirmed title) /
  partial / none. Groups: properties with the identical complete owner set (research key) - one outline (union with
  30 m gaps bridged, no seams; `groupOutline` in land.ts) and one name inside it that shrinks to fit (HTML labels: no
  web fonts are fetched). "Landowners: N" in the AOI header counts distinct known names, unknown properties apart.
- Contact colour per owner: green (business phone from an official source) > amber (phone lead) > purple (email only)
  > blue (appointed representative) > grey.

### Endpoints (`landowners/landownerRoutes.ts`)
- `GET /api/aois/:id/variations/:vid/landowners` properties of the latest layout with parcels, titles, confirmations,
  owners, research summary, contact colour, geometry, counts, order history.
- `POST /api/titles?pfi=&name=` (PDF body) · `POST /api/aois/:id/variations/:vid/landowners/import?name=` (PDF or zip)
  · `GET /api/titles/:id/pdf` · `POST /api/titles/:id {basedOn, owners? | binned? | pfi?}`.
- `POST /api/ownership/:pfi {basedOn, entries}`.
- `GET|POST /api/research/:key`, `POST /api/research/:key/files?name=&basedOn=`, `GET /api/research/:key/files/:id`,
  `GET /api/research/:key/history[/:rev]`, `POST /api/research/:key/restore {revision, basedOn}`.
- `POST /api/aois/:id/variations/:vid/landowners/order {pfis}` -> the Terrain titles CSV (spec 04 format: one row per
  parcel, Volume/Folio section then Lot/Plan, CRLF, no BOM, duplicates once), the plans list, and "References not
  included" (Crown section references with "~", consolidation plans, no reference) with reasons. Parcels that already
  have a confirmed title are left out. Recorded as a download event only.
- `GET /api/aois/:id/variations/:vid/export/titles[?owners=1]` -> zip: README, CSV and shapefile, one row per parcel
  of the current layout (prop_pfi, propnum, parcel_pfi, spi, title_ref, owner_basis, conflict, titled_pcl, owners only
  when ticked). PDFs never included.
- Unexpected failures log only "landowners: <what> failed (<error kind>)".

### Screens (`app/web/src/landowners/`)
- Tile "Landowners" (Contact details tile removed: 15 tiles). Headline "30 properties · 28 owners known · 1 title to
  get"; owner groups list; click a property (map or list) for its page: area, PFI, parcels with SPI (Copy SPI),
  titles (open the PDF, correct names inline, bin / restore), owners with type, "Confirm owner" (not
  registry-verified), Look up on ASIC (opens the public search page) + Copy company name for companies, notes, status,
  reported owner, links, files, contacts, earlier versions - everything saves by itself (1.5 s).
- Drop a title PDF on the page or on a property on the map; anywhere else on the map it goes through "Add what you
  bought".
- Get titles: properties without a full set of titles, biggest first, those with none ticked; Step 1 "Download the
  order list for Terrain"; Step 2 "Add what you bought" with a result list (attached / needs you to choose the property
  / already held) and a property chooser.
- Legend: "Colour by: Owner · Title status · Contact status" with the key of the one chosen.
- More: other references when Terrain rejects an SPI; the plan list; research import from a CSV (prop_pfi, notes,
  link, contact_name, business, phone, email, status, source, checked, contact_note) with a preview, appending notes;
  the titles-and-SPIs export with "Include owner names" (off).

### Migration (`tools/migrate_landowners.py`, tests in tools/tests/test_migrate_landowners.py)
- From a COPY of the old app's `User projects` (Titles, Landowner research, Document orders) into the shared folder.
  Old reviewed / typed names win over the PDF reading; bindings become confirmed parcel links; property assignments
  become "parcel not confirmed" links; research per owner (titles' owner set, else the old confirmation), several
  properties of one owner combined with each note headed by its property (their old revisions kept beside it as
  `legacy-<pfi>-<n>.json`); a record keyed "0" kept as `prop-0`; order batches as history events only (nothing marked
  reserved or bought); plan PDFs copied. Never replaces a record unless `--force` and it is an untouched migrated one.
- Dry run on a scratch copy of the store (21 Nov): 35 titles (35 PDFs; link methods 15 automatic, 12 manual, 8 none;
  28 confirmed parcel links, 7 filed without a confirmed parcel; 13 with more than one proprietor; 5 with names typed
  in the old app), 32 research records (1 not tied to a property) into 21 records (20 per owner, 6 of them combining
  several properties; 1 property record), 42 revisions carried as history and 73 kept beside combined records,
  24 attachments, 22 contacts, 1 owner confirmation, 6 order batches (0 unmatched AOIs), 2 plan PDFs.

## Next steps (as built, 21 Nov 2026)

- Stored per version: `notes` (text, up to 50,000 characters) and `nextSteps: [{id "ns-…", text, detail, done, by,
  at}]` (`@webgis/geometry/nextsteps`). `POST /api/aois/:id/variations/:vid/next-steps {basedOn, notes?, nextSteps?}`
  (label "Next steps"; 422 `bad-next-steps` with ids; 409 when stale). Changed steps are stamped with who and when;
  every other save carries notes and steps over.
- Screen (`app/web/src/nextsteps/`): "Still open in this AOI" first, worked out from the sections' working copies only
  (houses not checked, wetlands not checked, suggested breeding wetlands to confirm, wind direction still the
  default, no turbines yet while there is free land, turbine problems, titles to get, properties with the owner
  unknown, owners with no contact recorded); zero lines are left out and each line brings its section forward. Then
  the checklist (type and Enter to add; tick to finish; click a line for its detail; drag to reorder; finished ones
  under "Done (n)"; remove, with Undo) and the notes box. Saves by itself 1.5 s after the last change; "Earlier
  notes" lists the notes of earlier "Next steps" versions with "Use this text". Last tile of the grid.
- Migration (`tools/aoi_migration_nextsteps.py`, called by `migrate_aois.py`): old `layout.next_steps` items recorded
  by a person (origin "recorded") become steps (status complete -> done; the old "desired outcome" kept under the
  detail); other origins (the old hard-coded guidance) are left out; old layout notes become the notes box. Dry run
  on a copy of the real store: Site H v6 gets 3 steps (1 done); no other layout had steps or notes.

## Export (as built, 21 Nov 2026)

- "Export…" under the section grid opens one dialog (`app/web/src/export/ExportDialog.tsx`): what (Layout · Dwellings
  and setbacks · Turbines, keep-outs and free land · Grid · Wetlands and Brolga · Titles and parcel references with a
  separate "Include owner names" tick, off every time · Notes and next steps), formats (Shapefile by default, GeoJSON,
  CSV, KMZ, HTML report), scope (this variation or all variations). The dwelling and titles exports under More open
  this dialog with their boxes ticked.
- `GET /api/aois/:id/export?what=&formats=&scope=variation|all&vid=&owners=0|1` (server `export/aoiExportRoutes.ts`,
  writers in `export/aoiExport.ts`): one zip with README (files, fields with plain words, coordinate system, date,
  version, preliminary note); `shapefile/`, `geojson/`, `csv/` folders, `<AOI>.kmz` (doc.kml with a folder per part and
  per layer, attributes as ExtendedData) and `report.html` (each part's headline in words and a table per layer, first
  300 rows). All variations: a folder per variation. Shapefile writer now also writes lines.
- Layers: aoi_boundary, properties, other_land; dwellings_points, dwelling_setbacks; turbines, keep_outs, free_land
  (worked out on the server with the same land engine: index rules, category rules read near the AOI, house circles,
  keep-outs, per-wetland setbacks and corridors); substations, routes; wetlands (answers, setbacks, basis),
  wetland_setbacks and brolga_corridors (where they cut the AOI), brolga_records and brolga_published / brolga_flocking
  within 5 km; parcels_titles (one row per parcel, owners only when ticked); next_steps table and notes.txt. Clipped
  polygons are made OGC-valid on the way out (zero buffer with JTS).
- Checked: Site H full export (every part, every format) 109 files, 0.97 MB, 1.7 s; ogrinfo reads all 15
  shapefiles (boundary 1, properties 31, other land 3, dwellings 62 + 62 circles, turbines 49, keep-outs 3, free land
  1, route 1, wetlands 120, setbacks 1, corridors 1, Brolga records 133, published areas 50, parcels 79), every
  polygon valid, the .prj GDA2020, and the KMZ's 20 folders.
- AOI file: `GET /api/aois/:id/aoi-file[?owners=1]` -> `<AOI>.aoi.json` {format "web-gis-aoi", schema 1, aoi {name,
  color}, variations [{name, versions [version files without `carried`]}], owners? (title rows, only when ticked)};
  no PDFs, attachments or paths. `POST /api/aoi-files?dryRun=1` previews; `POST /api/aoi-files` creates a NEW AOI
  (new ids, "(copy)" added to a taken name; versions as in the file; owner rows are not imported). "Open AOI file…"
  is on the All AOIs tab.

## Birds & bats (as built, 21 Nov 2026)

- Data: `tools/download_vba_fauna.py` (owner-approved; resumable pages of `vba_fauna25` and `vba_fauna100` through
  `tools/wfs_pages.py`, concern species only unless `--no-filter`, people's names and notes dropped) then
  `tools/build_fauna.py`, which writes `<downloads>/vba-fauna/fauna-concern.gpkg` (map layer source) and the index
  (`faunaIndexPath`, default `web-gis-data/index/fauna.sqlite`: records, species, meta). The concern list and colours
  are in `tools/fauna_concern.py`; `python tools/build_fauna.py --tiles-config` rewrites the `birds-bats-concern`
  entry of `tools/tiles.config.json` from it. Tiles: `python tools/build_tiles.py birds-bats-concern`.
- Server: `GET /api/fauna?bbox=` (at most 3 degrees across, at most 20,000 records) with the index dates;
  `GET /api/capabilities` says whether the index is here.
- Section (shared `ReferenceSection`): the answer in words (records within 5 km, species, nearest with distance and
  year; inside the AOI; Probable / Precautionary species counts), then the layer row "Bird and bat records of
  concern" with Categories (57): headings "Probable concern" then "Precautionary concern", search, show/hide per
  species, Only, All, Hide all, Undo, hover both ways (the home legend's controls). Click a point for its card
  (species, scientific name, concern group, date, count, accuracy, reliability, record type, FFG/EPBC, VBA layer and
  record id). No land rule.
- Checked in a browser (scratch copy on 8801, index and tiles built from the old app's cached Gippsland answers, 914
  records): Site D: "122 records of 11 concern species within 5 km; nearest: … inside the AOI (2001)",
  "16 inside the AOI · 9 Probable and 2 Precautionary concern species"; headings, search ("eagle": 2 species), Only,
  All, point card and map-to-legend hover worked.

## Group A additions (as built, 21 Nov 2026)

- **Use part of a property** (Edit layout): "Use part of a property", click a property, tick its parcels (or click them
  on the map; ticked parcels shaded orange), then "Use N of M parcels (X ha)" / "Use the whole property". The
  property's land in the layout (whole, split, an old copy or earlier parcels) is replaced in one undo step. Stored as
  `{ kind: "shape", id: "parcels-<pfi>-<fingerprint>", origin: "parcels", pfi, parcelPfis, geometry }`; the server
  checks the PFI, the parcel list and that the property is not in the layout twice. `GET /api/land/parcels/:pfi` lists
  a property's parcels (parcel id, SPI, area, crown flag, shape; roads left out; 503 when the parcel map is missing).
- **Measure tool** (map tools): Distance or Area; click points, double-click to finish, Undo last point, Clear, Esc.
  Lengths along the earth (haversine), areas on a local projection; nothing saved.
- **Saved views** (under the Layers list): name and save the layer choices (and the map position if ticked); shared
  through `<sharedDataDir>/views/` (`GET/POST /api/views`, `GET/DELETE /api/views/:id`). Showing one replaces the
  layer choices; layers added since keep their defaults.
- **Layers list**: drag a layer onto a row of another group (or onto a group's heading: top of that group) to move it
  there; the group it sits in now switches it. "Reset order" brings back the first-installed order (ticks kept).
  Group boxes are master switches over the ticked layers; an empty group's box ticks them all (docs/decisions.md).
- **Files from this computer**: "Add a local file…" (GeoJSON, KML/KMZ, zipped shapefile, CSV with latitude and
  longitude), drawn in its own colour, with Zoom to, Remove and a card for each feature; browser only, for the session.
- **Native vegetation by community**: from zoom 10 the Layers list, the section's list and the map legend show one row
  per community in view ("Plains Grassy Woodland — EVC 55 · Victorian Volcanic Plain") under its status (Endangered,
  Vulnerable, Depleted, Rare, Least concern, then unknown), nearest the centre first, with show/hide, Only, All, Undo,
  search and hover both ways; below zoom 10 the status rows and "Zoom in for community names". The card names the
  community first; the section answer lists the endangered communities with hectares.
- **Wind**: "Import a wind rose file" under More (JSON rose, GWC .lib, or a table), previewed before use.

## Group C (as built, 21 Nov 2026)

- **Slides** (AOI view, "Slides…"): "My slides", one presentation per person per AOI variation (since the owner's
  choice on 21 Nov 2026), saved in `<shared>/slides/<aoiId>/<variationId>/<person>.json` as it is edited (a revision number: a stale save gets the newer copy
  back with a message). "Add this view" captures the map picture (JPEG, at most 1600 px wide), position, layer
  choices and the AOI sections on; each slide has a title, a caption and "In the presentation"; up / down, remove;
  clicking a thumbnail shows that view. "Present" closes the panel, asks for full screen and steps through the slides
  on the live map (arrows, Page Up/Down, space; Esc or Close puts the previous view back). "Export HTML" writes one
  self-contained file (pictures inside, arrow keys and buttons). At most 40 slides.
  Server: `GET/PUT /api/aois/:id/variations/:vid/slides`.
- **Copy link to this AOI**: `<app address>#aoi=<id>&v=<variation>&s=<section>`; opening it (new tab, or pasted
  into a tab already showing the app) opens that AOI with the section in front. The AOI's active variation is shown;
  if the link was made for another one, a note says so (opening a link never changes the shared active variation).
- **Suggest a change** (button under the map): the text, who, when, the AOI, section, map position and a link are
  saved in `<shared>/review/<id>.json`. **All AOIs > More** lists them (newest first, reviewed ones hidden unless
  asked), each with "open" and a "Reviewed" tick box (who and when are kept).
  Server: `GET/POST /api/suggestions`, `POST /api/suggestions/:id/reviewed`.
- **Back up now** (All AOIs > More): see docs/dev/running.md, "Backups and how to restore one".
  Server: `POST /api/backup`, `GET /api/backups`.
- Slides, other people's: More in the Slides panel lists them read only with Present and "Copy to mine"
  (`GET /api/aois/:id/variations/:vid/slides/others`).

### Birds & bats highlighted species (as built, 22 Nov 2026)
- `settings.fauna = { highlight: string[] }`: species keys (the records' scientific names), no repeats, at most 8, in
  pick order (the order gives each its colour). Saved by `POST /api/aois/:id/variations/:vid/fauna { basedOn, highlight }`
  (new version "Birds & bats: highlighted species"; 409 when stale; 422 for more than 8 or non-strings). Layout saves keep
  the base version's `fauna`; turbine and other saves copy settings over unchanged.

## Solar species (VBA) map layer (as built, 7 Dec 2026)

- Data and build: `python tools/download_vba_fauna.py --set solar` then `python tools/build_fauna.py --set solar` and
  `python tools/build_tiles.py solar-species-vba` (the entry is written by `build_fauna.py --set solar --tiles-config`).
  The species list (41 names, five groups, names verified against the VBA) is `tools/fauna_solar.py`; the Birds & bats
  list in `tools/fauna_concern.py` is untouched. Nothing is stored in an AOI and the Birds & bats section does not use it.
- Layer: `solar-species-vba`, "Solar species (VBA)", Constraints / Environmental / Solar species, off by default. Fields:
  `taxon_group`, `species`, `comm_name`, `sci_name`, `record_date`, `start_year`, `max_acc_km`, `totalcount`, `reliability`,
  `recordtype`, `ffg_desc`, `epbc_desc`, `taxon_type`, `source`, `record_id`. Colour by `taxon_group` (legend rows can be
  hidden); the catalogue style key `dim` (`{ field, before, opacity, label }`) draws points whose number field is under
  `before` (or missing) at `opacity` times the layer opacity, and adds a legend row.
- Not in the VBA open data: Plains-wanderer, Pink-tailed Worm-lizard, Rosenberg's Goanna, Kultarr (see decisions.md).

## Access tracks (as built, 10 Dec 2026)

```
"accessTracks": { "schema": 1, "plans": { "<layout id, or acciona>": {
  "at", "by", "choices": { "balance", "limits": "typical|own|company", "own"?, "through", "entrances" },
  "turbines": "<code of the turbines it was made for>", "land": "<code of the land>", "gaps": [], "short"?,
  "tracks": [{ "id", "main", "lengthM", "turbines", "from", "to", "line" }],
  "entrances", "creeks", "problems", "notReached", "summary" } } }
```

- Lines are text (differences between points, six decimals): 128 turbines take about 35 KB.
- Saved by `POST …/variations/:vid/access-tracks` with `{ basedOn, layoutId, plan | null, label }`; 409 `stale`, 422
  `bad-tracks`. The server keeps only the fields above (`normaliseTrackPlan` in `@webgis/geometry/accessTrackPlans`) and
  drops plans of layouts that no longer exist.
- `accessTracks` is left out of `KNOWN_VERSION_KEYS` (`layoutSaving.ts`) on purpose: that is what makes every other
  save, in older versions of the app too, carry it along.
