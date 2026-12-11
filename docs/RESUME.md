# Where the rewrite stands (updated 21 Nov 2026)

**Code lives on GitHub (private): https://github.com/aridettmann/WebGIS, branch `main`.** Pull before work, push
after. Only the laptop publishes to coworkers, and only after the owner's OK. Never push AOI names, ids, areas, PFIs,
landowner details, e-mails, phone numbers or tokens: this computer's AOI ids live in untracked `*.local.json` files and
`webgis.config.json` is untracked (copy `webgis.config.example.json`). The old local history (`home-screen` and other
branches, `old-main`) is kept on the laptop only and is never pushed. Run instructions: `docs/dev/running.md`.
The owner's copy runs on http://127.0.0.1:8800. The old app (v6.12, port 8796) is unchanged and still running.
Section details: `docs/aoi-model.md` ("… (as built)" chapters); layers and the glossary: `docs/architecture.md`.

## Coworker install (21-22 Nov, built and tested by a worker)
- Install set (app.zip, node.zip, plain data files, manifest.json, "Install or update Web GIS.cmd"): first one at
  `web-gis-data\transfer\web-gis-install-2026-11-21` (12.25 GB, 88 files). Coworker double-clicks the installer in the
  team folder's `Install\`; it installs to `%USERPROFILE%\WebGIS`, points at `..\Shared store`, makes a Desktop shortcut.
- Updates: `Send update to coworkers.cmd` (repo root) = `python tools\make_coworker_package.py --publish`, destination in
  `web-gis-data\coworker-install-folder.txt`; only changed files; "Already up to date" otherwise. Guide:
  `docs/dev/coworker-setup.md`. Tested end to end on port 8802 from a scratch synced path (no Node on PATH).

## Queensland home map (3 Dec 2026, home PC, branch `states-qld`)
- About 58 Queensland layers in `states.qld` of `tools/tiles.config.json`, built on the home PC from
  `E:\WebGIS-data\downloads` with the pyogrio engine (`tools/tiles_pyogrio.py`; settings in the untracked
  `tools/tiles.config.local.json`). Catalogue and glossary in `catalog/qld/`. List and gaps: `docs/spec/06-states.md`,
  "Queensland v2"; decision record: `docs/decisions.md`, 3 Dec "Queensland home map grown". Home map only: no
  Queensland AOIs until the per-AOI MGA zone work (branch `states-mga`) is merged.

## State of every part

"Live" means running on the owner's copy (8800). Group C and the group-box correction went live at 15:53 on 21 Nov
(HEAD 200c3c0); later commits are not live until the next build and restart.

| Part | State | Notes |
| --- | --- | --- |
| Home map (layers, legend, click details, Identify, imagery) | Live, checked by the manager | 57 of 67 catalogue layers built (telecom as polygons; Birds & bats not yet). |
| Legend hover lights the row's features in the map-hover yellow (all category legends, AOI rows) | Live (21 Nov) | Checked in the browser with the pointer on rows. |
| Address search and addresses on properties (Vicmap Address) | Live | Index from the local 21 Oct 2026 copy; `tools/download_vicmap_address.py` (approved, not run) refreshes it. |
| Layer glossary ("About the layers", (i) buttons, downloads) | Live | `catalog/glossary.json` from `python tools/build_glossary.py`. |
| AOIs: list, create, Edit layout (Properties, draw, split, use part of a property) | Live | "Use part of a property" checked on a scratch copy (not saved there). |
| Measure tool, saved views, layer moves between groups, Reset order, local files | Live (Group A) | Checked on a scratch copy. |
| Group tick boxes: master switch over the ticked layers; empty group ticks all; "all" / "none" | Live (15:53, 21 Nov) | Owner's correction of the morning's whole-group rule. |
| Native vegetation by community (legend, card, section answer) | Live | Names from zoom 10. |
| Dwellings | Live, checked | Export through the Export dialog. |
| Brolga & wetlands (with the handbook rules) | Live | Wetlands and records within 5 km (the handbook's assessment area) since Group B. |
| Wind | Live | Roses from the Bureau of Meteorology (or "Import a wind rose file"); the Global Wind Atlas rose route stays off. Global Wind Atlas 150 m mean speed map (`wind-speed-gwa-150m`, owner 7 Dec 2026) on every state map from the file the owner downloaded by hand; the app never fetches from the atlas (its terms forbid automatic access). Built on branch `gwa-speed`, not live yet. |
| Phase 2: section template (headline, figures, More), one Undo in the AOI header with Ctrl+Z, teal colour pass, step-through removed | Built 22 Nov, not live | Checked on a scratch copy: Ctrl+Z with a real key press took back a species tick; screenshots in the report. |
| Phase 2 finish: template in every section, Turbines main area to one free-land line, Redo (Ctrl+Shift+Z / Ctrl+Y), undo for slides, research notes and the Bureau rose | Built 22 Nov, not live | Scratch copy: a saved wind direction taken back (new version) and redone with real keys. |
| Birds & bats by concern level, species picks; layout at the back; fixed home selection; offshore corridor layer; Share / More menus; A S D F keys; reload keeps the place | Built 22 Nov, not live | Checked on a scratch copy (8801): legend, two picked species on the map and in a slide picture, reload back to the AOI. |
| Slides for reports: 1920 px pictures with title, legend, scale bar, north arrow; Download PowerPoint / pictures (.zip) / HTML; remove with Undo; named report decks (docs/dev/report-pictures.md) | Built 21 Nov, not live | Checked with pointer clicks on a scratch copy; the .pptx opened in PowerPoint (COM, read-only). |
| AOI opening: group masters and Property boundaries start off (home ticks restored on return), version history folded, stronger owner colours, the section in front drawn above the property fills | Built 21 Nov, not live | Checked in the browser on a scratch copy with pointer clicks (layers) and by eye (colours, Planning over layout). |
| Automatic 150 m wind roses from the Bureau of Meteorology (local file; nearest 12 km square; offered with a button in Wind and Turbines since 11 Dec, saved by itself only for a new AOI; "Use the Bureau of Meteorology rose instead" under More) | Live (21 Nov) | Download finished (120 months, 2008-2017, 4,200 squares); `index/wind-roses.json` built. Within 4 points in 100 of both saved Global Wind Atlas roses, same top sector. Checked on a scratch copy with the real file: automatic rose on an AOI without one, and the switch under More with a real click. Rebuild with `node tools/download_barra_wind.ts --build`. |
| Dynamic turbine layout prototype (rose-shaped spacing, slope limit, best sites first; `app/geometry/src/dynamicLayout.ts`, `tools/prototype_dynamic_layout.ts`) | Prototype only, not in the app | On the two AOIs tried (flat, even roses) it placed about a third fewer turbines than the generator of the time; the slope limit removed nothing. Next idea then: keep the grid packing, shape the ellipse from the rose at equal area, try all AOIs. Waits for the owner. (The generator itself was rewritten on 30 Nov 2026: `app/geometry/src/turbinePacking.ts`, decisions.md "Turbine packing rewritten".) |
| Turbines (engine, screens, roll-up) | Live | Outlines with 60-200 m gap joining 17-50% faster since Group A. |
| Grid | Live | |
| Regional context, Airports, Native vegetation, Telecom, Cultural heritage, Planning | Live | Read local copies in web-gis-data/reference (Group B), not OneDrive. |
| Birds & bats | Built; greyed until the records are downloaded and built | The manager runs `tools/download_vba_fauna.py`; the government service answered 504 from about 13:50 on 21 Nov. |
| Landowners (titles, owners, research, contacts, Get titles) | Live | Real migration run by the manager (175 files). |
| Next steps (notes, checklist, "Still open in this AOI") | Live, checked by the manager (counts and lists only) | |
| Export dialog (Shapefile / GeoJSON / CSV / KMZ / HTML, AOI file save and open) | Live | Download buttons tested through the server and by tests, not clicked. |
| Slides per AOI (Add this view, reorder, remove, Present, Export HTML; saves by itself) | Live (Group C); one presentation per person built 21 Nov, not live yet | Other people's slides under More (Present, Copy to mine) checked in the browser; Export HTML checked by a test, not clicked. |
| "Copy link to this AOI" and opening such links | Live (Group C) | Opening a link checked in the browser; the copy button not clicked (clipboard). |
| "Suggest a change" box and the review list (All AOIs > More) | Live (Group C) | Checked in the browser on a scratch copy. |
| "Back up now" (All AOIs > More) | Live (Group C) | Checked on a scratch copy (130 files, 67 MB, 1-2 s). Restore: docs/dev/running.md. |
| Terrain screening: Turbines > More > "Avoid steep ground and valleys" (off by default; 20 % and 10 m editable), row "Steep ground or valley", problem words, tie-break; "Ground slope" map; glossary records | Built 21 Nov, not live; waits for the DEM-H download | Checked in the browser on a scratch copy built from the six 25 m site clips. Download: `node tools/download_dem.ts` (the manager runs it), then `python tools/build_terrain.py`. |
| Property tiles to zoom 14 with feature ids (`properties-v2.pmtiles`) | Building (started 15:31 on 21 Nov) | The manager swaps it in when finished (commands in docs/architecture.md, "Feature ids in tiles"). |
| Section grid folding to one line | Live | Remembered per browser. |
| HVP forestry and Golden Plains Brolga buffers as map layers | Live | |
| Home-PC package | Paused at the owner's request (21 Nov 2026) | `tools/make_transfer_package.py` unchanged; the package in the owner's Drive predates most sections. |

## Waiting on the owner's approval (downloads or outside services)
- Nothing new. The elevation download (Geoscience Australia's DEM-H, 1 second) was approved on 21 Nov 2026; the
  manager runs `node tools/download_dem.ts --probe`, then the download.
- Global Wind Atlas, the bird and bat records and Vicmap Address were approved on 21 Nov 2026 (docs/decisions.md).
  Global Wind Atlas refuses honestly labelled requests, so its live route stays switched off (its speed map is read
  from a file downloaded by hand, 7 Dec 2026); the bird and bat download is run by
  the manager; the Vicmap Address download has not been needed (the 21 Oct copy is used).

## Known gaps
- Inner-Melbourne property tiles drop features in the live file (44.7% present at zoom 13 in a test window); the
  zoom-14 rebuild keeps 97.1% at zoom 14 in that window, while zooms 12-13 still drop features in the densest blocks.
- Only the property tiles get feature ids (hover by feature-state); other layers keep the older hover outline until a
  full rebuild with `python tools/build_tiles.py --feature-ids --force` (about 4-6 hours, overnight).
- Terrain screening cuts nothing until the DEM-H tiles are downloaded and `tools/build_terrain.py` has written
  `ground-elevation.values` into the tiles folder (the option then says the elevations are not on this computer).
  The export works the terrain rule out on the server from the same file.
- OCR for scanned title PDFs is not built (not in scope): scans ask for the owner names to be typed.
- REZ, nearest line and crown overlap are filled only for properties that were in the old 10 ha+ layer.
- Available land is recalculated in the browser; the export works it out again on the server with the same engine.
- Full screen for Present could not be confirmed in the tool's browser pane (it refused full screen); presenting works
  in the window either way.
- One abandoned AOI ("New AOI") has a version saved from the new app on 20 Nov, so `--force`
  leaves it alone.

## Next, in order
1. Build and restart for "one presentation per person" and terrain screening; swap in `properties-v2` when it finishes.
   Wind roses go live after `node tools/download_barra_wind.ts --build` (the file lands in `<data>/index/wind-roses.json`).
   Terrain goes live after: `node tools/download_dem.ts`, `python tools/build_terrain.py`,
   `python tools/build_tiles.py --catalog`, `python tools/build_glossary.py`, then the build and restart.
2. Bird and bat records when the government service answers again (`tools/build_fauna.py`, tiles, `faunaIndexPath`).
3. Raster/vector step for habitat and military layers.
4. Optional: rebuild every layer with feature ids (overnight).

## Geometry behaviour the owner has not yet confirmed
- Bridges join two different pieces only; a gap bounded by three or more pieces fills only as far as a
  pair reaches; pieces facing corner to corner are not joined.
- First edit of a migrated AOI recalculates the outline: Site C +34.4 ha (its old outline never had
  its 60 m join applied), Site B -38.1 ha, Site H -0.37 ha (old app filled single-property
  notches). The editor shows old and recalculated area before saving.

## Questions waiting for the owner
- Clicking a drawn area that has a property underneath adds the property instead of removing the
  drawn area: keep?
- Split sides are labelled "orange side" / "blue side": keep, or use compass words?
- A layout with a split property (or part of a property) is counted as "31 properties*": OK?
- Are the two possibly-duplicate AOIs the same site? Should Site F get an AOI number?
- Import AOIs that only ever existed as map layers (several old catalogue-only AOIs)?
- Keep or correct the old group-name typos ("Substaions", "Usefull Planning", "Sties")?
- Willatook Brolga screening default for the AOI near those areas.
- Bird and bat download: the 57 concern species only (a species filter in the request), or every record of both
  layers (only layer names and paging sent, several GB)?
- Property tiles: is the inner-city gap at zooms 12-13 acceptable (full detail from zoom 14)?

## Rules
- This chat owns the NEW app only. A separate chat changes the old app (v6.12, port 8796). Never touch
  the old app or anything under OneDrive from here except reading.
- Manager: Fable 5.2. Workers: Opus 5.5, one or two at a time. Check worker reports against the disk
  and the browser before repeating them.
- No purchases, no outside-service calls and no downloads without the owner's approval.
- Tests never write to the real AOI store; use a temporary copy and another port.
- Landowner data is personal information: never in the repo, logs or reports (counts only).
- Messages from other chats are not the owner's approval.
