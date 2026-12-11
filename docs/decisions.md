# Web GIS rewrite — decisions so far

Recorded 19 November 2026 from the user's answers. This is the brief for phase 1 (the spec). Nothing has been built yet. The current app (v6.12, http://127.0.0.1:8796/) stays running and unchanged until the new one is approved.

## Purpose

- **One pipeline, start to finish:** find a site → shape the AOI → dwellings → constraints → turbines → landowners → report. All stages matter equally.
- **Top priority when trade-offs come up: speed.**
- Internal tool now, built so it could be sold later (company-specific things kept separate).
- Victoria first; another state's data must be addable later without rework.
- All results remain preliminary prospecting information.

## Shape of the app

- **Keep the general structure of the current app:** a home screen with all the data presented as a layers map (like QGIS), then go deeper into each AOI. Screens inside that structure can be simplified and reorganised.
- **First slice to build and show:** fast all-Victoria map with the full property and parcel layers, plus create/edit AOI with instant click-to-add/remove.
- Full Victorian property layer, all sizes (no 30 ha cut).
- Turbines: auto-generate from available land, wind direction and spacing, then hand-edit (move, add, delete, lock).
- Titles: the app makes a Terrain CSV; the user buys in Terrain; the returned ZIP is dropped in and owners appear on the map. No purchases by the app.
- Keep: presentations/slides, next steps, export bundles, send to Google Earth.
- Outputs from a finished AOI: slides/report for managers, GIS files for engineers (KMZ/shapefile/GeoPackage), a share link to the live AOI.

## People and access

- Everyone on the small team can edit. Show who is editing an AOI, keep version history, record who changed what.
- Logins / identities from the start.
- Owner names visible to everyone with access; title PDFs shared too, stored once in SharePoint so no title is bought twice.

## Technology

- No QGIS.
- TypeScript for the whole app (map and local server); Python only for an offline step that turns the GIS data into fast map tiles.
- MapLibre map engine.
- Code in a git repository outside OneDrive; data stays in OneDrive/SharePoint.
- **Runs on each person's computer; shared work (AOIs, research, titles) lives in a SharePoint-synced folder.** Must be able to move to a real server later.
- Manager model: Fable 5.2. Worker model: Opus 5.5.

## Working rules

- All new feature requests go to the new app, not the old one (the user may revisit this).
- Bring all existing saved work across (AOIs, variations, turbines, titles, research, contacts, slides), migrated as copies and checked against the old app.
- Testing uses dummy data only: no Terrain purchases and no new requests to outside services without approval.

## Open points for the architecture phase

1. Shared data in a synced folder must be stored as many small files (one per AOI/version), not one database file, so OneDrive sync cannot corrupt it or create conflict copies.
2. Each computer needs its own copy of the map tiles (several GB). Decide how coworkers get it: SharePoint sync or a one-off download.
3. "Share link to the live AOI" only works for people who have the app installed, until the app is on a server. Confirm that is acceptable.
4. With no server, "login" means the person's Microsoft/Windows identity rather than a password page. Real access control arrives with a server.
5. How coworkers install it without admin rights on company laptops.

## Answers given after the spec drafts (newest last)

- **19 Nov 2026 — Roads and watercourses:** keep screening turbines against roads (200 m) and watercourses (100 m). The Roads and Watercourses AOI sections stay removed, but both rules must be listed in the Constraints panel like every other constraint, so they are visible and can be switched off or edited.
- **19 Nov 2026 — Layer groups:** flatter themed groups, AOIs first (not the original QGIS folder tree).
- **19 Nov 2026 — Property layer:** full all-sizes layer coloured by size band, thin same-hue outlines; small properties appear at closer zooms.
- **19 Nov 2026 — Wind rose:** the POWER (energy) rose sets the long axis of the turbine spacing ellipses. Show both the power and frequency roses. (Old app used frequency.)
- **19 Nov 2026 — Default turbine:** generic 6.8 MW, 175 m rotor, 150 m hub, spacing 8D along wind x 3D across; editable per AOI.

### Spec open questions settled by taking the recommended answer (owner may overrule any)
Home map: remember each person's last view, with a "Reset to defaults" button; "Saved views" replace the fast-overlay layer; use naming-proposal names, renameable by right-click; abandoned AOIs restorable from a small "Abandoned AOIs (n)" link; merge the 25 m/100 m bird pairs and show only "REZ - 2026".
AOI: no draw-to-cut-out tool in the first slice; new-AOI setbacks 1,000 m internal / 1,500 m external, existing AOIs keep their own; old 60 m / 0 m gap settings kept on migration with a one-click 30 m option; the test "New AOI" records and empty "Site K" migrate into Abandoned; Constraints is its own section; Site C's 55.96 ha kept as a labelled "unexplained land" piece; anyone may abandon/restore, recorded in history.
Analysis: fauna from an offline Victoria-wide snapshot (building it needs the owner's approval for the download); no automatic wind re-fetch on boundary change, just a warning and Refresh; proposed substations are points only.
Landowners: anyone may mark purchased (recorded, undoable); editable unit prices shown as estimates; local OCR for scanned titles, else type names; "needs attention" references go in a separate list file; contact details visible to the team like owner names; slides export to PDF and PowerPoint; keep the change-request box; research statuses To research / Contacted / In discussion / Not interested / Done.

### Still to ask
- Basemap imagery source (after the owner sees the home screen).
- Willatook Brolga areas: screen turbines in the AOI near them by default or not.

## Answers given after the home screen was first shown (19 Nov 2026)

- **Background imagery:** the owner chose to keep the same public Google hybrid tiles the old app used ("just do it the way it was done before"), as the default. He was told these URLs sit outside Google's licensed Maps API. It is one entry in `app/web/src/map/basemaps.ts`; swap it for a licensed source before the app is shared outside the team or sold. Tiles are streamed only (browser cache), not saved in bulk. Plain, Vicmap aerial and Esri aerial stay in the switcher.
- **Hover outline:** must outline the whole feature, never the piece inside one map tile.
- **Click for details:** a plain click on any visible feature shows a small details box for the topmost one (no need to press Identify first). Identify stays for stepping through overlapping features.
- **Full property layer:** not on the laptop; the owner approved downloading Vicmap Property (all sizes) from the Victorian Government open data service. The dataset has no street address; address needs Vicmap Address later.
- **Layer groupings (revises "flatter themed groups"):** go back to the old Web GIS's nested layer groupings, as shown on the old v6.12 home panel.
- **Colours:** keep all the existing colours of the old Web GIS (not the bright Fast Victoria overlay palette).
- **Draw order:** a layer higher in the list always draws above layers lower in the list, for every kind of layer. Turbine icons sit above the wind farm layouts.

## Section rethink (20 Nov 2026)

The owner asked for a full audit of how each AOI section is edited ("I don't like all this bloat … I'm giving you
creative liberty") and, shown the proposal in `docs/spec/05-section-rethink.md`, answered: "You decide and we can
change it later." The manager's decisions, all open to change:

- **Layout of the AOI panel:** sections as the old app's grid of buttons (3 per row) at the top; the owner sent a
  screenshot of the old grid as the look. The panel shows one section's controls at a time; several sections can stay
  on the map.
- **Dwellings:** two answers, House / Not a house, checked one at a time or by box; per-house setback exceptions with
  a reason replace the Setbacks form and the R, X, S, O, C classes.
- **No Save, Apply, Update land or Check buttons** anywhere; changes save themselves, Undo takes them back, land and
  problems recalculate by themselves.
- **The legend is the only show/hide control**; its hover and category behaviour stay.
- **Distance rules live in the section they belong to**, with a read-only roll-up in Turbines; no Constraints screen.
- **Keep-out areas in Turbines:** one "Draw a keep-out area" button; no table, no second tool.
- **Merges:** Contact details becomes a colouring inside Landowners (its tile goes when Landowners is built); Nearby
  energy projects merges into Regional context; layout notes move to Next steps.
- What the owner said he likes and is kept: how information looks on the map, the section grid, the legend and the
  way it is used.

## Turbines and land rules (20 Nov 2026, manager's choices under "just make it all and we'll change it later")

- **Roads rule kept as the old app had it:** 200 m either side of every named road centre-line (the old layer was
  called a buffer but held centre-lines). It removes a lot of land (Site K: 2,719 ha); the distance and on/off are
  per AOI in "What limits the land".
- **Airports:** circles round the runway centre and each airport point (what the map shows), not a buffer of the
  whole runway as the old app did. Site D's 550 m therefore covers less than before.
- **Wetlands at 0 m** exclude the wetland area itself until wetland checking is built.
- **Published Brolga areas** (Golden Plains 2023, Willatook 2026) are land rules now; each keeps the on/off the old
  AOI had (on for Site J, off for Site H's latest version).
- **Old turbines come across unchanged.** Site K's 170 old turbines break its saved spacing (161 show as problems);
  "Fill the free land again" gives 147 with none. The old layout was left as saved rather than refilled.
- **Rule distances** are edited in the Turbines roll-up until the section that owns each rule is built.
- **Terrain screening** is not built (needs elevation data handling the new app does not have yet).
- The owner also said: do not ask before starting the next section.

## Click-to-act, editing always on, dwelling types, dwelling export (20 Nov 2026, owner)

- **Every feature a section draws is clickable** and its card offers what can be done to it (spec 05, rule 4). The
  section in front decides which features answer a click; one card at a time.
- **No separate edit modes.** Dwellings, Turbines and Brolga & wetlands edit whenever they are the section in front
  (spec 05, rule 5). "Check dwellings" and "Check wetlands" became the optional helper "Go through the unchecked
  ones"; "Edit turbines" went. Drawing tools stay buttons. A single click on free land shows nothing (double-click
  adds a turbine).
- **Dwelling types:** House / Shed / Nothing there / Other (stored `class`: unverified | house | shed | nothing |
  other). Old "not a house" records are read by their note: "Shed" -> shed, "Nothing there" -> nothing, anything
  else -> other (note kept). Any type but Nothing there can carry its own distance; sheds and other buildings have
  none by default. Headlines count only houses and unchecked buildings.
- (Withdrawn 24 Nov 2026: only a dwelling's point opens its card.) **Setback circle clicks** open the house's card: the smallest circle holding the click (the most specific house
  under the mouse; a click on a point itself always wins).
- **Export dwellings for ArcGIS:** one zip from the server (Shapefile in GDA2020 EPSG:7844 with .prj and UTF-8
  .cpg, GeoJSON, CSV with lon/lat and MGA 55 easting/northing, README). Checked dwellings only by default; circles
  on; notes off (they can hold personal details). Writers are written for reuse by the later Export section.

## Brolga rules from the Victorian handbook (21 Nov 2026, owner)

- Brolga flocking areas are an automatic restriction: always applied, no switch (owner: "you're not allowed to be
  within the flocking areas at all"). Migrated AOIs get the rule on; the old app had no such rule.
- Unchecked modelled wetlands default to potential breeding (300 m) unless under 0.10 ha; recent breeding records
  suggest breeding wetlands; the 2 km home range raises every eligible wetland to 900 m; movement corridors use the
  cautious hull of the two 900 m buffers between a breeding wetland and each home-range member, and the hull of the
  outlines between other members (our interpretation of the handbook, stated in the section).


## Outside services approved by the owner (21 Nov 2026)

The owner, as relayed by the manager on 21 Nov 2026: "Waiting on your approval: Global Wind Atlas wind roses, the
bird and bat records, and Vicmap Address (street addresses and address search). — You have my approval". The
approval covers exactly these three and nothing else.

- **Global Wind Atlas** (host `globalwindatlas.info`): one request per wind rose, sending one coordinate pair (with
  the ~3 km square the old app derived from it) and the height (150 m), nothing else.
- **Bird and bat records** and **Vicmap Address** (host `opendata.maps.vic.gov.au`, the Victorian Government open
  data WFS): only layer names, paging and bounding boxes are sent.
- **Limits for every request:** only those hosts; no accounts, sign-ups, forms, API keys, emails or personal details;
  a generic client name (`web-gis-prospecting/1.0`); nothing about the user, the company, AOI names, owners or files
  is sent. No purchases. A host that refuses automated access (403, CAPTCHA, terms page) stops that item; it is not
  worked around.
- How the app enforces it: Global Wind Atlas is off unless `"outside": { "globalWindAtlas": true }` is set in
  `webgis.config.json`; the two downloads are separate scripts run by hand (`tools/download_vba_fauna.py`,
  `tools/download_vicmap_address.py`). Vicmap Address was already on the work laptop (the old app's 21 Oct 2026 copy,
  4,230,488 points), so the address index is built from that copy; the download script is only for refreshing it.

## Bird and bat records: what is downloaded and kept (21 Nov 2026)

- **Species filter in the request.** By default `tools/download_vba_fauna.py` asks the WFS for the 57 concern species
  only (`sci_name IN (...)`, public scientific names written in the script). This is slightly more than "layer names,
  paging and bounding boxes": it keeps the download to about 1% of the records (the old app's samples: 1,051 of
  84,115). `--no-filter` sends only layer names and paging and downloads every record of both layers (millions,
  several GB); the build keeps the same 57 species either way. The owner/manager can choose; nothing has been run.
- **Names of people and free text are never kept.** VBA records carry the observer's name (`collector`), notes
  (`extra_info`) and location descriptions; the download drops them before a page is written and the build checks
  again. Kept: record id, taxon id, names, record type, reliability, count, date, accuracy, FFG/EPBC status, taxon type.
- **Concern list.** The old app's Gipps 2024 snapshot (46 Probable, 12 Precautionary, exact scientific names, spaces
  and case ignored; checked against the old app's cached records: exact and loose matching give the same 1,051
  records). Brolga is on the Probable list but is removed (its own section), so the legend lists 45 + 12 = 57 species.
  Common names in the legend are ours (tools/fauna_concern.py); each record's card shows the VBA's own names.
- **Fauna 25 and 100 are one set.** A record id in both layers is kept once ("Fauna 25 + 100"); none overlapped in the
  samples. No date cut-off (until 24 Nov 2026: records before 1980 are left out, see the end). The point is the WFS geometry (it differs from the records' `long_dd94`/`lat_dd94` by up
  to about 900 m in the samples; the old app also drew the geometry).
- **Answer in words.** Records within 5 km of the AOI boundary (inside counts as 0 m): "N records of M concern species
  within 5 km; nearest: <species>, <distance> (<year>)", then "K inside the AOI · P Probable and Q Precautionary
  concern species". A screening order, not a risk score; no record does not mean absence. No land rule (spec 03).
- **Colours.** One colour per species: Probable in magentas, reds and red-oranges, Precautionary in oranges and
  yellows, so the two groups read apart and hover picks out one species.
- **Tile.** Birds & bats is enabled when the server has the index (`faunaIndexPath`); otherwise it stays greyed with
  the commands to make it.

## Global Wind Atlas: approved by the owner, refused by the service (21 Nov 2026)

The owner approved Global Wind Atlas wind roses on 21 Nov 2026. The manager made three real requests from a test copy
(one sample square each, client name `web-gis-prospecting/1.0`, nothing else sent). The service answered
"400 Bad Request" each time. The old app's requests had worked because they were labelled as a web browser on the
atlas's own website (browser user agent, Origin and Referer of globalwindatlas.info); the new app does not disguise
itself, so the switch is back to off (`"outside": { "globalWindAtlas": false }`) and the Wind control stays hidden.
Ways forward for the owner to choose: import a wind rose file downloaded by hand from the atlas website (CSV import
exists; a reader for the atlas's own download format could be added), or ask the atlas's operators for API access.

## Group A choices (21 Nov 2026)

- **Group tick boxes switch whole groups** (morning of 21 Nov 2026) - replaced the same afternoon, see "Group tick
  boxes are master switches" below.
- **Native vegetation shows communities, not species.** The owner asked for "the species of the plant"; the data maps
  vegetation communities (Ecological Vegetation Classes, 2005), so the legend, the click card and the section answer
  name the community. Per-community show/hide and Only are stored with the layer's hidden categories (prefix `evc:` /
  `evc-only:`), so Undo and saved views keep them; the land rule stays by conservation status.
- **Use part of a property** is a stored shape (`origin: "parcels"`) with the property's PFI, the parcel ids and the
  joined parcels as its geometry, so the land engine, exports and Landowners treat it as part of that property without
  a new piece kind. The parcels come from the parcel map (old layer 465) read near the property, as for Landowners.
  Ticking every parcel gives back the whole property. It replaces the planned "Parcels mode".
- **Saved views** are shared with the team (one JSON file each in `<sharedDataDir>/views/`; deleting moves the file to
  `views/deleted/`). A view keeps the layer choices; the map position only when "Include the map position" is ticked.
- **Local files** are read in the browser only (GeoJSON, KML/KMZ, zipped shapefile with .prj in lon/lat, MGA zones 54/55
  or VicGrid, CSV with latitude/longitude columns); nothing is uploaded or kept after the page closes.
- **Wind rose files downloaded by hand.** The Global Wind Atlas website's export could not be checked offline, so
  "Import a wind rose file" reads the Atlas's JSON rose, a WAsP GWC (.lib) file and any direction/frequency table
  (column names, separators, compass words and decimal commas are tolerated). Each import is previewed before use.
- **Hover outline via feature-state.** Built, but the current tiles carry no feature ids, so hovering still uses the
  older outline layers (measured in the browser: median 4.5 ms, worst 23 ms per hover on native vegetation). Feature
  ids have to be written when the tiles are next rebuilt; the app switches to feature-state by itself then.
- **Faster outlines.** Each pair's gap-join bridge now clips its inputs with a linear rectangle clip and grows each
  piece only near the pair (closing needs the piece within 2r). CPU time, interleaved runs on the real layouts: Tall
  Tree 60 m 43-49 % faster, 200 m 17-23 %; Site K 60 m 50 %, 200 m 28 %; areas unchanged to 0.0001 ha.

## Group B choices (21 Nov 2026)

- **Brolga 5 km.** Wetlands and Brolga records are looked for within 5 km of the AOI boundary, the handbook's
  assessment area (was 3 km). Site B: 419 wetlands instead of 283, about 0.5 s instead of 0.4 s.
- **Reference copies.** The server reads local copies of the reference layers (web-gis-data/reference) when they were
  made with the SQL the config has now; otherwise the source. A refreshed source needs the copy tool run again.
- **Property tiles.** Zoom 14 with a 1 MB tile cap (largest tiles about 6 MB once decoded, inner city only) and feature
  ids: the 500 KB cap at zoom 14 kept only 80% of an inner-Melbourne window; 1 MB keeps 97%. Zooms 12-13 still drop
  features in the densest blocks (the full detail shows from zoom 14).
- **Feature ids** are an attribute (`_id`) promoted by the map, since GDAL writes no MVT ids.
- **Terrain screening** is not built: no ground-elevation raster for Victoria is on the work laptop; a DEM would be a
  new download (owner's approval).
- **Home-PC package** paused at the owner's request (21 Nov 2026).

## Group tick boxes are master switches over the selected layers (owner, 21 Nov 2026, afternoon)

Owner: "if I click the check box on a layer group I want only the selected layers to appear on the map". This
replaces the morning's three-state "turn everything in the group on" rule.
- A layer's own tick means "selected" and keeps its tick whatever the group box does.
- Group box on: the selected layers in the group (and in sub-groups whose own boxes are on) are drawn. Off: nothing in
  the group is drawn; the ticks stay (shown dimmed) and come back exactly when the group is switched on again.
- A group with no layer selected: its box selects every layer with tiles and switches the group on (never a dead
  click). Ticking one layer in a group that is off switches the group (and the groups around it) on, selecting nothing
  else. Switching a group on inside a switched-off parent switches the parent on too.
- The box is ticked when the group is on and at least one layer in it is selected; otherwise empty (no mixed state).
  The count beside it is the layers actually drawn. "all" / "none" appear on the group row on hover or keyboard focus.
- The AOI group works the same way over its ticked AOIs. The large-layer note, Reset to defaults and saved views
  (ticks and group switches both kept) are unchanged. No saved state needed migrating: the stored ticks and group
  switches already mean exactly this.

## Group C choices (21 Nov 2026)

- Slides are one presentation per AOI variation, shared with everyone (spec 04: "each AOI layout can have one
  presentation"), saved as edited with a revision check. Present uses the live map (the pictures are for the exported
  file and the thumbnails). The exported file holds the pictures, so it works anywhere without the app.
- A link never changes the AOI's active variation (that is shared by everyone); it shows a note instead.
- Suggestions are plain shared files; nothing is acted on automatically; ticking records who and when.
- Back up now copies only the shared folder (the team's own work); indexes, tiles and reference copies can be rebuilt.

## Phase 2: one section template, one Undo, a calmer colour pass (owner, 22 Nov 2026)

- Section body: headline (one sentence), warnings under it, up to three figures (ui/SectionParts.tsx `Stats`), at most one
  main action, the legend, then "More" folded (settings, distances, "How to edit", where the numbers come from).
  Applied to Layout, Dwellings, Turbines, Landowners and the seven reference sections (Airports, Birds & bats, Native
  vegetation, Telecom, Cultural heritage, Planning, Regional context).
- One Undo for the open AOI (state/undo.ts): each section keeps its own steps and notes them in order; Ctrl+Z or the
  header's "Undo: …" takes back the most recent change in any section; saved changes are taken back by saving a new
  version. Section Undo buttons and section Ctrl+Z handlers are gone. No redo.
- The step-through ("Go through the unchecked ones") is removed from Dwellings and Brolga & wetlands.
- Colours: accent deep teal #0b6e69 (header band #0a4a47 with white text), panel tint #eef3f2, the section in front on a
  white card, figures on a light teal; amber and red kept for warnings and problems.
- Finishing pass (same day): Wind, Grid, Brolga & wetlands and Next steps use the template too. Main areas hold no
  instruction sentences or settings lists: Turbines shows one line ("Free land: … ha. Biggest limits: …" with a link that
  opens More at "What limits the land"); the limits list, "Draw a keep-out area" (while editing), the machine, spacing
  and the edit tips are under More. Grid's transmission-line switch and distance, Brolga & wetlands' plain setback,
  published-area switches, answer counts, handbook notes and "Draw a wetland", Wind's rose source note and file import,
  Landowners' click/drop tips, and Next steps' earlier notes are under More too. Old blue chips and drop marks use the
  teal accent.
- Redo: Ctrl+Shift+Z / Ctrl+Y, or "Redo: …" beside Undo, puts back what Undo took (a new change clears it); same rules
  (not while typing, not in the layout editor). Undo now also covers slides (add, remove, reorder, titles, captions,
  in/out; a run of typing in one box is one step), landowner research notes and contacts, and the Bureau rose switch
  (wind direction and imported/atlas roses already went through the turbine settings). A step a section refuses drops
  that section's notes only; the others keep their order. Not covered: layout edits (the editor's own undo), title
  uploads and filing, owner confirmations, research files, slide pictures retaken.

## Airports buffer, legend lists, ticks and AOI order (owner, 23 Nov 2026)

- Airports: one editable distance under the headline ("Keep turbines [m] m from airports and runways", the land rule
  `settings.rules.airports.m`, default 5,000 m unchanged); the map draws it with the engine's `ruleBuffer` (circles round
  airport points and runway centres near the AOI) instead of the fixed 5 km tiles, which stay in the home list; legend row
  and headline say the same distance unrounded ("550 m", "1.25 km").
- Bird and bat legend: species under "Probable concern" and "Precautionary concern" (both always shown, "none within
  5 km" when empty), most records first with the count; inside an AOI the Birds & bats section's 5 km list, on the home
  map the species with records in view (GET /api/fauna/species, counted in the index). Hover lights the species; click
  picks it in an AOI (saved, Undo) or keeps it lit on the home map. Bats by common name (the index has no taxon group).
  Slide pictures: picks, then the top 8 a level and "+ N more".
- Category legends inside an AOI: rows ordered by area on the AOI with the hectares (same shapes and area sum as the
  section headlines), rows not on the AOI folded ("+ N others not on this AOI"); native vegetation keeps the status
  headings in the fixed order with totals, Endangered always shown. Home map keeps catalogue order.
- Tick boxes on every category row, "all / none" on each layer and sub-heading, written into the layer's one
  hidden-categories list (shared with the layer list); species hidden as `sp:<species>`. Inside an AOI the ticks are
  remembered per AOI for the browser session (sessionStorage), never in the shared store.

## Birds & bats, layout at the back, home selection, declutter (owner, 22 Nov 2026)

- The old `birds-bats` layer is retired (config `enabled: false`, catalogue entry kept as `retired_catalog`; tiles stay
  on disk). `birds-bats-concern` ("Bird and bat records of concern") is coloured by concern level: Probable #b2182b,
  Precautionary #f4a300, white halo, radius 6; bats (`taxon_type` = Bats) get a dark #1b1f24 ring. Legend: the two levels
  with their listed species counts (45 / 12) and "Bats: dark ring".
- Birds & bats section: species within 5 km under the two levels; up to 8 ticked species are drawn on top in their own
  colours (others dimmed to 35 %), named in the legend, the headline and slide pictures; saved in
  `settings.fauna.highlight` (POST …/fauna, label "Birds & bats: highlighted species"; layout saves keep it).
- Draw order: the open AOI (outline, owner outlines, property edges, owner and layout fills) is at the very bottom, under
  every layer; only the background is lower. An opaque layer over the AOI (a wind map) hides its outline.
- Home map: whenever it is shown (opening on home, return from an AOI, Reset to defaults) the fixed selection
  `HOME_LAYERS` (view.ts: substations, terminal stations, transmission lines, transmission projects, wind turbines,
  energy projects) with the satellite on; every other group off (the AOIs' group too, so AOI outlines need that tick).
- `offshore-wind-corridor` is split out of `transmission-projects` (off by default, dashed outline); nothing computed
  near an AOI read `transmission-projects`, so no answer changes.
- Declutter: the layer panel's Reset / Reset order / About in one "More" menu; "all / none" only on open groups; the AOI
  facts on one line; Export, Slides and Copy link in one "Share" menu; "Go through the unchecked ones" moved under More.
  Dwelling card keys A / S / D / F (left hand), shown on the buttons; wetland answers keep 1-4.
- A reload returns to the same AOI, variation and sections (`webgis.place` in this browser); a link wins; a deleted AOI
  falls back to home.

## Slides for reports and PowerPoint (owner, 21 Nov 2026)

- Every slide picture is 1920 px wide (JPEG 0.86; the map re-rendered at a higher pixel ratio for the capture) with
  the AOI, section and date, a legend, a scale bar, a north arrow and "Preliminary prospecting information only"
  drawn on it. Owner names are not drawn (the map's owner labels are page elements, not part of the map picture).
- "Download PowerPoint (.pptx)" and "Download pictures (.zip)" are made by the server from the saved slides (Office
  Open XML written by hand, zipped with the export's own zip writer; no new packages). 16:9, a title slide, then one
  slide per picture with real text and the caption also as speaker notes. Opened in PowerPoint on this laptop.
- Removing a slide happens at once with Undo (no confirm box). A named deck (`?slidesDeck=<name>`) keeps report
  pictures out of everyone's own slides; recipe in docs/dev/report-pictures.md.

## Opening an AOI: layers, history, owner colours, draw order (owner, 21 Nov 2026)

- Every opening of an AOI (list, link, reload) starts with every group's master tick box off and Property boundaries
  off; the selection inside each group is kept; the imagery and the sections' own drawing are untouched. The home
  map's ticks are kept aside and come back exactly when the AOI is closed; ticks made inside an AOI are not kept.
  The version history starts folded.
- Owner colours: fill 0.6 (was 0.38, and no fill when coloured by owner) in all three colourings; a colour-blind-friendly
  saturated set (Okabe-Ito with Paul Tol colours) replaces the old one; grey only for an owner not known yet; a white
  edge on every property and a dark line on a white halo round each owner's land. Legend and list swatches match.
- Draw order: what the section in front draws (its layers, the wind maps, Brolga & wetlands shapes) goes above the
  property fills (layout and owner colours) and below the lines (property edges, owner outlines, AOI outline, setback
  circles, dwellings, turbines, labels). Before this, every section layer and the wind maps were under the fills.

## Wind roses from the Bureau of Meteorology (owner, 21 Nov 2026)

- The owner needs 150 m roses for every AOI, automatically. NASA's 50 m roses were rejected; importing by hand was
  rejected. Global Wind Atlas stays off for good: its terms of use forbid automatic access to the site, and its
  published API serves country map files, not roses. Its server route stays (off) with its tests; the button is gone.
- The owner approved ("Yes, download it") downloading the Bureau of Meteorology's BARRA-R2 hourly 150 m wind for
  Victoria (about 3 GB, NCI THREDDS OpenDAP, CC BY 4.0, no account) to make every AOI's rose locally. The manager runs
  `tools/download_barra_wind.ts`; only monthly tallies by direction are kept, built into one file of about 0.5 MB.
- Period 2008-2017, the same as Global Wind Atlas. At one location (143.81° E, 38.18° S, 12 sectors) the Bureau rose
  and the Global Wind Atlas rose differed by 4 points in 100 (same top sector W, same ESE second peak); NASA's by 15.
  One location only: not a general validation.
- Each AOI takes the rose of the nearest 0.11° square (about 12 km), not an interpolation; the squares do not resolve
  local terrain. Preliminary prospecting information only.

## Terrain screening (owner approved the elevation download, 21 Nov 2026)

- Source: Geoscience Australia's 1-second DEM-H (SRTM 2000, hydrologically enforced) for Victoria plus 5 km, from GA's
  public WCS by `tools/download_dem.ts` (Node, certificates verified, generic client name, only the layer name and boxes
  sent, one request a second, stops on 401/403/429, CAPTCHA, HTML or an XML error, never overwrites, SHA-256 per tile in
  `download.json`). Copernicus GLO-30 (AWS open data, no account) is available behind `--source copernicus`; not used
  unless the owner asks. The glossary rates both elevation records "Old but stable" (2000 data; the ground changes little).
- Measure (spec 03 "Optional terrain screening"): every place is compared with the ground 250 m away in eight
  directions. Slope = the steepest fall across it from the ground 250 m north, south, east and west, in percent; a valley
  = at least the valley depth below the average of the eight. Defaults 20 % and 10 m, editable in Turbines > More.
  Diagonal neighbours are the grid cells nearest 250 m along the diagonal (25 m cells: 247 m).
- It is a land rule ("Steep ground or valley", off by default): flagged 25 m cells (coarser for an AOI over about
  30 km across) become excluded land, so the free land, the roll-up row, "why can't I put one here" and the problems
  ("This turbine is in excluded land: On a 24% slope; the limit is 20%.") all follow by themselves.
- Site score 65 % wind (mean 150 m speed map, scaled within the AOI's grid) + 35 % terrain position (height above the
  ground around, -20 m to +20 m): used only to break ties. The generator searches exactly as without it; of all layouts
  it saw with the final number of turbines, the one whose new turbines score best on average is kept. It never costs a
  turbine.
- Elevations reach the browser through `POST /api/terrain/grid` (the AOI boundary in; a grid in EPSG:7855 out), sampled
  from `<tilesDir>/ground-elevation.values` (nearest cell). The "Ground slope" map (off by default, group Other) shows
  the same 250 m slope; under 5 % is left clear.

## Slides: one presentation per person (owner, 21 Nov 2026)

The owner chose "one per person". Each signed-in person has their own presentation for an AOI variation ("My slides"),
stored as `<shared>/slides/<aoiId>/<variationId>/<person>.json` (the person's sign-in name, lower case, other
characters as dashes). A presentation saved before this (one shared `<variationId>.json`) is moved to its author (the
first slide's `by`, else who saved it) the first time anyone reads that variation's slides; if that person already has
one, the old file is left where it is. Under More in the Slides panel, "Other people's slides" lists the others'
presentations for the variation, read only, with Present and "Copy to mine" (copies go to the end of mine, 40 at most).

## Dynamic turbine layout prototype: tried, not adopted (owner asked for it, 21 Nov 2026)

The owner asked for a prototype of a generator driven by the wind rose (spacing) and elevation (constraint). Two versions
were built outside the app (`app/geometry/src/dynamicLayout.ts`, `tools/prototype_dynamic_layout.ts`,
`tools/prototype_dynamic_layout_v2.ts`; reports under `<data>/work/dynamic-layout/`, kept out of git) and compared with
today's generator using a rough Jensen / Park wake indicator (for comparing layouts only, not an energy yield).

- Version 1 (rose-shaped clear distance of 3 to 8 rotor diameters, best sites first, 10 % slope limit) on two AOIs:
  about a third fewer turbines and about 27 % less output after wakes than today's layout.
- Version 2 (today's grid packing with an ellipse fitted to the rose at today's area of 24 D squared) on all 12 active
  AOIs with the Bureau roses: 5.3 % lower after wakes with frequency roses, 3.0 % lower with power-share roses. A search
  over 49 directions and shapes per AOI gained 3.0 %, mostly by turning today's 8 x 3 to fit the land's shape.
- Most roses here are fairly even (median one-directionality R 0.19 for frequency across Victoria), so a rose-shaped rule
  has little to work with. Wind speed varies by less than 0.3 m/s across most AOIs, so site choice changes little.
- Slope matters on two AOIs only (Site F and Site D, where a large share of the available land is steeper than
  10 %). The existing terrain rule (off by default) is the place for that; a 10 % limit removes nearly all of Site F, so
  15 % is the more realistic setting in hill country.

Decision: the live generator stays as it is (8 x 3 rotor diameters turned to the wind direction). A possible later
option, low priority: "try other row directions". Preliminary prospecting information only.

## Coworker copies (21-22 Nov 2026)

The owner asked for a way for a coworker to use the app "really easily and well". Decided by the coordinator with the
owner (details: docs/dev/coworker-setup.md):

- Each person runs their **own install** (app and map data on their laptop, `%USERPROFILE%\WebGIS`); there is no link
  to the owner's laptop and no sign-in mode.
- One team folder on the company SharePoint / OneDrive holds `Install\` (the install set: app.zip, node.zip,
  plain data files, manifest.json, "Install or update Web GIS") and `Shared store\` (the team's AOIs, slides, records).
- The coworker double-clicks "Install or update Web GIS"; settings come from the folder's location; a Desktop shortcut
  starts it. Start brings in newer files from the install set; the app shows a quiet "An update is ready" line.
- The owner (and the coordinator after every publish) runs "Send update to coworkers.cmd": only changed files go into
  the install set; "Already up to date" when nothing changed.
- Sync caveat: two people saving the same AOI within the sync delay leave a OneDrive conflict copy that the app sets
  aside and names; one person edits an AOI at a time.

## Layer looks, layers in the editor, splitting parts, sections open (owner, 24 Nov 2026)

- Clicking a layer (its name or swatch in the list, an AOI section or the legend; never its tick box) opens its colour and
  transparency. Categories are coloured one at a time or all at once (`view.layers[id].categoryColors`); the birds and bats,
  native vegetation communities and hash-shaded layers keep their colours, rasters change transparency only. Looks are one
  choice everywhere: a change made inside an AOI stays on the home map (ticks still do not).
- Layout editor: "Add a layer..." puts any built layer in "On the map" (`view.editorLayers`, per person and AOI), drawn above
  the layout colours and under the lines. HVP is there to start with only for the AOI named in `EDITOR_START_LAYERS`.
- Split property also cuts a part of a property (some parcels, an earlier split, an old copy). The side kept is stored as
  `{kind:'shape', origin:'cut', pfi, geometry}`; an app older than this build shows it but refuses to save that AOI.
- The sections grid starts open with every AOI opened; a fold lasts while that AOI is open.

## Presentation buttons, panel width, slide pictures, land constraints, Forestry (owner, 24 Nov 2026, later the same day)

- Presentation, Export and Copy link are tiles under the section tiles (the Share menu is gone); the presentation panel has
  its own Close. The left panel's right edge drags (280-760 px, remembered per browser, `--panel-width`).
- Slide pictures: the map beside the panel, up to 3200 px wide, over imagery one zoom closer in (Google's labels drawn on
  their own so they keep their size). Pictures are files, `slides/<aoi>/<variation>/pictures/<deck>/<hash>.jpg`; the deck
  holds `file:<hash>.jpg` and a save sends "kept" for the ones the server has. Old decks convert on their next save.
- Panning the map is never a click (MapLibre sends no mousemove while panning; Dwellings and Turbines opened cards).
- Turbines: "Show available land constraints" draws each rule's excluded land in its own colour, with a list and ticks.
- The Forestry section (23 Nov) is gone; the HVP layer stays in the layer list and the layout editor.

## Birds and bats: 1980 onwards (owner, 24 Nov 2026)

- Records from before 1980 (19,551 of 115,622) are left out of the map layer and the section (`FIRST_YEAR` in
  tools/build_fauna.py). The download keeps them; a record with no year would be kept. The Brolga layers are separate and
  start about 2006.
- Clicking a record opens its own card (reference/faunaCard.ts): how recorded, date and age, count, how exact, reliability,
  FFG and EPBC status, record id; records on one spot are stepped through with Previous / Next.

## HVP and Willatook in Local files (owner, 24 Nov 2026)

- HVP forestry moved from Other to Local files; a remembered layer list follows once (`followMoves`, view.movedOnce).
- "Willatook published Brolga setbacks (2026)" is built (50 areas in three colours: breeding buffers, foraging corridors,
  300 m potential-breeding buffers), from the 10 Nov 2026 Willatook.gpkg. The land rule is unchanged (off by default).

## Edge of the site (owner, 24 Nov 2026)

- Land rule `edge`: turbines keep 100 m (editable) inside the AOI outline, holes included; never between its own
  properties. New AOIs start with it on (`newAoiRules`); existing AOIs have it off until ticked in "What limits the land".
- Gaps up to 50 m inside the site (roads between its own properties) and hairline specks are not an edge, whatever gap
  joining the AOI uses (`EDGE_GAP_M`; fixed the same day: they had each been cut 100 m on both sides).
- The app warns when it is less than half the rotor. An app older than this build drops the rule when it saves turbines.

## Dwellings (owner, 24 Nov 2026)

- Clicking a setback circle opens nothing (only the point opens its card). Moving a dwelling counts as checking it: an
  unchecked one becomes a checked house; sheds, others and "nothing there" keep their answer.
- Enter closes the dwelling card (as Escape does), so a check is: click, A / S / D / F, Enter.
- While Measure, Identify or Google Earth is on, Dwellings and Turbines do not take clicks (no cards, no added points).

## Gaps joined up to 50 m (owner, 24 Nov 2026; geometry@2)

- New AOIs join gaps up to 50 m (was 30 m); owner outlines too. Existing AOIs keep their distance; under 50 m the Layout
  summary offers "Use 50 m" (a new version). An outline is worked out again only when its layout is next saved.
- The cause of most leftover gaps: only gaps between two different properties were joined. Now also: long thin strips
  through or into one property (at least 4 times longer than wide; in a property with only some parcels chosen, a cut
  or a drawn shape: at most 30 m wide and 10 times longer, so land left out on purpose stays out), the middle of
  crossroads (up to 0.1 ha), and hairline specks. House lots and other compact holes and notches stay out.
- An app older than this build works out outlines the old way when it saves a layout.

## Brolga shapes drawn whole (owner, 24 Nov 2026)

- Flocking areas, published Brolga areas and large wetlands are joined (`joinPieces`) before drawing: the land rules index
  keeps them cut at 0.05 degree lines, which showed as straight lines. Flocking and published areas are drawn 25 km around the AOI.

## Export: available land and everything that limits it (owner, 24 Nov 2026)

- Export part `constraints`, "Turbine constraints" (server/src/export/constraintsExport.ts): land_ (the answer), limit_ (what
  a rule takes inside the AOI), buffer_ (its whole distance), source_ (what makes it), land_rules.csv. Only rules that took
  land, and only the houses, wetlands, roads, ... whose distance reaches the AOI (owner: "nothing else").
- Every piece is its own tick, in groups, with quick ticks per team (server/src/export/exportItems.ts, ExportDialog GROUPS and
  PACKS); Grid and Turbine constraints stay one. New (aroundExport.ts): neighbours, site summary, spacing ellipses, ground and
  tip heights, each house's nearest turbine, birds and bats, native vegetation, watercourses, heritage, planning zones and
  overlays, roads, airports, telecom, existing lines and stations, other energy projects, forestry, the wind rose.
- legend.html, legend.png, a .qml beside each coloured shapefile, and the legend shown on the KMZ (export/legend.ts).

## Free land drawn without stray triangles (owner, 24 Nov 2026; fixed 26 Nov)

- Cause: the free land (and each rule's excluded land) kept zero-width spikes, 1 cm cracks and slits from the AOI
  outline and from rounding, and one ring touched itself. The map's triangulation filled them as long, darker,
  overlapping triangles (seen on Site B with "Edge of the site" off; the edge strip hides most of them).
- Fix (app/geometry/src/land.ts, `forDrawing`, `DRAW_CLEAN_M` = 2 m): only the shapes drawn and exported are cleaned:
  spikes dropped, slits and cracks under 2 m closed, free-land arms and slivers under 2 m removed (excluded land is
  never thinned), repeated points after rounding written once. Free-land numbers, "is this spot free" and turbine
  placement still use the exact shape. On Site B the drawn areas differ from the exact ones by under 0.02 ha.

## Terminal station symbol (owner, 26 Nov 2026: "the terminal station icons are not good")

- Terminal stations are a round white badge with a dark edge and a lightning bolt in the layer colour
  (map/stationIcon.ts), drawn in code, the same in the map, the layer list, the legend and slide pictures. Chosen from
  three variants (docs/dev/station-icons-2026-11-26.png): a teal disc went dark on dark paddocks, a square badge looked
  like the old square and the proposed substations.
- Size by zoom: 13 px at zoom 5, 19 at 8, 26 at 11, 32 from 14 (a hovered legend row makes it a quarter larger). The
  layer-look colour picks its own badge image; transparency applies as before. Hover / click rings go round the badge.
- Terminal stations now list (and draw) above Substation outlines, so the yellow footprint no longer covers the badge.
  A layer list the user reordered by hand keeps its own order.
- The badge image is added before the layer is drawn: a tile laid out while its image is missing never shows its
  stations (seen on the first try with MapLibre's `styleimagemissing`).
- Not changed: the exported legend (legend.html / .qml) still shows stations as a dot; the status field ("Committed")
  is not shown in the symbol.

## Get titles on the map, Terrain instructions (owner, 26 Nov 2026)

- While Get titles is open the map is the picker (landowners/getTitlesPick.ts): ticked properties vermilion, not ticked
  pale with a dashed vermilion edge, every parcel titled bluish green (Okabe-Ito). A white badge on each property says how
  many titles it needs (parcels without a title); it shows when the property is at least 26 px across on screen, or when
  hovered. The legend's Landowners block shows the same key while Get titles is open.
- Click a property on the map to tick or untick it (a drag never counts). The pointer on a property lights its row
  (scrolled into view); the pointer on a row lights the property (yellow edge, feature-state). A row's name zooms to the
  property. Rows: name, an area bar, a badge with the titles needed (* = some parcels already titled); "x of y
  properties, z parcels chosen"; quick choices All, None, One-parcel only, Biggest 10 (biggest first, as before).
- The order list is unchanged: the same ticks go to the same server route and the same CSV. Ticks are not stored with the
  AOI (as before), so there is no undo for them.
- "Instructions" beside "Download the order list for Terrain" and beside the plan list under More: 11 numbered steps
  (landowners/TerrainSteps.tsx) from the repo's own records, with "Copy these steps" (where the browser refuses the
  clipboard the steps are selected for Ctrl+C). Terrain's menu names are not recorded; those steps say "(check the exact
  name in Terrain)": choosing the job, the Victorian bulk title search / list upload, downloading the results, the bulk
  plan search. No prices (none are recorded in the app).

## The clicked property, and a bigger "Suggest a change" (owner, 26 Nov 2026)

- One clicked property at a time (map/clickedProperty.ts): a bright cyan line on a dark casing on its own source, drawn
  above everything; left out of slide pictures. Set by a property click with Landowners in front (page or Get titles), a
  Layout card, a property in the Landowners lists and a Get titles row name. Cleared by another click, an empty place, Esc,
  the card or property page closing, another AOI or the layout editor. A list click moves the map only when the property
  is off screen or under the panel; a map click never moves it. It replaces the Landowners page's own selected outline.
  Home-map clicks keep the existing clicked-feature outline (one or the other, never both).
- "Suggest a change" is a solid teal button with a pencil icon (14 px bold, 36 px high), fixed at the bottom right under
  the legend. The footer (basemaps, coordinates, disclaimer) keeps left of the legend's column and wraps upwards on a
  narrow map; the box opens over the legend, lined up with the button.
## How the Brolga buffers were worked out (owner, 24 Nov 2026; built 26 Nov)

- Brolga & wetlands has a quiet button "How the buffers were worked out". It opens a panel beside the map (Close or
  Escape): the decision as boxes top to bottom (not a wetland, breeding, within 2 km, potential breeding, anything
  else), each ending with this AOI's live count and how many are defaults. Pointing at an ending lights its wetlands in
  the map-hover yellow; clicking keeps them lit.
- "Show on the map": 8 steps with Back / Next (breeding records, breeding wetlands, the 2 km ring, 900 m buffers, 300 m
  buffers, corridors, flocking areas, land taken), each drawing only its own layer with one sentence. The section's own
  layers step aside while a step or a picked wetland is shown; Close puts the map (view and layers) back as it was.
- "Why this buffer?": click a wetland while the panel is open, or the link on its card. It shows the wetland's path,
  the nearest breeding wetland and the record behind it (year, stated accuracy, the 500 m minimum circle, inside or how
  far), a measuring line edge to edge with the distance, the 2 km ring, and the setback if that record were discounted
  (worked out again with the same function; it says when another record still points to the same wetland).
- Nothing decides a setback twice: endings are read from `effectiveWetlands`' own fields
  (app/geometry/src/wetlandSteps.ts); a test checks each wetland lands on exactly one ending with the setback the land
  rule uses. Buffers drawn in the steps use the land rules' own buffering (`ruleBuffer`), whole, not cut to the AOI.
- Site B (Conservative, 26 Nov, scratch copy): 419 wetlands; 6 breeding (all from records), 42 near breeding,
  122 potential, 249 plain. 408:7591 is 1.82 km from 411:19726 (900 m); 408:7640 2.44 km, 408:7516 4.78 km,
  408:7487 5.90 km (300 m). Discounting record 404:190 keeps 900 m: record 404:367 (2012) also points to 411:19726.
- Not done: the diagram as a slide picture (slides capture the map only; not easy). How a record was observed is not in
  the local data, and the panel says so.
## Topography section (owner, 24 Nov 2026; built 26 Nov by helper B on work/b-topography)

- New AOI section tile "Topography" (last in the grid). Headline "Ground from X m to Y m above sea level; contours
  every N m", chips lowest / highest / relief (cells inside the AOI), one main action "3D view", the legend (contours,
  view from here) with show / hide, then More (contour interval, turbine size, "Open in Google Earth (KMZ)", sources).
  Nothing to save. Its map layers appear only while the section is on.
- Contours: worked out in the browser from the terrain-screening grid (POST /api/terrain/grid, 25 m cells over the AOI
  plus 500 m, DEM-H 1 second); 3x3 smoothing, marching squares (app/geometry/src/topography.ts). Interval about a
  dozen lines over the relief (2, 5, 10, 20, 25, 50, 100 m), every fifth thicker and labelled (HTML labels: the map has
  no fonts). Drawn with the layout, just under the AOI outline. The Vicmap contour layer (zoom 12-14) is unchanged.
- 3D view (app/web/src/topography/view3d.ts, reusable: show3d / set3dShapes(key, shapes) / lookFrom / hide3d; Airports
  can pass its own upright shapes): MapLibre terrain from GET /api/terrain/dem/{z}/{x}/{y} (terrain-RGB PNGs made on
  request from ground-elevation.values, kept in memory, flat below zoom 8, finest zoom 12; no file written), the map's
  own imagery, right-drag or Ctrl+drag to turn and tilt, compass to reset.
- Turbines in 3D at the AOI's hub height and rotor diameter (Turbines settings; the section says when the app's
  default 150 m / 175 m is used): tower, nacelle, three blades cut into thin upright strips (a map block cannot lean),
  rotor facing the dominant wind (app/geometry/src/turbine3d.ts).
- View from here: with Topography in front a click (never a pan) is the eye, 1.7 m above the ground. Each turbine is
  "Seen (hub and blades)", "Blade tips only" or "Hidden by the ground", from the ground profile with earth curvature
  and refraction k = 0.13 (app/geometry/src/viewshed.ts). Ground only: trees and buildings are not included, so it is
  a worst case. "Look from here in 3D" puts the camera at the eye looking at the middle of the turbines.
- KMZ for Google Earth: made in the browser (doc.kml, stored zip), turbines at true size relative to Google's ground.
- Google's photorealistic 3D inside the app is not used: it needs a Google Maps Platform key with billing and its
  terms (the owner decides). No account, key or outside request was made.
## Runway clearances (owner, 24 Nov 2026; built 26 Nov by helper C, branch work/c-runways)

- Research: docs/research/runway-clearances.md. Off the sides the limit rises steeply (14.3-20 %) but certified and
  registered aerodromes have a 45 m level surface and a cone 3.6-6 km all round, so modern turbines are limited about as
  far to the sides as past the ends, except instrument runways (15 km past each end for a tip over about 150 m above the
  runway) and farm strips (about 250 m to the sides, 1.6 km past the ends). Height matters: the zone is where the blade
  tip (ground + hub + half the rotor) is above the surfaces.
- Airports section: runways within 16 km (Vicmap runway lines, `airport-runways` reference layer) drawn blue (not set),
  orange (sized, dashed surface outlines) or grey (not relevant). Clicking one opens its card: Farm strip, Small
  aerodrome, Regional aerodrome, Large or busy airport, Not an airport / not relevant (ICAO Annex 14 / CASA MOS
  shapes; the suggestion from the Vicmap airport class is marked, never applied by itself); editing a number under More
  makes it "Custom size". Clicking a spot under the surfaces says how tall a turbine could be there. Red on the map:
  where the AOI's turbine would reach a surface (over the AOI plus 500 m). "3D view" (lazy, own minimal MapLibre view,
  no terrain: heights from the runway's level) to be swapped for the Topography 3D view later.
- Stored as `settings.runways[id] = { option, ends, elevM, name?, dims? }` (POST .../runways, label "Airports: runway
  size"); ids are "rw-" plus the rounded ends. Undo / redo with Ctrl+Z / Ctrl+Shift+Z. Older apps keep the setting
  (every save copies unknown settings) but work the land out with the round buffers.
- Land rule `airports`: a runway with a choice (and airport points within 2 km of it) loses its round buffer; its zone
  is cut instead, worked out on the AOI's 25 m elevation grid (level with the runway when there is none). An AOI with no
  choices gives exactly the old result. The export does the same on the server.
- Not modelled: outer horizontal surface, PANS-OPS, radar and navaid areas. Australian MOS chapter 7 tables not read
  (ICAO figures used). Runway lines are read from their OneDrive source until `python tools/build_reference_copies.py
  airport-runways` makes the local copy (coworker installs need that copy). Preliminary; needs an aviation assessment.

## Topography heat maps (owner, 26 Nov 2026)

- The section opens on a height heat map: each 25 m cell inside the AOI coloured from the AOI's lowest ground (blue) to its
  highest (red). A steepness heat map (flat to 15 degrees and over, worked out from the neighbouring cells) is a tick away;
  only one shows at a time. Contours are off by default, about forty across the relief (5 m on a 180 m site, 2 m minimum)
  and drawn from a finer grid; dark brown over a heat map, gold otherwise.
- With Topography in front the heat map lies over the other sections' shading; otherwise under the AOI outline.
- Ground heights are read in bulk on the server (each file block once): 3-4 times faster, the same values.

## Wind speed colours, 3D turning, a frozen app (owner, 26 Nov 2026)

- The three 150 m wind speed maps use the Wind Pioneers legend's colours (read off the owner's screenshot) as 27 solid
  bands: a quarter unit wide from 3.25 to 9, half a unit to 10, dark purple below 3.25, cream from 10. The owner found
  that map clearer. The Topography height heat map uses the same 27 colours as equal bands from the AOI's lowest to its
  highest ground. Shear and power-price value maps keep their old scales. Tiles rebuilt (values unchanged).
- 3D view: drag with the middle mouse button to turn and tilt (as the right button), and Turn left / Turn right (45°).
- The AOI's average of a wind map tested every cell against every outline edge: 161 s on an AOI with 31,000 outline
  points, during which the server answered nothing (the app looked crashed). Now row by row: 0.13 s, the same values.

## Hill shading, quicker 3D ground, eye-level camera (owner, 26 Nov 2026)

- Wind maps get hill shading (MapLibre's hillshade from this computer's ground heights, lit from the north-west, just
  above each wind map that is on, from zoom 8). On by default; a tick box in the wind map's colour and transparency
  window switches it for all wind maps (kept in this browser).
- Wide 3D ground / shading tiles (zoom 8-9) read `ground-elevation-overview.values` (8 x 8 cells averaged, about 240 m;
  tools/build_terrain_overview.py). From the full grid each took 0.5-0.8 s and a tilted view's dozens held Topography's
  ground heights up for about a minute; now 10-90 ms.
- "Look from here in 3D" puts the camera at the eye itself (1.7 m above the ground drawn there), not worked back from
  the turbines, which left it well above the ground.

## Eye level in 3D (owner, 26 Nov 2026; checked at Site D)

- "Down to eye level" (and "Look from here") stand the camera 1.7 m above the ground drawn there. MapLibre's own
  camera placement guessed the ground height far ahead and on Site D's hills landed tens of metres off; the camera
  is now placed with the map's middle 100 m along the line of sight at its true height (exact to the centimetre).
- At eye level the map's own dragging, wheel zoom and keys are off: grabbing near the horizon flung the view kilometres.
  A drag (any button) looks round from where you stand, the wheel walks forward or back (about 30 m a notch, staying
  1.7 m above the ground), the turn buttons turn on the spot; "Back up in the air" gives the map its controls back.
- View-from-here rings and the viewpoint dot are small in 3D and the same size near and far.

## Street photos with the turbines drawn in (Mapillary; owner, 26 Nov 2026)

- Google Street View needs a paid key and its terms; the owner chose Mapillary (free; the owner's own client token,
  pasted in Topography > More, kept in `<localDataDir>/mapillary.json` on that computer only). Mapillary is asked for
  nothing until "Street photos" is ticked in the Topography legend; then the page asks Mapillary for its photo spots in
  view, and for a photo's position, direction and picture when it is clicked. Photos: Mapillary contributors, CC BY-SA.
- The viewer draws each turbine at its true direction, height and size (geometry/photoOverlay.ts: 360° photos as
  equirectangular, ordinary photos as a level pinhole), the part the ground hides left out (sightOf from the photo's
  spot, 1.7 m eye). Trees and buildings are only what the photo shows. Camera taken as level; "Line up" nudges the
  direction 1° at a time; zoom enlarges the photo round the horizon.
- View-from-here colours: green seen, orange blade tips only, grey hidden (red read as "not seen").
- 3D: the middle or right button, or Ctrl + drag, swings the view round the ground spot pressed on (MapLibre's own
  right-button turning circled the screen's middle).

## Airports: what the red means; a 3D view with turbines (owner, 26 Nov 2026)

- One set of plain legend rows (runwayMap.ts `runwayLegendRows`) in the Airports section (with a longer explanation)
  and the map legend (short, the long one on hover): runway with or without a size, the dashed edges of its protected
  airspace, not relevant, and red = "a turbine this tall would reach into that airspace". The runway card says the same.
  The red zone is drawn without edge smoothing: its many touching strips showed hairline stripes.
- The Airports 3D view now has the real ground (local DEM tiles, hill shading), the surfaces at their true height above
  sea level over it, and the AOI's turbines as turbines (turbine3d.ts; red when the tip reaches a surface), read from
  the AOI even with the Turbines section closed.

## Speed: what the slowness diagnosis found and fixed (26 Nov 2026)

A diagnosis run (headless Edge, scratch copy, Site D V2) found, and this fixes:
- Airports fired the runway list request in a loop (312 in 33 s in 3D): `ensure()` only stopped for a finished list,
  so every change while loading started another and threw the last away. Now one request; the runway layers are only
  re-set when what they show changes.
- Opening any AOI froze the page 1-1.5 s working out the nearest transmission line (every line against every outline
  edge). Now lines that cannot beat the nearest so far are skipped by their boxes (the same answer; tested against the
  old way): 0.2 s at most at Site D.
- Native vegetation / Planning / Cultural heritage / Telecom headlines and the legend's AOI order summed areas on the
  page (0.6-8 s freezes). Now in a worker (reference/areas.ts); the same sums.
- The AOI's ground heights (2-7 MB) were fetched up to four times: one shared request per boundary in the page
  (terrainGrid.ts), and the server keeps its last four answers.
Not done yet: duplicate landowner and AOI-list requests on opening, the AOI list carrying abandoned AOIs' outlines,
reference reads that block the server briefly, 3D turbines' shapes (1.1 s for 128) and property tiles in towns.

## Airports one size per airport; smoother wind maps; 3D airspace and wheel (owner, 26 Nov 2026)

- A runway with no choice of its own takes its airport's (Lethbridge's crossing runway was sized before sizes went per
  airport); choicesOf fills it in from the airport group.
- Wind maps (and other raster maps) are blended between cells ('linear'): square cell edges looked jagged, above all in 3D.
- The 3D airspace is one sheet drawn without the ground's depth (parts under the ground, or within 5 m of it, are left
  out of the mesh), under the turbines: where it lay close to the ground the ground's small bumps cut it into blobs.
- Close to the ground (under 600 m) the wheel flies a quarter of the way to the ground spot under the mouse each notch
  (never below 2 m): the map's own zoom only crept forward a little.

## Runway pieces joined; airspace with walls; a shorter Airports section (owner, 26 Nov 2026)

- Vicmap cuts runways where they cross (Lethbridge: four lines for two runways), so each piece got its own surfaces.
  The server joins pieces of one runway (geometry/runways.ts joinRunwayPieces): within 8°, pieces meeting at a point,
  in line (each end within 40 m of the other's line, up to 120 m apart), or drawn twice side by side (up to 80 m apart,
  overlapping over half the shorter). Across Victoria 447 pieces became 215 runways; two pairs of parallel runways
  about 100 m apart stay separate. Sizes saved on pieces move to the joined runway.
- The 3D airspace has walls from its outer edge down to the ground, so it reads as a solid shape (the aviation
  diagrams' slab, cone and wedges).
- The Airports section: headline, three numbers (airports nearby, sized, turbines too tall), 3D view, one hint and a
  compact legend (long words on hover); the buffer distance, what red means and the guidelines under More.

## Draw a runway; the wheel in 3D; smooth red edges (owner, 26 Nov 2026)

- "Draw a runway" (Airports): two clicks are its ends (at least 100 m apart); the ground heights at both ends are read
  from the local elevation file; it is kept with the AOI's runway choices as a farm strip named "Drawn runway" and its
  card opens (any size can be chosen; clearing the choice removes it). Drawn runways count as airports of their own.
- In 3D the wheel flies a quarter of the way to the ground spot under the mouse at any height (straight on over the
  sky): the map's own zoom crept forward close up.
- The red zone is drawn as one shape (land.ts runwayZoneShape): rows of red cells next to the outline of the surface
  that made them red are grown half a cell and cut along it, so the red edge follows the dashed line there; edges set
  by the ground keep their cells. Drawing only: the land rule keeps the cells.

## 2026-11-26 — Planning info, clearer zones, land use fixed, ellipse words folded

- Each planning overlay row in the legend (and each zone family) has an "i": the overlay's full name, its planning-scheme clause, what it tends to mean for a wind farm, and links to Planning Schemes Online and VicPlan (`legend/planningCodes.ts`). A general guide; the schedule sets the detail.
- Planning zones and overlays drawn stronger (owner: "you cant really tell your in a zone at all"): brighter family colours, fill 0.22 → 0.4, 2 px outlines in the family colour. Rural zones get a light fill (0.2) instead of outline only (replaces REQ221).
- Land use showed everything as "Other / unclassified": the catalogue's category values were upper case while the data is mixed case. Values now match the data; Aquaculture and Horticulture Fruit and Vegetable Crops added.
- The spacing-ellipse explanation under its checkbox is a "What the ellipses mean" drop-down.

## 2026-11-26 — Landowner parcel matching no longer holds the server

- Opening a big AOI (one variation with two very large properties, ~7,000 parcels in their boxes) held the server for ~40 s matching parcels to properties (two polygon cuts per parcel against the whole property), so ground heights and everything else waited. `shareInside` (geometry/land.ts) now reads each parcel's share from points (7×7, then 40×40 when partly inside) against a banded point-in-area index, in lon/lat, and works out hectares only for parcels with some inside. Same parcels kept; ~0.5 s per big property.

## 2026-11-27 — A busy or stuck server no longer stops a coworker's Web GIS opening

- A coworker's copy "appears to not be opening up". The likely cause: the old version froze for 40 s+ on a big AOI (landowner parcels, fixed 26 Nov), and the launcher's 2-second health check then read the busy server as "another program is using port 8800" and gave up; "Stop Web GIS" read it as "not running", so the stuck copy could neither stop nor update.
- launch.mjs now finds the Web GIS server holding the port (its kept pid, or the port's owner whose command line runs server\src\main.ts — nothing else is touched), waits up to a minute for it, and if it still does not answer stops it and starts a fresh one (bringing in any waiting update). Stop does the same. Tested against a stand-in server that holds the port and never answers.
- The server logs any answer slower than 3 s to its log (private\logs\server.log on a coworker's laptop).
- READ ME FIRST gains "If Web GIS does not open". A copy installed before this update still has the old launcher: restarting the laptop clears it, after which opening Web GIS brings this version in.

## 2026-11-27 — Turbines: 3D view with turbines you can pick up and move

- Owner: "pick up a turbine and move it around in 3D", "in the turbines section", "with all the available land and all that". Turbines has a "3D view" button (when there are turbines): the shared 3D view (topography/view3d.ts) with the turbines at true size (turbines/turbine3dMap.ts); the section's flat layers (free land, constraints, keep-out areas, ellipses) lie on the raised ground and keep their switches. Pressing on a turbine's tower, nacelle or blades (or its base marker) and dragging moves it: the 3D shape follows the mouse, the drag marker and ellipses show as on the flat map, and letting go saves the move (Ctrl+Z undoes). Down to eye level / Back up in the air as in Airports; at eye level a press on a turbine picks it up instead of looking round (view3d set3dGrabTest). Leaving the section ends its 3D view.
- Handbook ideas, wetland status and bat roost data written up in docs/reference/handbook-ideas-2026-11.md (not built).

## 2026-11-30 — Topography: "Down to eye level" stands at the clicked spot

- Owner: after clicking a spot (the viewpoint dot), "Down to eye level" "wont go to this exact spot": it dropped the camera straight down where the camera was, often kilometres away. With a viewpoint chosen it now stands 1.7 m above the ground at the dot, keeping the direction the view faces (view3d eyeLevel takes the spot). Without a viewpoint, and in Airports and Turbines, it still goes straight down where the camera is. Checked on the scratch copy at Site D: 0 m from the dot.

## 2026-11-30 — Bureau of Meteorology roses applied to every AOI layout

- Owner: "can you make all the wind roses from the BOM". The Bureau rose was applied only when an AOI was opened, so 15 live layouts still had a typed/old-app direction (11), a Global Wind Atlas rose (3) or none (1). Each was given its Bureau of Meteorology 150 m rose through the app's own route (`POST .../wind/bom`, replace on), each as a new version labelled as the Bureau rose (undo from the AOI's history). Layouts whose direction had been typed by hand (Site D V2, V3) were already on the Bureau rose and keep their typed direction. All 19 live layouts now use the Bureau rose; one binned layout was left alone. The new dominant direction turns each layout's spacing ellipses, so some turbines may now show spacing problems.

## 2026-11-30 — Grid shown as "Connection"; constraint rows highlight on hover

- Owner: "change the grid to be called connection". The section is shown as Connection everywhere a user sees it (section grid, exports, slides, glossary, version labels from now on); internal ids, routes and saved fields stay `grid`. Versions already labelled "Grid" keep their label.
- Owner: "if I hover over these in the legend then can you highlight them on the map": hovering an available-land constraint row (map legend or the Turbines list) lights that rule's land: a yellow wash under a white edge and a 3 px yellow outline. Unticked rows do not highlight.

## 2026-11-30 — Bird and bat drawings in Birds & bats

- Owner: "look at the bird and bat drawings that antigravity did and put them in". Antigravity's set (`C:\Users\ari.dettmann_bec\code\bird-icons\gemini\`, 23 Nov 2026: 58 line-art SVGs with a manifest by scientific name; its README says the art is original; no watermark or credit) is bundled in `app/web/src/reference/fauna-art/`. Each species of concern row shows its drawing (22 px, in its concern colour), matched by scientific then common name; all 58 species match. The SVGs hold only shapes (no scripts or links). The map dots and the legend rows are unchanged.

## 2026-11-30 — Native vegetation: the Communities list starts open

- Owner: "communities should be expanded by default". In the Native vegetation section the "Native vegetation communities" layer's Communities list opens when the section shows (`categoriesOpen` in sections/sectionLayers.ts). Once the user closes it, it stays closed for the session. Other layers' lists are unchanged.

## 2026-11-30 — Next steps is the last section

- Owner: "next steps should go last of the sections". Next steps moved after Topography in the section grid (`SECTION_TILES`, AoiView.tsx; the one list sets the order everywhere). Slides now name Topography properly (it showed the raw id).

## 2026-11-30 — Landowners: part-property pieces no longer left out

- Owner: "why is there a gap in the landowner section" (on one AOI). The gap was a property the AOI uses only part of ("Use part of a property": a piece made of 28 of its 81 parcels). The landowners route counted only whole properties, so the piece got no fill, no outline and no row. It now lists such pieces, draws the saved part (not the whole property), and the parcel list, title status, order list and titles export use the chosen parcels (all parcels if the saved parcel ids no longer match).

## 2026-11-30 — Native vegetation: every map colour has its legend row

- Owner: "the legend doesn't show the orange native veg". At zoom 10-11 the tiles carry no bioregion, so a community's legend row was keyed by EVC number alone; an EVC that is Endangered in one bioregion and Vulnerable in another (e.g. Herb-rich Foothill Forest, EVC 23, at Site D) got one red row while the map drew the Vulnerable patches orange. Without a bioregion the key is now EVC plus status, used alike by the map, the legend rows, hover, hide/Only and the AOI area sums. A community hidden at those zooms under the old key shows again.

## 2026-11-30 — Batch: substation layouts, Topography editing and lens, existing-turbine ellipses, Crown land and roads, bird icons on the map

- **Collector substation layouts (Connection).** Owner: a substation layout for the internal collector substation (33 kV to usually 132 kV), "give options", "just for the collector substations at the moment". A proposed substation gets a layout: 33/66 kV (80 x 70 m), 33/132 kV (120 x 100 m, default), 33/132 kV large (150 x 120 m), 33/220 kV (160 x 140 m, with STATCOM), Custom (20-500 m), or None. Drawn as the rotated fence, a dashed 20 m buffer (estimate) and blocks for the HV bay/busbar, transformers, 33 kV switchroom and control building; rotate by angle, +/-15 deg or "Face the connection"; drag moves it. Saved as optional `layout {option, angle, lengthM?, widthM?}` on the substation (server checks it); exported as `substation_footprints`. Sizes are preliminary, from Golden Plains (2017 EES referral), Meering West (EPBC 2025/10364) and Southland NZ (EPA fast-track Appendix S); research summary in this chat 30 Nov 2026.
- **Topography 3D: Edit turbines and Spacing ellipses.** Owner: "an edit button so that we can move the turbines around in the 3D view", "the option to show the ellipses in the 3D view". "Edit turbines" lets turbines be dragged (move only; viewpoint clicks pause while editing; ends on leaving Topography or 3D). "Spacing ellipses" (off by default) draws the proposed turbines' ellipses in Topography's own layer.
- **Street View lens.** Owner: "look at the lens of the google street view and see if we can recreate its view". Ticking it puts eye level at 2.5 m (car roof; Google publishes no height: estimate) with a 90 deg horizontal field of view (Street View's default, confirmed), shows Street View's heading/pitch/fov and opens the same view in Google Street View on request (public link, no key).
- **Existing turbines' spacing.** Owner: "put the ellipses on turbines that already exist ... like on operational wind farms". With the ellipses option on, existing turbines within 10 km of the AOI (RenewMap `wind-turbines`) get ellipses: operating grey dashed, under construction lighter dotted; each by its own rotor, along the AOI's wind. The spacing check and the generator do not yet consider existing turbines (follow-up).
- **Crown land and Road reserves (Planning, off by default).** Existing tiles (Vicmap Crown land tenure areas; road casement areas), lighter styles so the imagery shows.
- **Bird and bat drawings on the map.** From zoom 11 each record shows its species' drawing on a white disc ringed in its concern colour; dots further out. The Brolga sightings layer still uses dots.

## 2026-11-30 — Layout: neighbouring properties never share a colour

- Owner: "make sure that 2 properties in the layouts section if they are next to each other then that they don't have very similar colors". Properties that touch, overlap or sit within 20 m (measured in metres) are neighbours; the neighbour graph is coloured largest-degree first from 10 clearly separated colours (every pair over 26 dE, clear of the hover, identify, editor and problem colours). Each property keeps its usual (PFI-hashed) colour unless a neighbour has it, so colours stay stable between visits. Colours are not saved (aoi/propertyColours.ts).

## 2026-11-30 — Web GIS starts by itself and comes back if it stops

- Owner, after "127.0.0.1 refused to connect" following a laptop restart: "make it so that the webGIS will never do this ... I want it to be independent. also on other computers". A user-level Task Scheduler task (no admin; at sign-in and every 5 minutes, hidden) runs a watchdog that checks /api/health every minute (10 s limit) and acts only after 3 missed answers in a row: nothing on the port → start; a Web GIS server (its command line runs server\src\main.ts) → stop and start; anything else → left alone and logged. One watchdog at a time; never opens a browser. Owner's copy: `tools/keep_running.mjs` (remove: `node tools/keep_running.mjs remove`), log `logs/watchdog.log`. Coworker installs: the installer registers "Web GIS (keep running) - installed copy"; "Stop Web GIS" keeps it stopped until Web GIS is opened again or the laptop restarts; "Turn auto-start off/on.cmd" in the install folder (off stays off through updates). Restart tested on scratch ports (about 2.5-3 minutes).

## 2026-11-30 — Connection: "Add a substation" button

- Owner: "we need an add substation button" (adding by double-click was not discoverable). "Add a substation" beside "Draw a connection route" (primary while there are none): crosshair and a hint; the next map click adds the substation with the default 33/132 kV collector layout and opens its card. Esc, "Stop adding", leaving the section, a layout edit or starting a route cancels. Double-click still works.

## 2026-11-30 — Section order; Grid is called Grid again

- Owner: "Layout, dwellings Wind, Brolga and wetland, native veg, bird and bat, airports, telecom, cultural heritage, Turbines, Connections, topography, Next steps", with Regional context, Planning and Landowners "at the end but before next steps". `SECTION_TILES` (aoi/AoiView.tsx) now runs Layout, Dwellings, Wind, Brolga & wetlands, Native vegetation, Birds & bats, Airports, Telecom, Cultural heritage, Turbines, Grid, Topography, Regional context, Planning, Landowners, Next steps; the section grid, the "on the map" list and the full tile list follow it.
- Owner: "I think change the name back to Grid". Everything that named the section "Connection" (section grid, exports, slides, glossary, version labels and change names) says Grid again; words describing the thing ("connection route", "Face the connection") stay. Versions saved as "Connection" earlier today keep that label.

## 2026-11-30 — Existing turbines' spacing limits the free land

- Owner: "the turbine ellipses should affect the available land constraint". New land rule "Existing turbines’ spacing" (`existingTurbines`, settings.rules, on/off only): the union of the spacing ellipses of the operating and being-built turbines within 10 km (RenewMap `wind-turbines`; each by its own rotor, 8D along the AOI's wind and 3D across, at least the AOI's minimum; the ellipses as drawn, as polygons just covering them) is not free land. On by default, saved AOIs without the setting included; listed in "What limits the land" and "Show available land constraints" (own colour, hover highlight) only where an ellipse reaches the AOI; switched off there like other rules. "Why can't I put one here?": "Inside the spacing of an existing turbine at <farm>". Existing turbines are now read for the AOI whenever the Turbines engine runs, ellipses shown or not.
- While on, the problem check flags a proposed turbine inside an existing turbine's ellipse or closer than the minimum ("This turbine is inside the spacing of an existing turbine (<farm>), 441 m away."), and "Fill the free land" treats existing turbines as fixed neighbours. Only the existing turbine's own ellipse counts (a proposed turbine's larger ellipse may still reach an existing turbine). The export's free land and constraints include the rule. Site B (scratch copy): 44 operating Site B turbines (125 m rotor) within 10 km; the rule takes 295 ha; free land 3,945 → 3,783 ha; 6 of the 77 saved turbines are flagged.

## 2026-11-30 — Bird icons fan out and get a new look; owner-QA fixes; clearer ellipses

- Owner: "if they are overlapping can you show lines coming off the point and show all the birds", "make the birds a bit bigger and get rid of the white circle background and replace it with a small white outline", "maybe internal should be white as well". From zoom 11 (2D) records closer than one drawing fan out on a circle or spiral round a dark dot at their true spot, with thin legs (reference/faunaSpider*.ts); hover and click behave as the originals; the dot's card lists the records there. Drawings: white silhouette, lines in the concern colour, thin white outline (dark for bats), 1.35x bigger, no disc.
- Owner QA fixes: legend hover cleared on AOI/variation change and when its row goes; "Back to the flat map" returns to the view before eye level; highlight filters in expression syntax (map/highlightLayers.ts); substation card beside the footprint and opening again; Street View lens field of view only at eye level, sight lines at 2.5 m with the lens on; "Zoom in to see road reserves"; long community names cut with the full name on hover.
- Owner: "the ellipse lines need to be thicker", "I still can't see any ellipses" (existing turbines' grey dashes were hidden under the planning fills): ellipses thicker and zoom-scaled with a dark casing; proposed solid amber; existing operating white long dashes, being built light-grey dots, drawn above planning fills.

## 2026-11-30 — Existing turbines' ellipse size can be changed

- Owner: "can you make the operating turbine ellipse size be editable as well". In Turbines > More > What limits the land, the "Existing turbines’ spacing" row shows "8 × 3 rotors"; clicking it opens two boxes (rotor diameters along the wind, 1–15, and across, 1–10; steps of 0.5; defaults 8 and 3) with the metres for the most common rotor nearby ("≈ 1,000 m × 375 m for a 125 m rotor") and, where any are near, "Count turbines being built" (on by default; operating ones always count). Never less than the AOI's minimum distance, never shorter along than across. Saved as `settings.rules.existingTurbines = { on, alongD, acrossD, building }`; older saves get 8, 3 and true; the server rejects values outside the limits and rounds to 0.5. Auto-saves and undoes as "Land rules".
- The same size draws the existing ellipses and drives the land rule, the problem check, Generate layout's fixed neighbours and the export (its distance column says "8 × 3 rotor diameters along × across the wind"). Turbines with no rotor in the data use the AOI's rotor at this size (no longer the AOI's spacing set by hand). Turbines being built that do not count are still drawn, and the legend says they are not counted.

## 2026-11-30 — Topography: "Edit turbines" opens the Turbines section

- Owner: "there should be a button in the topography section that says edit turbines. if you click it it will take you to the turbines section so you can edit". Topography's in-place 3D edit toggle ("Edit turbines" / "Done editing", move-only dragging) is gone. "Edit turbines" is now a plain button, shown whenever the AOI has turbines (flat map and 3D), that brings the Turbines section to the front (switching it on if it was off). From Topography's 3D view the Turbines section opens in its own 3D view at the same camera: the Turbines 3D view takes the shared 3D view over before Topography lets go (and now always ends Topography's 3D view when it comes on, so "Back to the flat map" there really goes flat). Spacing ellipses and everything else in Topography are unchanged.

## 2026-11-30 — Birds & bats: one numbered bird per spot, spread out on click

- Owner: the always-on fans were "a bit of a mess" where many birds share a point; agreed design ("Yes, build it"). From zoom 11 (2D) records at one place, or closer than one drawing at the current zoom, show one drawing: the spot's most concerning species (a picked species first, then Probable before Precautionary, then most records, then name), with a small dark count badge (white bold number, white outline) on its top-right corner; a lone record has no badge. Zoomed out, nearby points merge; zoomed in, they split (worked out again when the map rests, from the records in view). Resting the pointer on a numbered bird lists its species with counts. Clicking it spreads that spot's records round it with legs (circle, spiral for many); each spread bird hovers and clicks like any record (card, legend link). A click elsewhere, Esc, a zoom that changes the spot's records, or another AOI / section folds it back; one spread at a time; its clicks come before any section's own map clicks. Hovering a legend species rings every numbered bird holding it. 3D unchanged (reference/faunaSpider*.ts).

## 2026-11-30 — 3D: detail where you look

- Owner: "for this 3D view the map detail is quite bad. but I also don't want to crash the page", "try and only load what I am looking at". After a wheel, swing or eye-level move `placeCamera` put the map's middle 100 m ahead in the air, so MapLibre judged detail from a camera ~34 m above it (only 16 imagery tiles; z10-12 at 4-13 km). The middle now goes where the line of sight meets the ground (camera unmoved): 115 tiles, z14-15 at 4-13 km, heap ~59 MB, idle ~1 s at Site D. 3D-only tile detail is capped at one zoom level above MapLibre's own (uncapped at eye level it reached 2,524 tiles); a "High detail (uses more memory)" tick box raises it within that cap (168 tiles). No WebGL context loss in tests.

## 2026-11-30 — Native vegetation: every patch from zoom 10

- Owner: "if I zoom in to native veg then more veg appears. can you try and make it all load?" The tiles had low-zoom bands: zooms 7-9 kept patches of 25 ha and more, zooms 10-11 only 2 ha and more (at Site B, 76 of 1,029 patches; 89 % of the state's 2.39 M patches are under 2 ha). Rebuilt as `native-vegetation-all.pmtiles` (old file kept): every patch with all fields (bioregion included) at zooms 10-13; tiny patches thickened slightly so the tile grid does not drop them (none lost in two checked windows); not drawn below zoom 10, where the section says "Zoom in to see native vegetation communities". AOI areas still come from the unchanged shapes. 334 MB (was 273 MB), build 1 h 58 min. Worst case: zoom 10 over the far west (about 190 k patches in view) takes 0.3-0.9 s of background work per pan; no "struggling" notice.

## 2026-11-30 — Airport buffer only with Airports in front

- Owner (SF 02 Lismore): "why is there an airport buffer even though the airport section is not highlighted". Airports was switched on behind Layout, and every switched-on section draws its layers, so Airports' 5 km rings covered the layout; the AOI's own airport buffer also stayed drawn after Airports left the front. Section layers can now be front-only (`frontOnly`, `sectionLayerDrawn`): the airport buffers draw, and are listed in the legend, only while Airports is in front. Airport points and runways still show while it is on.

## 2026-11-30 — Regional context: Renewable Energy Zones

- Owner: "in regional context can you add the REZs in as well". The existing `rez-2026` layer (VicGrid's six zones, DataVic `rez_2026`, downloaded 21 Oct 2026; licence not recorded at download) is on in Regional context as "Renewable Energy Zones (VicGrid 2026)" with zone-name labels, and the section says "In REZ: …", "Partly in REZ: … (N ha of the AOI)", "Nearest REZ: …, N km" or "No REZ within 100 km" (metres in EPSG:7855). No offshore zones locally.

## 2026-11-30 — Airport default buffer: 3 nautical miles, then 5.6 km

- Owner: "change the airport default buffer to 3 nautical miles". The airports land rule's default distance is now 5,556 m (3 nautical miles; was 5,000 m), set once in `@webgis/geometry/rules` (`AIRPORT_DEFAULT_M`, `RULE_INFO.airports.defaultM`). Only the default changed: a saved AOI keeps the distance stored with it, and every AOI saved so far stores one (23 at 5,000 m, 3 at 550 m on 30 Nov 2026), so none moves to 3 nautical miles until someone types 5556 in Airports; nothing was migrated. New AOIs, and saves with no airport distance, get 5,556 m. Whole nautical miles read "3 nautical miles (5.6 km)" in the legend row, the headline, the land roll-up and the "why not here" words (`airportDistanceWords`); the Airports distance box says "Default 3 nautical miles (5.6 km)". The home map's fixed `airport-buffers-5km` tiles (5 km circles) are unchanged and not rebuilt; the Airports section draws the AOI's own distance instead. Runway obstacle surfaces, the 2 km runway replacement, the 3 km airport-point match and the 1 km runway grouping are unchanged. Preliminary prospecting information only.
- Later the same day the owner changed it again: "the new default should be 5.5km", then "sorry 5.6". The default is now exactly 5,600 m, shown as "5.6 km" (`AIRPORT_DEFAULT_M = 5600`, still the one shared constant). This replaces the 3 nautical miles above: the nautical-mile wording (`airportDistanceWords`, `NAUTICAL_MILE_M`) is gone, and airport distances read as ordinary metres/km again (`distanceWords`: "5.6 km", "5 km", "550 m"; a saved 5,556 m reads "5.556 km"), including the "why not here" words ("Within 5.6 km of an airport"). The Airports distance box says "Default 5.6 km". Existing saved AOIs are not migrated: each keeps its stored distance; only new AOIs and saves with no airport distance get 5,600 m.

## 2026-11-30 — Native vegetation reads 5 km around the AOI, Brolga & wetlands 10 km

- Owner: "the area around the AOI that you retrieve data should be 5 km for native veg and 10 km for brolga". Both distances are set once in `@webgis/geometry/rules` (`NATIVE_VEG_REACH_M = 5000`, `BROLGA_REACH_M = 10_000`, words from `withinWords`: "within 5 km", "within 10 km"), used by the browser and the export. Distances are from the AOI boundary.
- **Native vegetation** (was: the AOI only, no reach). The section reads the communities within 5 km once and says what is on the AOI (unchanged lines) and then "Endangered within 5 km of the AOI (AOI included): … — N ha in all" and "Other mapped vegetation within 5 km: …" by status. The 5 km area is the AOI grown by 5 km (`aroundArea`, arcs within 2.5 m; under 0.1 % from the exact area). The legend's AOI order shares the same read. Where 5 km around is more than the server answers at once (20,000 shapes: Site E Area, 89,600 ha; the 57,000 ha Site D variation already failed for its AOI alone), the section falls back to the AOI alone and says "Too much native vegetation within 5 km of this AOI to read at once". The map draws no search-area outline for either section (none existed), and the "In and around the AOI" export still cuts native vegetation to the AOI.
- **Brolga & wetlands** (was 5 km for everything: wetlands, breeding records, sightings, flocking and published areas). Everything is now 10 km (`WETLAND_SEARCH_M = BROLGA_REACH_M`), including the export's Wetlands and Brolga part. Wetlands and sightings had the same distance, so one value covers both. This is wider than the handbook's 5 km assessment area (Group B choices, 21 Nov 2026), so wetlands 5-10 km out are listed to check as well; they cannot change the free land (the largest setback is 900 m and the 2 km home range plus 900 m stays inside 5 km). Records are still counted by the boundary's box plus 10 km, as before. Flocking and published areas are still drawn 25 km around.
- **Speed.** Area sums are now worked out by halving the area's box until each half has few, small pieces (`insideHaByGroup`), the same hectares to 0.0004 ha: Clipper's cost grows with the square of the pieces in one operation, and 5 km of native vegetation around Site K (10,317 patches, one of 108,000 points) took 26 s that way, now 5 s; Site C 5.3 s, now 1.2 s.
  Native vegetation 5 km on real AOIs (scratch timings, read-only, server reader plus the sums): Site B 8,529 patches, read 2.5 s, AOI sum 0.3 s, 5 km area 0.3 s, 5 km sum 1.0 s; Site C 6,998 patches, 2.6 / 0.8 / 1.7 / 1.6 s; Site D V2 8,228 patches, 3.0 / 2.4 / 1.7 / 5.1 s (its AOI sum alone took about 21 s before). The sums run in the area worker, off the page.
- **Brolga 10 km speed.** Deciding which wetlands are within 10 km looked at every wetland corner against 41 × 41 cells: 0.4 s → 2.2 s at Site B. Each wetland is now first settled from its box (its middle's distance to the boundary edges, give or take half its diagonal), and a long distance looks only at the cells that hold edges (`BoundaryIndex.edgeDistance`); the same wetlands and setbacks as before. Wetlands within 10 km (5 km before): Site B 866 (419), 70 ms (148 ms at 5 km before); Site M 865 (473), 76 ms (175 ms); Site D 57,000 ha variation 1,808 (904), 0.8 s (0.6 s); Site E Area 253 (180), 0.16 s. Free land with the wetlands rule is unchanged to 0.001 ha at Site B, Site M and Site D (57,000 ha); the land worker takes 0.9 s instead of 0.6 s at Site B.
- Other sections are unchanged: Birds & bats 5 km, Cultural heritage places 2 km (sensitivity on the AOI), Planning and Telecom on the AOI, Airports looked for at 25 / 50 / 100 km, Regional context projects 10-100 km (50 km default) and REZs 100 km, Grid 35 km, Dwellings 2 km, existing turbines 10 km, runways 16 km. Preliminary prospecting information only.

## 2026-11-30 — Golden Plains 2023 Brolga areas on by default

- Owner: the "Golden Plains 2023 Brolga setbacks" land rule should be on by default, "like the Brolga flocking areas", since it is a turbine constraint (confirmed: "Yes, turn it on"). `RULE_INFO.brolgaGoldenPlains.defaultOn` is now `true` (was `false`) in `@webgis/geometry/rules`, the one place the browser, the land worker and the server take it from (`defaultRules`, `newAoiRules`, `normaliseRules`). Unlike the flocking areas it keeps its switch ("Use the published Brolga areas (Golden Plains 2023)" in Brolga & wetlands). Willatook 2026 stays off by default.
- **Saved AOIs keep what they stored.** Every live saved version stores the rule explicitly (counted read-only in the Shared store, latest version of each variation, 30 Nov 2026): 19 variations off, 1 on (Site J); only 6 abandoned or binned saves lack it and would read as on. So no open AOI changes; a brand-new AOI, or a save without the setting, starts with it on. No migration.
- The Brolga & wetlands section now reads a version's rules through `normaliseRules` when the Turbines working copy is not loaded (it read the raw saved rules), so it shows the same on/off as the Turbines roll-up and the server for a save without the setting.
- **Speed (scratch timings, read-only, `LandSession` as the land worker runs it, median of 3 cold runs):** its shapes were already fetched with every AOI (only the category rules wait until on), so on by default adds no request. Site J off 630 ms / on 516 ms (11 pieces, 3,093 ha kept out); Site B 1,546 / 1,446 ms (5 pieces nearby, 0.6 ha on the AOI); a made-up 145,000 ha box over every Golden Plains piece (35 pieces, 4,203 corners, real index shapes) 19.4 / 14.3 s. Being on is no slower (less free land to build); switching it on in an open session costs the usual recompute of the free land (0.1 s at Site J, 4.5 s for the 145,000 ha box). AOIs away from Golden Plains get no pieces and are unaffected.

## 2026-11-30 — Turbine packing rewritten: the most turbines the free land takes

- Owner: "I'd like to do a rewrite of the turbine packing calculation. So packing the turbines in the optimal layout according to the available land". After a study with measured options: "Yes, build it". On keeping the old method selectable for a release: "Just replace the existing one. I don't need the old one."
- **What was wrong with the old method** (regular triangular grids over the whole AOI, then patching): the free land of a real AOI is in many pieces (Site D: 525, 253 of them under 1 ha) and a turbine needs only its centre on free land, so the pieces' edges matter more than their area and a rigid grid cannot use them (on the three AOIs looked at, 3 to 20 of its turbines sat on an edge). Its 30,000-site limit counted every grid point in the AOI's bounding rectangle, on land or not: at Site D it ran out after 10 of 66 grids and the extra-site step never ran (178 turbines; 210 with the limit lifted). The "boundary points" of spec 03 were never created in the code. Small changes in the land swung the count (Site C 49, but 51 after removing the pieces under 1 ha).
- **What it does now** (`app/geometry/src/turbinePacking.ts`; spec 03 "How generation works"): candidate sites (best regular grids, an even fine grid, points along the free land's edge and at its corners, sites touching kept turbines), a first fill, then 20,000 counted, seeded moves that swap one turbine for two wherever possible and never accept a smaller layout. The same input gives the same layout.
- **The owner's choices** (all as recommended): best = the most turbines obeying the ellipses, kept turbines and existing wind farm turbines; free-form layouts, not rows; turbines allowed right on the edge of free land (no stand-off: 25 m would cost 6-17 % of the turbines); every piece of free land counts however small; the 150 m "wind" map is not optimised on (it may hold a price-adjusted value, not wind speed); the site score stays a tie-break and only with terrain screening on; a fixed search of about 2 seconds with no setting, a 20-second limit that returns the best so far, and a coarser grid of sites by itself on very large land (memory within about 32 MB); a fresh fill each time (non-kept turbines are replaced; Undo brings them back). Existing turbines are treated as decided earlier today (only the existing turbine's own ellipse counts).
- **Not built:** "prefer straight rows" (a few turbines fewer, tidier in open land). With the old method gone there is no method setting to hang it on, so it would need its own stored setting and control; left out as not cheap. The measured cost was 0-4 % of the turbines.
- **Old against new on real AOIs** (30 Nov 2026; read-only from the Shared store, latest version of each active variation, the app's own free land and problem check, fresh fill with no kept turbines unless said; old = a scratch copy of the replaced code; every layout had 0 problems and the new one came out identical on a second run):

  | AOI | Free land (pieces) | Old | New | Change | Old time | New time |
  |---|---|---|---|---|---|---|
  | Site D (largest variation) | 5,226 ha (525) | 178 | 281 | +58 % | 0.15 s | 5.1 s |
  | the same with its 1 kept turbine | | 179 | 282 | +58 % | 0.08 s | 4.5 s |
  | Site K | 7,455 ha (22) | 142 | 165 | +16 % | 0.41 s | 1.8 s |
  | Site J | 3,211 ha (17) | 79 | 91 | +15 % | 0.44 s | 2.3 s |
  | Site C | 1,983 ha (14) | 49 | 62 | +27 % | 0.16 s | 3.1 s |
  | Site F | 1,652 ha (34) | 58 | 70 | +21 % | 0.14 s | 1.7 s |
  | Site H | 2,035 ha (6) | 50 | 57 | +14 % | 0.13 s | 2.1 s |
  | the same with its 1 kept turbine | | 49 | 57 | +16 % | 0.16 s | 2.2 s |
  | Site B | 1,679 ha (6) | 48 | 55 | +15 % | 0.15 s | 2.3 s |
  | the same with its 48 kept turbines | | 49 | 49 | 0 | 0.05 s | 0.1 s |
  | Site B | 309 ha (11) | 17 | 21 | +24 % | 0.02 s | 1.1 s |

- **What to expect:** the headline MW rises the next time an AOI is filled (Site D 1,210 MW to 1,911 MW); nothing saved changes until someone presses "Fill the free land again". Layouts are irregular and most turbines sit on an edge of free land (Site K in the study: 71 of 165, against 4 of 143 before). A rough wake indicator (Jensen / Park, for comparing layouts only, not an energy yield) rises a little with the tighter use of the land: Site D 13.2 % to 17.7 %, Site C 16.9 % to 17.7 %, Site K 23.7 % to 23.8 %. A turbine on an edge becomes a problem as soon as a rule's distance grows; the problems list says so and a refill fixes it.
- **Other options measured and dropped:** finer regular grids alone (750 instead of 66) placed 8-43 % fewer than the old method; many sites with a simple fill and no search ranged from 10 % fewer to 33 % more; a search ten times longer added 0 to 2 turbines.
- **Tests:** `app/geometry/test/turbinePacking.test.ts` (0 problems, the same layout twice, kept and existing turbines, a site score never costs a turbine, land with no edge lines, the time limit, 500 pieces over 40 × 30 km within its time and memory) and `packingFixtures.ts`, which keeps the replaced generator's counts on 5 made-up shapes and 12 random ones: the packing must never place fewer (it places 1 to 14 more). Preliminary prospecting information only: not wake-optimised.

## 2026-11-30 — Saved turbine layouts to switch

- Owner: "Can you make it so that I can create an alternate wind turbine layout if I want?" Asked how, the owner chose "Saved layouts to switch": keep several named turbine layouts on the same land in one AOI variation (e.g. "Layout A", "Layout B"), with a picker in the Turbines section to switch between them and compare turbine counts and MW.
- **Built:** a row of buttons at the top of Turbines, "Layout A · 69 · 469 MW" per layout, the shown one highlighted; click to switch, double-click or the pencil to rename, × to delete (never the last; Ctrl+Z brings it back), "+ New layout" copies the shown one ("Layout B", "C", …; at most 12). Each layout has its own turbines (kept flags, ids) and its own turbine model and spacing, so a layout can try a different machine; land rules, keep-out areas and the wind stay with the variation because they describe the land. Every change saves itself as a version (label "Turbine layouts") and undoes with Ctrl+Z.
- **Stored so nothing else has to change:** the shown layout stays in the version's `turbines` and `settings.turbine`, which every other part (problems, legend, Topography, 3D, KMZ, Airports, exports, the land worker) and older app builds on coworker computers already read; `turbineLayouts` holds the names, the order, the active id and the other layouts. A version without it reads as one "Layout A"; no migration. Chosen over keeping every layout only in the list because the list-only form would have meant changing every reader of `turbines` (server export included) and older builds would have seen no turbines. Details: docs/aoi-model.md "Turbine layouts (as built, 30 Nov 2026)".
- **Exports:** the shown layout, named in the README ("Layout “Layout B” (the active one; not exported: Layout A)") and in a `layout` column of the turbines layer; the Google Earth KMZ adds the layout's name to the file when there are several. Preliminary prospecting information only.

## 2026-12-03 — Cultural heritage: Traditional Owner (RAP) areas

- A coworker asked the owner: "Could you please add to the Site B Map, the boundaries of Traditional Owners. Following, please find out who the Responsible Aboriginal Party is for the AOI." Owner: "find the data and put it in local files and in the [that] AOI". In Victoria that is the Registered Aboriginal Party (Aboriginal Heritage Act 2006); where none is appointed, First Peoples–State Relations / the Aboriginal Heritage Council acts.
- Data: First Peoples–State Relations' RAP areas, DataVic WFS layer `open-data-platform:rap` (12 RAPs), downloaded 3 Dec 2026 into `web-gis-data/downloads/rap-boundaries-2026-12-03/` (README.md and download.json there: request, sizes, hashes). Licence not stated by the service (DataVic open data is generally CC BY 4.0; to be confirmed). The organisations' contact fields are left out of the layer. Recognition and Settlement Agreement areas and native title determinations are not in it (no such layer on the Victorian open-data WFS).
- New catalogue layer `rap-boundaries` "Registered Aboriginal Parties (Traditional Owner areas)" (Constraints / Cultural heritage, off at home): dashed brown outline, nearly clear fill, RAP short names as labels (reference/rezLabels.ts, now shared by REZ and RAP labels). On in Cultural heritage, drawn only while that section is in front (state-wide outlines would sit over other sections' work, as the airport buffers did). Layers are global, so it shows in the Site B AOIs with no change to their store.
- Cultural heritage adds "Registered Aboriginal Party: …", "Partly in: A (x ha), B (y ha)" (with "; no RAP appointed for the other N ha — …"), or "No RAP appointed here — First Peoples–State Relations / Aboriginal Heritage Council", then "Nearest other RAP: …, N km" within 50 km (EPSG:7855 metres from the AOI boundary). The answer for the requested AOIs was checked on 3 Dec 2026 (kept out of git). Preliminary prospecting information only.

## 2026-12-03 — "What's new" button

- Owner: "can you put a whats new button somewhere on the bottom that tells you what all the updates are". Coworkers get updates through the Install folder, so this is mainly for them to see what changed.
- **Built:** a small "What's new" button in the map footer at the bottom left, after "Preliminary prospecting information only" (it wraps upwards with the footer on a narrow map, left of the legend's column and the "Suggest a change" button). An orange dot shows while this browser has not seen the newest entry (the last seen entry is remembered in localStorage, `webgis.whatsNew.lastSeen.v1`; blocked storage just brings the dot back next time). Clicking opens a panel in the middle of the screen: every update, newest first, grouped by day ("Thursday 3 December 2026"), each one plain line with an optional section tag and a short second line; entries added since the last visit say "New" (a first visit shows the dot but marks nothing New). Close with ×, Esc or a click outside; the list scrolls.
- **One file to add to:** `app/web/src/whatsNew/updates.ts` (`{ date, title, details?, section?, milestone? }`, newest at the top, plain words for a business-development user: no file names, commit hashes, personal details or landowner names). Seeded with 70 entries from 19 Nov to 3 Dec 2026, written from the commits and this file. 22 Nov 2026 is marked as the day Web GIS was shared with the team (the first install set was put in the team folder's Install folder late on 21 Nov and the Shared store moved to the team folder on 22 Nov).
- **Part of publishing:** the list is built into the web app, so a publish is: add the line, `npm run build`, then "Send update to coworkers". `make_coworker_package.py --publish` prints a reminder (never a stop) when the newest What's new date is older than the newest commit (docs/dev/coworker-setup.md, docs/dev/running.md).
- Tests: `app/web/src/test/whatsNew.test.ts` (real dates, newest first, no repeats, no file names or hashes, the milestone, the unseen dot and storage failures) and `tools/tests/test_make_coworker_package.py` (the reminder).

## 2026-12-03 — States: a start page, and Queensland (home map only)

- Owner: "I want to roll the app out to new states… build the new queensland part", "the first page you see for the app will now be which state you want to look at", "just start with layers that are similar to the categories of the vic map and then we might move to other things later". Design from the read-only Victoria-only audit (3 Dec 2026, sections 4 and 5); spec: `docs/spec/06-states.md`.
- **Start page:** "Which state do you want to look at?" with a card per state (Victoria, Queensland) and a small outline of each. Choosing one opens that state's home map. The app reopens in the state last looked at in this browser (`webgis.state`, blocked storage just shows the start page again), so the start page shows on a browser's first visit and from "State: … ▾ > Start page"; "State: Victoria ▾" at the top of the map switches state at any time (the page reloads into the other state; hidden during a layout edit so an unfinished edit is never thrown away).
- **Links and reloads:** the address bar carries the state (`#state=qld`, `#state=vic`), so a reload or a copied link keeps it. Old AOI links (`#aoi=…`, no state) open in Victoria whatever was chosen last; after the link has opened the AOI the address bar shows `#state=vic`.
- **Victoria unchanged:** the same catalogue (`catalog/layers.json`), glossary, tiles folder, API paths (no `?state=`), browser keys (`webgis.view.v1`, `webgis.place`), map start box, basemaps, AOIs and sections. Nothing Victorian was moved or rebuilt.
- **Queensland v1:** home map only. No AOI sections and no Create AOI; All AOIs says "AOIs for Queensland are coming." No address search (Vicmap Address is Victorian). Basemaps: Google satellite, Plain, Esri aerial (Vicmap aerial is Victoria's only). Layers: only sources already on this laptop that cover Queensland, rebuilt with a Queensland clip (137.9-153.8 E, 29.4-9.0 S): Geoscience Australia's Electricity Transmission Lines (national file; on at the start like Victoria's) and RenewMap's Australia-wide data centres (licensed; off at the start). Same group names, order and colours as Victoria; groups with no Queensland layers do not show. No downloads.
- **Where things are:** `catalog/states.json` (name, box, centre, default MGA zone, sections, basemaps, outline per state); `catalog/qld/layers.json` and `catalog/qld/glossary.json`; tiles in `web-gis-data/tiles/qld/`. Server: `GET /api/states`, `/api/catalog?state=qld`, `/api/glossary?state=qld`, tiles at `/tiles/qld/…`; `/api/aois?state=` and `/api/views?state=` filter (an AOI or saved view without `state` is Victorian; no `state` lists everything as before); `POST /api/aois` refuses a state other than Victoria. Builds: `python tools/build_tiles.py --state qld` (copies of the Victorian config entries named in the `states.qld` block of `tools/tiles.config.json`, clipped to the state's box; Victorian entries untouched) and `python tools/build_glossary.py --state qld`.
- **Coworker install:** Queensland's catalogue and glossary travel in app.zip (`catalog/qld/`), its tiles as `data/tiles/qld/…` in their own folder so they can be made optional later; an install without them shows Queensland as "Not installed on this computer" on the start page. Not published yet.
- **Default MGA zone for Queensland:** zone 55 (EPSG:7855, central meridian 147 E, the middle of Queensland's three zones), recorded in `states.json` only; it is not used until Queensland AOIs exist, and those should take the zone of their own centre (audit section 1). Preliminary prospecting information only.
- Tests: `app/web/src/test/states.test.ts` (start page, `#state=`, old links, storage keys, API paths, tiles folder, basemaps, the Queensland All AOIs note), `app/server/test/states.test.ts` (states list, catalogue/glossary/tiles per state, AOI and saved-view filters, no Queensland AOI creation, path checks), `tools/tests/test_build_tiles.py`, `test_build_glossary.py`, `test_make_coworker_package.py` (per-state build, glossary and install files).

## 2026-12-03 — Each AOI keeps its own MGA zone (for Queensland and NSW)

- Why: the app did every area, buffer, spacing and distance in EPSG:7855 (GDA2020 / MGA zone 55), right for Victoria. Queensland and NSW span MGA zones 54, 55 and 56 (EPSG:7854 / 7855 / 7856); 6° from zone 55's middle line, areas in zone 55 come out about 0.8 % too big and distances about 0.4 % too long. Handoff "MGA zone issue": fix before the first Queensland or NSW AOI.
- **Rule:** a new AOI takes the MGA zone of the middle of its land (zone = floor((longitude + 180) / 6) + 1, kept to 54-56; EPSG = 7800 + zone) and stores it as `crs` in its `aoi.json` ("EPSG:7856"). It never changes after that, so every version of an AOI is measured the same way. **Victoria is always EPSG:7855**, even west of 144°E, exactly as before; an AOI saved without `crs` (every AOI made before this) is EPSG:7855. The Queensland `defaultCrs` in `catalog/states.json` was left as it is: it is not needed, each AOI works out its own.
- **How it works:** `@webgis/geometry/crs` chooses the zone and holds the "working projection"; `@webgis/geometry/mga` has the proj4 definitions for 7854, 7855 and 7856. The layout builder, available land, dwellings, turbines, runways and everything built on them use the working projection instead of a fixed zone 55 (its default is 7855). The server runs every `/api/aois/:id…` request in that AOI's zone (`app/server/src/aoiCrs.ts`, so two AOIs in different zones can be answered at the same time); the terrain grid and runway routes take `?crs=` from the browser. The browser follows the open AOI (`app/web/src/aoi/aoiProjection.ts`) and tells its workers with every message (`app/web/src/projection.ts`). AOI files carry `state` and `crs`. Export CSV eastings/northings use the zone of the AOI's middle as before, now including 56.
- **Not changed:** Victoria's numbers (all tests the same; requests from a Victorian AOI are byte-for-byte as before). The Python tools (land index `area_ha`, AOI migration, Vicmap downloads) stay in EPSG:7855: they are Victorian only. AOIs still cannot be made outside Victoria, and the layout, dwelling, turbine, grid and wetland checks still only take points inside a box around Victoria; those open with the first Queensland/NSW AOIs.
- Tests: `app/geometry/test/crs.test.ts` (zone at 138, 144, 150 and 156°E; distances and areas in zones 54 and 56 against the ellipsoid; Victoria unchanged), `app/server/test/aoiCrs.test.ts` (crs stored, returned and used for the saved area; an AOI without crs is 7855; two zones at once; AOI files), `app/server/test/terrain.test.ts` (`?crs=`), `app/web/src/test/aoiProjection.test.ts`. Preliminary prospecting information only.
## 2026-12-03 — Queensland home map grown to the Victorian categories (home PC)

- Owner, through the home-PC handoff (`HANDOFF-NSW-QLD.md`, transfer a18df509): grow Queensland's home map to Victoria's
  categories from the data already downloaded on the home PC (`E:\WebGIS-data\downloads`, each folder with a
  `source.json`). Branch `states-qld` from `home-screen`; NSW and the per-AOI MGA zones are separate branches.
- **Layers:** state-only entries in `states.qld` of `tools/tiles.config.json` (list in `docs/spec/06-states.md`,
  "Queensland v2"). Same group tree as Victoria, plus Infrastructure / Pipelines and Constraints / Flooding.
- **No personal data in tiles:** owner and holder fields were removed at download; native title claim and applicant
  names are left out (Tribunal numbers kept); WildNet localities (some are street addresses) are left out; the
  cadastre has lot on plan, tenure and area only.
- **Tile engine on the home PC:** its QGIS 3.32 has GDAL 3.7, which cannot write PMTiles. Rather than install other
  software, `tools/tiles_pyogrio.py` writes the same PMTiles with the GDAL 3.12 inside the pyogrio package
  (`"engine": "pyogrio"` in the untracked `tools/tiles.config.local.json`). It does not build low-zoom bands, so big
  layers start at higher zooms (cadastre and footprints 13, regional ecosystems and regulated vegetation 9).
- **Glossary:** records for the state's own layers come from `source.json` (publisher, licence, service URL, counts,
  SHA-256, removed fields, copy date).
- **Known gaps:** no Key Biodiversity Areas, ACMA sites or AEMO 2026 REZs (need the owner in a
  browser); data centres (RenewMap) only on the work laptop; no statewide 1% AEP flood extent exists.
  Preliminary prospecting information only.

## 2026-12-07 — AOI owners, "What's your name?", and the AOIs list by state

- Owner (approved design): "name once", an owner per AOI with a small Owner dropdown, "All AOIs" renamed "AOIs", the
  list grouped under foldable state headings with the owner on each row, one Owner filter (Everyone / Me / each name),
  and a What's new line. Keep it simple and uncluttered.
- **Name:** asked once per install ("What's your name?", one field, Save); kept server-side in
  `<localDataDir>/me.json` and in the team's People folder (one file per person, beside the shared store like
  "Change requests"), so saves record it (`savedByName` beside `savedBy`) and other copies can show it. Changed under
  AOIs > More > "Your name". A new install of someone who already gave their name finds it in the People folder.
- **Owner:** new AOIs store `owner` (the creator). Older AOIs are not rewritten: their owner is worked out when read
  from `createdBy` (or the first version's `savedBy`), shown by the person's given name or readable login. The old
  app's migrated AOIs (`createdBy: "migrated"`) show "No owner yet" until someone picks one. Changing the owner
  saves at once, stores who and when, keeps every change in `ownerChanges`, shows in the version history and is one
  step on the AOI's Undo / Redo (Undo sends the previous owner back as a new recorded change).
- **List:** `GET /api/aois?all=1` gives every state's AOIs with their state; the open state's rows still come from
  its own list (fresh after saves). An AOI of another state opens that state's map and the AOI (`#state=…&aoi=…`,
  the page reloads). Private states only on the computer holding them, labelled "(private)". A state without AOIs
  keeps its note, with the other states' AOIs underneath. Filter and folded headings remembered per browser
  (`webgis.aois.owner.v1`, `webgis.aois.foldedStates.v1`).
- Details: `docs/aoi-model.md` "Owners and people (as built)"; spec `docs/spec/02-aoi-layout-dwellings.md` 8a.
  Tests: `app/server/test/owners.test.ts`, `app/web/src/test/aoiOwners.test.ts`. Built on branch `aoi-owners`; not
  live until merged, built and restarted.
- **For the owner to decide:** whether migrated AOIs should default to the owner (they have no creator recorded);
  whether the readable-login rule (drop a short "_xxx" suffix from dotted logins) suits everyone's logins.
  **Answered 7 Dec:** migrated AOIs default to the app owner (computed when read, changeable), named by
  `migratedAoiOwner` in the git-ignored webgis.config.json so no personal details are in git; the login rule stays.
  The name box gets "Not now" (asks again after 12 hours, remembered in the browser).

## 2026-12-07 — AOI types (Wind, Solar, Battery, hybrids)

- Owner: choose a type when creating an AOI (Wind, Solar or Battery plus "Hybrid with" the others), change it later
  near Owner (recorded, undoable like the owner), existing AOIs read as Wind, icons in the AOIs list and the type in
  the AOI header, sections per type, optional Type filter, What's new line.
- Stored as `type: { primary, hybridWith }` in `aoi.json`, changes in `typeChanges`; never written into old files.
- Sections per type live in one pure module, `@webgis/geometry/aoiType` (tested), so solar-only sections can be added
  there later. **Decided while building (owner may overrule):** Solar and Battery also hide Airports and Telecom (both
  are about turbine height) and Birds & bats (collision risk), and keep Native vegetation, Cultural heritage and
  Regional context. Their free land moves to a new "Available land" section (same land rules as wind, with a note),
  because the Turbines section is hidden. A hybrid that includes wind shows everything as Wind.
- The Type filter (All / Wind / Solar / Battery) fitted beside Owner without clutter, so it was added.
- Details: `docs/aoi-model.md` "AOI types (as built)"; spec `docs/spec/02-aoi-layout-dwellings.md` 8b. Tests:
  `app/geometry/test/aoiType.test.ts`, `app/server/test/aoiTypes.test.ts`, `app/web/src/test/aoiTypes.test.ts`.

## 2026-12-07 — Queensland live services: aerial, topo, property click, search, planning link-outs

- Owner, 7 Dec 2026: "build 1-5" of the research report `web-gis-qld-services-report.md` (kept beside the repo).
- **What:** Queensland only. (1) Basemap "Aerial (Qld)": the state's aerial mosaic tiles (z/y/x) with the service's own
  copyright line and the transparent `QldImageryLabel` names over it. (2) Basemap "Topo (Qld)". (3) A plain click
  (zoom 10 and closer) on empty ground, or on a Queensland cadastre outline, asks the state parcel service
  (`LandParcelPropertyFramework` layer 4) for that one point and shows lot on plan, tenure, area, locality, council,
  a SmartMap link, "Open in State planning map" and the Queensland Globe (plain page plus "paste the lot on plan");
  200 ms debounce, 8 s timeout, a plain message when the service is down. (4) The search box (same place and style as
  the Victorian address search) uses `QldLocator` (suggest, then findAddressCandidates with the chosen key; lot on plan
  such as 1SP345166 works). (5) Planning link-outs: the SPP/SARA viewer `https://planning.dsdmip.qld.gov.au/maps?type=spp`
  with no extra parameters (none could be verified), and, for the council scheme, only a plain note naming the council
  (no single official list could be verified: planning.qld.gov.au refused an automated read). No Queensland Globe deep link.
- **How:** called straight from the browser (the servers send CORS, no token; browsers cannot set a client name, so
  there is none). Official `.qld.gov.au` hosts only; the SmartMap link is shown only if it is https on such a host.
  Code: `app/web/src/qld/` (`qldServices.ts` pure URLs, parsing and card model; `qldLive.ts` fetching; `parcelCard.ts`
  DOM). `catalog/states.json` gains `locator: "qld"` and the two basemaps on Queensland. Victoria is unchanged.
- **Licence (open):** the aerial's licence is not confirmed (part is Planet imagery "reproduced under licence"). The flag
  `QLD_AERIAL_LICENCE_CONFIRMED` (false) and the switch `QLD_AERIAL_ENABLED` in `qld/qldServices.ts` are the one place to
  take the aerial out before a coworker build; the coworker packaging is unchanged. Do not use its screenshots outside
  the team until checked on the QSpatial record. The tile servers' fair-use limits at scale are not stated: browser
  caching only, no bulk pulls.
- Preliminary prospecting information only. Tests: `app/web/src/test/qldServices.test.ts`.

## 2026-12-07 — Solar species (VBA) layer: threatened fauna for solar farms

- **Approval.** Owner, 7 Dec 2026: "get the fauna data from the Vic data server". Same host and rules as the bird and bat
  records (opendata.maps.vic.gov.au, layers `vba_fauna25` and `vba_fauna100`; only layer names, paging and a species-name
  filter and the generic client name are sent; 403, CAPTCHA or a terms page stops the run; people's names and free
  text are dropped before a page is written). Run as `python tools/download_vba_fauna.py --set solar` into
  `web-gis-data/downloads/vba-fauna-solar/`; the default bird and bat run is unchanged.
- **Approach: a named species list, not the service's EPBC/FFG fields.** Filtering on `epbc`/`ffg` for the reptile,
  frog, insect and mammal groups would pull every listed species (forest, alpine, coastal, marine and fish ones too;
  the service counts 3,000-70,000 listed records per group in Fauna 25 alone) and would not say which matter for solar.
  Solar's issues are habitat loss and fencing on grassland, grassy woodland, wetland edges and creek lines
  (`web-gis-solar-setbacks-research.md`, section 4), so the list (`tools/fauna_solar.py`, 41 species) is ground-dwelling
  and grassland/woodland fauna. Result: 118,204 records (88,636 in Fauna 25, 29,568 in Fauna 100), about 138 MB
  received, 3.4 MB of saved pages; far under the 500 MB check.
- **Every name checked against the VBA's own taxon names** (a count query per name in both layers on 7 Dec 2026, plus a
  sample record for its common name, taxon type and EPBC/FFG status). The VBA's spelling is used, including subspecies
  where the VBA holds only the subspecies (Southern Brown Bandicoot `Isoodon obesulus obesulus`, Common Dunnart
  `Sminthopsis murina murina`, Eltham Copper `Paralucia pyrodiscus lucida`). Matching in the build is exact (spaces and
  case ignored), so another subspecies of the same species is not picked up by accident. Speckled Warbler is
  `Pyrrholaemus sagittatus` (not the old `Chthonicola`). Fat-tailed Dunnart is not EPBC-listed but is FFG Vulnerable
  (the owner named it). Painted Honeyeater and Eltham Copper are in; bats and wind-collision raptors are out.
- **Not in the VBA open layers (zero records under the exact name, the genus or the common name):** Plains-wanderer
  (`Pedionomus torquatus`), Pink-tailed Worm-lizard (`Aprasia parapulchella`), Rosenberg's Goanna (`Varanus rosenbergi`)
  and Kultarr (`Antechinomys laniger`); the service withholds records of some sensitive species. They are kept in
  `NOT_IN_VBA_OPEN_DATA`, never requested, and the layer's notes and glossary say "no record does not mean absence".
  Koala, Brown/Scarlet/Flame Robin, Dusky Woodswallow and other common or not-listed species were left out.
- **Layer.** "Solar species (VBA)" (`solar-species-vba`, group Constraints / Environmental / Solar species), off by default,
  coloured by taxon group (reptiles, frogs, insects, ground mammals, grassland and woodland birds); each legend row can
  be switched off. All years are kept; records from before 1990 (or with no year) are drawn at 35% of the layer
  opacity (new catalogue style key `dim`: `{ field, before, opacity, label }`), 22,575 of the 118,057 built records
  (147 had no usable point in Victoria's box and were left out). Built by `python tools/build_fauna.py --set solar`
  (writes `fauna-solar.gpkg` and `fauna-solar.build.json`; no AOI index and no AOI section yet), tiles with
  `python tools/build_tiles.py solar-species-vba`. Licence line (map credit and glossary): Victorian Biodiversity Atlas
  © State of Victoria (DEECA), CC BY 4.0; preliminary prospecting information only.
- **Not done (ask first):** an AOI section listing these species within a distance (solar profile), and flagging them as a
  Score in solar screening, are separate decisions.

## 2026-12-07 — Global Wind Atlas switched back on for wind speed (by-hand download only)

- **Owner, 7 Dec 2026:** use the Global Wind Atlas 150 m mean wind speed map on every state map. This reverses
  "Global Wind Atlas stays off for good" (21 Nov 2026) for the **speed map only**: the owner downloaded the file
  **by hand** from globalwindatlas.info (`AUS_wind-speed_150m.tif`, 610 MB, SHA-256 `ce168ef7…c3494f`). The app and
  the tools **never fetch from the atlas** (its Terms of Use forbid robots and other automatic access); they only read
  the local copy in `<data>/downloads/gwa/2026-12-07/` (with `source.json`). Wind roses still come from the Bureau of
  Meteorology; the atlas's rose route stays off.
- **Licence and credit (Terms of Use, read 7 Dec 2026, last amended 1 May 2025):** the Works are CC BY 4.0. Credit:
  "Data obtained from the Global Wind Atlas version 4.0, a free, web-based application developed, owned and operated by
  the Technical University of Denmark (DTU)", released with the World Bank Group, data from Vortex, funding from ESMAP;
  reference Davis et al. (2023), BAMS 104(8), doi:10.1175/BAMS-D-21-0075.1. Method page: ERA5 2008-2017, WRF at 3 km,
  WAsP at 0.0025° (about 250 m), no obstacle effects. Not RenewMap data; still never committed to git.
- **Layer** `wind-speed-gwa-150m`, "Wind speed 150 m — Global Wind Atlas (250 m)", in each state's Wind Maps, off by
  default, the same 3 to 10+ colour scale as Victoria's 150 m maps (so colours compare), click shows the m/s value.
  Victoria has it too, beside the older 150 m map whose source is not recorded, for comparison. Each map is cut to its
  state's box (not the border: the border file is not on the work laptop). Values are rounded to within 0.004 m/s
  (`values_keep_bits` 10) to keep the value files about 2.5 times smaller. The Australia-wide map is a 1 km overview
  (cells averaged 4 x 4, zooms 3-8); the state maps keep 250 m (zooms 4-10, so the whole state shows at once;
  Victoria zooms 5-10 like its other wind maps).
- **Built on the work laptop, 7 Dec 2026** (tiles + value grid): Victoria 3.7 + 6.8 MB, NSW 7.9 + 16.2 MB,
  Queensland 10.6 + 27.8 MB, SA 4.4 + 13.2 MB, WA 11.5 + 34.2 MB, Australia 3.9 + 8.8 MB. No Tasmania map exists yet.
  Build: `python tools/build_wind_rasters.py [--state <id>] --only wind-speed-gwa-150m`, then
  `python tools/build_wind_rasters.py --catalog [--state <id>] --only wind-speed-gwa-150m` (adds only this entry to
  the catalogue, so a computer without a state's other tiles leaves them alone). The raster-values route now takes
  `?state=` like the catalogue. Preliminary prospecting information only.

## BARRA-R2 150 m wind for the other states (owner, 7 Dec 2026)

- The owner approved downloading the Bureau of Meteorology's BARRA-R2 hourly 150 m wind, 2008-2017, for New South
  Wales, Queensland, South Australia, Western Australia and Tasmania (about 57 GB of transfer, about 7 GB kept, about
  10 hours). Victoria is not downloaded again; its folder (`downloads/barra-wind`) and file (`index/wind-roses.json`)
  are unchanged, and the downloader without `--state` behaves exactly as before.
- `node tools/download_barra_wind.ts --state nsw|qld|sa|wa|tas`: each state's box is its bounds in `catalog/states.json`
  (Tasmania: 143.8-148.5 E, 43.7-39.4 S, main island, King Island and the Furneaux Group; Macquarie Island left out)
  plus one grid square; folder `downloads/barra-wind-<state>`; the same rules as Victoria's run (generic client name,
  certificates verified, one request at a time with pauses, stop on 401/403/429 or a web page, `.part` then rename,
  SHA-256 per answer in `download.json`, resumable). Probes and dry runs on 7 Dec 2026 matched the estimate (56.4 GB).
- Each month also tallies, per square, the daytime hours, speed sum and speed-cubed sum. **Day = 07:00 to 18:59 local
  standard time, night = 19:00 to 06:59** (no daylight saving: UTC+10 NSW, Qld, Tas; UTC+9.5 SA; UTC+8 WA; Broken
  Hill on NSW time). BARRA-R2's hourly winds are instantaneous values on the hour (UTC); the probe checks the first
  value is 00:00 UTC on the 1st. State tallies are byte-shuffled and gzipped (`tally_YYYYMM.bin.gz`).
- `--state <s> --build` writes `index/wind-roses-<s>.json`: the roses as Victoria's plus `meanSpeed`, `daySpeed`,
  `nightSpeed` (m/s, 0.01) and the day/night definition. The server reads every `wind-roses-<state>.json` beside the
  main roses file and takes the rose from the first grid holding the AOI (Victoria's first).
- `python tools/build_barra_maps.py --state <s>` draws three maps (mean, daytime, night-time speed at 150 m) as
  `.pmtiles` + `.values` + `.build.json` in `<tiles>/<s>/`, Victoria's speed colours, zooms 4-8, plus ready catalogue
  entries (`barra-wind-maps.catalog.json`, group "Wind Maps"). Named "(BARRA-R2, 12 km)": one value per 12 km square,
  far coarser than Victoria's 100 m maps, and not comparable with them square for square. Credit: CC BY 4.0, Bureau of
  Meteorology. Tasmania has no state map in the app yet, so its maps are built but not catalogued.
- `tools/run_barra_states.ps1` runs several states one after another, detached, with a log
  (`downloads/barra-wind-states.log`); start it again to resume.
- BARRA-R2 also publishes 50 m, 100 m, 200 m and 250 m winds (`ua50m`/`va50m`, `ua100m`/`va100m` ...) on the same
  server, enough for a future shear map; not downloaded (ask first).
- Preliminary prospecting information only.
- Tasmania done 7 Dec 2026: 45 x 41 squares, 120 months (87,672 hours), tallies 108 MB, roses file 221 kB, three maps
  of about 20 kB tiles + 6 kB values each (`<tiles>/tas/`). Mean 150 m speed 3.7-11.3 m/s; sample points: Hobart
  5.3 m/s, north-west tip (144.8 E, 40.7 S) 10.3 m/s with W/WSW top sectors, Central Highlands 9.0 m/s.

## 2026-12-07 — Team activity, owner only (branch `team-activity`)

- Owner: a screen showing who has installed Web GIS, what they did and how long they were active; "like if they made a
  new AOI or not", "or just checked out the map"; "make it so that only I can see the team activity".
- Each copy writes only its own record, counts only, to `<team folder>/Activity/<login>.json`, encrypted for the
  owner's public key (RSA-OAEP wrapping AES-256-GCM); the installer writes `<login>.install.json` the same way. No
  public key: nothing goes to the team folder. Heartbeat about every 2 minutes while the page is in front, gaps under
  5 minutes joined, 90 days kept plus totals, team-folder writes at most every 10 minutes.
- The screen needs the config setting `teamActivityViewer` (enabled, the owner's login, the private key path), the
  server running as that login, and the private key; everyone else gets no menu item and a 404.
- AOI names on the screen come from the shared store when it opens, never from the Activity files.
- A short notice where people type their name, in "Your name", in the coworker READ ME and in What's new.
- Details and the one-off key setup: docs/dev/team-activity.md. Not live until merged, keys made, built and published.

## 2026-12-07 — Queensland AOIs (branch `qld-aois`)

- A Queensland property is one lot on plan from the DCDB (3 Dec 2026 download): parcel type "Lot Type Parcel", cover
  "Base", with a lot/plan. Parts of one lot are joined. Roads, easements, watercourses, unlinked parcels, transport
  routes and strata/volumetric lots are left out. Tenure is kept and flagged: lease, reserve, state-land, protected
  (national park, state forest), other. Index `<data>/index/land-qld.sqlite` (tools/build_qld_land_index.py):
  2,386,244 properties from 3,473,750 rows; area measured in each lot's own MGA zone (mean 0.86% from the DCDB's area).
- Dwellings: `<data>/index/dwellings-qld.sqlite` (tools/build_qld_dwelling_index.py), Microsoft building points of
  the Queensland map grouped within 150 m: 175,526 candidates from 2,340,510 buildings. Unverified; no Qld addresses.
- Property tiles for the editor: `<tiles>/qld/qld-properties.pmtiles` (tools/build_qld_property_tiles.py), catalogue
  layer `properties` in catalog/qld/layers.json.
- Server: other states' indexes sit beside Victoria's as `<kind>-<state>.sqlite` (or `stateIndexes` in the config)
  and are used for states with `"aois": true` (app/server/src/stateIndexes.ts). Lookups go by id and by bounding box;
  Victorian requests are unchanged. A Queensland AOI stores `state: "qld"` and the MGA zone of its middle.
- `"victorianRules": false` in states.json: land rules that need Victorian data (VICTORIA_ONLY_RULES in
  @webgis/geometry/rules) start and stay off; houses, keep-outs, the AOI edge, spacing and existing turbines work.
  Their distances are kept for when Queensland data exists; the values in use are labelled provisional.
- Sections offered in Queensland: Layout, Dwellings, Wind (manual direction or a CSV rose; BoM roses are Victoria
  only), Turbines, Available land (solar) and Next steps. The rest are greyed "Not available for Queensland yet".
- Preliminary prospecting information only.

## 2026-12-07 — Queensland AOIs, follow-up (branch `qld-aois-2`)

- **Reserves are not AOI land** (owner: "everything except reserves"). A Queensland lot with tenure Reserve (`flag`
  'reserve' in the property tiles and land-qld.sqlite) stays on the map; in Edit layout it is grey with a dashed edge,
  shows a "not allowed" pointer and a plain tooltip, and a click, "Use part of a property" or Parcel mode will not add
  it. The server refuses to save a layout holding a reserve, whole, split or as part of a lot (422
  `reserve-not-allowed`, with the lot ids), so a reserve already in an older layout must be taken out before the
  next layout save (it can still be clicked off). Freehold, lease, state land and protected land stay selectable.
  The editor's About line: a Queensland reserve is state land set aside for a community purpose and managed by a
  trustee, often the council (recreation, stock routes, water, cemeteries). `reservesNotSelectable` in states.json
  turns the About line on; the rule itself follows the flag. Code: app/web/src/editor/reserves.ts,
  app/server/src/layoutPieces.ts.
- **Victoria's values for Queensland "for now"** (owner OK, 7 Dec 2026): setbacks, turbine model, wind direction and
  spacing. The label now says "Victorian values used for Queensland for now (owner OK, 7 Dec 2026)"; the words live
  in `provisionalNote` of catalog/states.json (per state), and every value can still be changed in each AOI.
- **Rough edges:** the AOI summary line shows "Landowners: …" only in a state whose AOIs have the Landowners section;
  Turbines > More shows "Avoid steep ground and valleys" only where the terrain rule can be on (not Queensland).
- **Houses, v2 index** (owner: fix the gaps "SOON"; tools/qld_gnaf.py, tools/build_qld_dwelling_index_v2.py): a new
  file `index/dwellings-qld-v2.sqlite`; v1 is untouched and its 175,526 building groups keep their ids (so answers
  already given in Queensland AOIs still apply). G-NAF November 2026 (already on the laptop; ADDRESS_SITE read
  straight from the downloaded zip) adds an address point where no building point is within 150 m, when it is a
  current principal address, not a secondary address of a complex, not an obvious non-dwelling (flat types such as
  SHOP, SHED, FACTORY; names such as SCHOOL, CEMETERY, PUMP STATION), not confirmed by no source (confidence -1), not
  on a reserve, park, forest, railway, road or water lot, and placed on a building (building centroid, front door,
  access, unit) or, when placed only near the lot (property centroid, frontage...), on a lot of at most 40 ha with no
  building point at all (on a bigger lot the middle can be far from the house); never a street or locality point.
  In Queensland's G-NAF nearly every address type is "unknown" (3.35 M of 3.36 M) and nearly every point is the
  property centroid (3.14 M), so the lot test and the geocode type carry the rule, not the address type. Addresses within 150 m are one candidate (ids QA…). A building group with
  no address within 150 m (plus its own spread) on a lot with no address is marked `hint = 'possible-other'`: grey,
  no setback, counted apart in Dwellings, and one click ("House") makes it a house again. Nothing is dropped.
  Victoria's dwellings are unchanged (no hint column, same answers).
- **Counts (built 7 Dec 2026, 7 minutes from cached arrays):** v1 175,526 candidates, all counted as houses. v2
  207,726: the same 175,526 building groups, of which 26,848 are marked possible shed/other (148,678 still counted
  as houses), plus 32,200 address candidates (from 83,272 addresses; 386 placed on a building centroid, the rest
  lot middles). Houses counted: 175,526 -> 180,878. Rural ring 3-20 km from town, v1 -> v2 houses (address points
  added, possible sheds): Kingaroy 1,663 -> 1,898 (+259, 24), Chinchilla 666 -> 617 (+33, 82), Dalby 669 -> 772
  (+203, 100), Warwick 1,710 -> 1,869 (+459, 300).
- **Switching:** the server reads v2 when webgis.config.json has
  `"stateIndexes": { "qld": { "dwellings": "<data>/index/dwellings-qld-v2.sqlite" } }`; without it, v1 as before.
- Preliminary prospecting information only.

## 2026-12-07 — Queensland land rules (branch `qld-rules`)

Owner, 7 Dec 2026: "YES BUILD THEM". The land rules that were off for Queensland because they needed Victorian
data now have Queensland data, built from the downloads already on this computer (no new downloads) by
`python tools/build_land_rules_index.py --state qld` into a new file, `web-gis-data/index/land-rules-qld.sqlite`
(Victoria's `land-rules.sqlite` is untouched). The server reads it beside Victoria's file for boxes inside its
meta `bounds` (Queensland's clip box plus about 50 km); `catalog/states.json` lists the rules Queensland has data
for in `"stateRules"`, and a plain-words note per rule in `"ruleNotes"` (shown under the rule in Turbines).
Victoria's distances are used (owner: fine for now). Preliminary prospecting information only.

| Rule | Victoria | Queensland (download, 3 Dec 2026) | Difference |
| --- | --- | --- | --- |
| Watercourses | Vicmap major and high-hierarchy streams | Watercourse Identification Map, `watercourse` layer (Water Act watercourses) | Queensland has no stream hierarchy; its statutory watercourses stand in. Drainage features ("not a watercourse") left out. |
| Roads | every named road (Vicmap) | state-controlled roads (TMR) plus heavy-vehicle critical roads type A and B (TMR) | Most council roads are missing: no local road centre-lines are on this computer (the cadastre has no road lines). |
| Transmission | Geoscience Australia lines (older copy) | Geoscience Australia lines (Dec 2026), cut to Queensland's box | Same dataset; name and kV kept. |
| Airports | airport points and runway middle vertices | a point inside each airport area, each operational runway and each landing ground (not abandoned) | Landing grounds (1,301 kept, mostly station gravel strips) count, owner 8 Dec 2026. Same 5.6 km score as Victoria, not a no-go. |
| Wetlands | modelled Brolga wetlands; international, national and state (Wetland Inventory) wetlands | Ramsar sites (international), Directory of Important Wetlands (national), wetlands of high ecological significance and natural palustrine and lacustrine wetlands of the Queensland wetland mapping (state) | No Brolga wetlands. Riverine wetlands (left to watercourses), modified or artificial ones (dams) and "contains palustrine" mosaics left out. Ids `qld-ramsar:`, `qld-diwa:`, `qld-hes:`, `qld-wet:` (wetlands.ts familyOf). |
| Native vegetation | EVCs by bioregional conservation status | remnant regional ecosystems by biodiversity status (a mixed polygon takes its most threatened status); non-remnant left out | Off by default as in Victoria; switched on in Turbines, where it cuts every status (no category picker: the Native vegetation section is not offered in Queensland). |
| Cultural heritage | heritage register, inventory, Aboriginal cultural heritage sensitivity | Queensland Heritage Register places | No statewide cultural heritage sensitivity map in Queensland's data. Off by default. |

Still off in Queensland, and why:
- **Planning overlays:** Queensland planning schemes are per council; no local copy (the app links out to them).
- **Telecommunications buffer:** no Queensland or national telecom tower data is on this computer.
- **Brolga rules** (Golden Plains, Willatook, flocking areas): Victorian studies; no Queensland equivalent.
- **Steep ground or valley (terrain):** the GA 3-second DEM is here, but the terrain route samples a single
  `ground-elevation.values` in the tiles folder (Victoria's DEM-H); a Queensland grid needs a per-state file and
  route, and the Turbines terrain wording is being changed on branch `qld-aois-2`. Left for a follow-up.

New Queensland AOIs start with wetlands, watercourses, transmission, roads and airports on. Queensland AOIs saved
before these rules existed get the same five switched on when read (owner, 8 Dec 2026: "switch the rules on"): a
version whose `settings` has no `stateRulesVersion` (rules.ts `STATE_RULES_VERSION`, 1) had them forced off, so they
are read as on. Every save that writes the rules of an AOI in such a state, and every new one, stamps
`stateRulesVersion: 1`, so a later deliberate "off" stays off. Nothing is written to existing AOIs; the change
applies as the app reads them (Turbines and the export). Landing grounds added to the airports rule the same day
(`build_land_rules_index.py --state qld --only airports --update` swaps one rule's rows in place).

## ACCIONA projects on AOIs (10 Dec 2026)

An AOI can be linked to the ACCIONA project it is (`project` in aoi.json: source, id, name, company; changes kept in
`projectChanges`, PATCH like owner and type). Never linked by itself: the app offers near projects, and one click links.
The badge reads the project's live status, so a project that is not built is never called existing.

- The project's RenewMap turbines are a read-only layout in Turbines. They are never copied to the store, have no fill
  and no problems list, and are used by the headline, map, 3D, Presentation and exports while shown. The site's own
  layouts are untouched and can still be picked.
- Turbines, status and sizes come from `reference/acciona-projects.json` in the data folder, made by
  `tools/build_acciona_projects.py` from the RenewMap downloads. Run it again after each RenewMap refresh. RenewMap data
  is licensed: none of it goes in git, tests or docs.
- Often only the tip height is known. The drawn hub is then set so that the tip comes out right with the default rotor.

## The AOIs list in closed groups (10 Dec 2026)

Owner: "groups that are all hidden under drop downs by default ... categorised by state, and then existing projects; no
need to have state based categories for these, just put the same state ones close together."

- Order: Victoria, New South Wales, Queensland, any other state that has AOIs, "Existing projects" (the linked ACCIONA
  ones, by state, then name, with a state tag), then the private Automated Siting Study. A linked AOI is only under
  "Existing projects". Empty groups are not shown.
- A row shows the full name and the hectares; the property count is only on the AOI's own page.
- Which groups are open is kept in the tab's session storage (`webgis.aois.openGroups.v1`), not the browser's: it must
  outlive the page reload that opening another state's AOI needs, but a fresh start shows every group closed. The old
  folded-states key is no longer read.
- Choosing an Owner or Type opens every group with a match; clearing it puts the groups back. A filter remembered from
  an earlier day still applies, with its matching counts, but the groups start closed.
- Any way into an AOI (list, map, link, Create AOI, imported file) is remembered, so the list comes back with that
  group open and the row in view.
- "ACCIONA projects only" is gone: the group does that job.
- "Show AOI outlines on map" follows the filters, not which groups are open.

## Access tracks in AOIs (10 Dec 2026)

- **Saved as its own field,** `accessTracks` in the version file: one plan per turbine layout, each save a new version
  and one Undo step. Not in `settings`, which other saves send and merge, and not in `turbineLayouts`. Every save
  copies fields it does not know, so an app without this feature carries the tracks along and shows nothing.
- **Never changed by itself.** A plan keeps a short code of the turbines and the land it was made for. When they differ
  the panel says so and offers "Plan again".
- **Company limits** are read from a private file on the computer (`private/access-track-limits.json` in the data folder;
  absent on others). A plan saves only that they were used: no figures, no areas (they are worked out on screen), and no
  steepness or bend figures beside its problems. Never put the figures in git, the shared store or an export.
- **ACCIONA's real layouts:** their turbines are not copied to the store. A track that ends at a turbine is saved
  stopping 60 m short and is drawn up to the turbine this computer has. (A track passing another turbine may still be
  saved closer to it than that, without marking it.)
- **Typical figures are the default** and are labelled "typical, to be confirmed".

## No white screens (10 Dec 2026)

Two faults, both proven in Edge on the version of 7 December.

- **A white window after an update.** `index.html` has the same size in every version (the code file names have a fixed
  length) and the install set gives every file the date 1 January 2026, so its etag never changed and the server
  answered "not modified". The server now sends `/` and `/index.html` whole every time, with no etag and `no-store`.
  That also rescues a browser that already holds the old page, as it asks again on every opening. The fixed date in the
  zip stays: it keeps an unchanged package identical. Nothing in the launcher had to change.
- **The bottom half of the screen white after adding a file in an open AOI.** A visually hidden file input was laid out
  far below the scrolled panel, and the browser scrolled the whole app to it when it took the focus. A label that opens
  the file chooser has the class `file-button` (it holds its input), and `.app` is `overflow: clip`, as `hidden` can
  still be scrolled by the browser. `fileInputs.test.ts` checks every file input.

Rules that follow:
- `index.html` holds its own message and "Try again" for when the app's code does not load or the whole page goes down.
  It never reloads by itself.
- Every part of the screen sits in an `ErrorBoundary` with "Try again"; AOI sections and "Files from this computer" have
  their own. Lost map graphics come back by themselves, or by "Try again", which makes the map afresh.
- A file dropped where nothing takes it is not opened by the browser in place of the app; a message says where files are added.
- Words thrown by the file readers are for the person; any other error is shown as "damaged or only partly downloaded".

## GeoPackages in "Files from this computer" (owner, 10 Dec 2026)

Owner: "can you accept geopackages? make it so that you can".

- **Read in the browser**, not through the local server, so "not uploaded or saved" stays true and nothing is needed on
  the server. No library: `localFiles/sqliteRead.ts` is a small read-only SQLite reader (whole tables only), and
  `geoPackage.ts` reads the layers and shapes. It asks the file for parts of 256 KB, so the size of the file does not
  matter; the size of a layer does.
- **Limits:** 200,000 features and 60 MB of data at a time, as for the other formats; layers added together share them.
- **One layer** is added at once. **Several** are listed to tick (all ticked up to 8 layers, none above that); each is a row.
- **Left out and named:** picture (tile) layers, tables without shapes, saved queries (views), empty shapes, true arcs.
- **Coordinate systems:** longitude/latitude (WGS84, GDA94, GDA2020), MGA 49-56 on both, UTM 49S-56S, VicGrid, NSW
  Lambert, Australian Albers, web Mercator; within 1 m of GDAL. GDA94 and GDA2020 count as the same, as everywhere in
  the app (under 2 m). Any other system, or none, is refused. Positions that do not fit the system named are not drawn.
- **A file open in QGIS** can have its newest changes in a side file the browser is not given: the row says so.
- The other file choosers take no map layers (an AOI file, title PDFs, a wind rose, research files), so they are unchanged.
- Tests: `localGeoPackage.test.ts`, on two small invented files written by GDAL (`test/fixtures/`) with GDAL's answers.

## The app asks before it changes the wind direction (11 December 2026)

- Owner: "Make the app ask before it changes the wind direction on an AOI with no wind rose (when opening Wind or Turbines), so it never changes silently." Replaces the automatic save of 21 November and the silent re-take of 10 December.
- Opening Wind or Turbines saves nothing. An AOI without a rose, or with a Bureau rose for another point than its centre, shows `wind/BomOffer.tsx` in both sections, with the direction now in force, a button and "Not now" (this session). Undo takes the rose back.
- A new AOI still gets its rose with its first save: nobody has set a direction or placed turbines yet.
