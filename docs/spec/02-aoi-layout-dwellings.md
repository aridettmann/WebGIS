# AOI workspace: layout, dwellings, constraints

Spec section 02 · written 19 November 2026 · status: draft for owner review.
Sources: owner decisions (`docs/decisions.md`, which override everything older), the request log (REQ numbers), the owner's own words in `docs/history/*.txt`, the project guide, four audits (Nov 12–18) and the old app v6.12 (code and `projects.sqlite`, read-only). All outputs remain preliminary prospecting information.

## Summary

- An **AOI** (area of interest) is a named piece of land that may become a wind farm. It is built from **whole properties**, **parts of properties** (chosen parcel by parcel, or cut with a split line), **drawn pieces** and **land from other layers** (for example the HVP forestry estate).
- An AOI can have several **variations** ("AOI 7 Big", "AOI 7 Small"). Variations sit under one AOI in the list, and you switch between them inside the AOI view.
- **Creating** an AOI is quick: give it a name, pick Properties, Parcels or Draw, click land on the map, then press Create. Dwellings and the wind rose then load by themselves.
- **Edit layout** works the same way as creating. Clicking a property adds it and clicking it again removes it. The boundary, the internal and external dwellings and their buffers update instantly. **Finish** asks whether to save a new variation or replace the current one.
- **Dwellings** inside the AOI are *internal* and those nearby are *external*. Each one has a smooth setback circle (default 1 km internal, 1.5 km external). **Verify** is fast: drag a box around points, then press R, X, S, O or C. Drag a point to move it. Double-click to add one.
- **Constraints** has its own full left panel. It lists every layer that removes land and lets you show or hide each one and add or remove constraints. **Save constraints & update land** recalculates the available land in one step.
- Opening an AOI shows the **Layout** section. Sections can be collapsed, show only their own layers and never move the map, except **Airports**.
- The old app's worst defects were in the geometry (lost land, invalid stored shapes, stray seams, missed parcels) and in speed. The rewrite must meet the geometry rules below.

## What an AOI is

In plain words, an AOI saves **what you chose**, not a heavy copy of the map. Everything else is recalculated from the chosen pieces.

**Saved (the AOI's own data, one small file per version, per decisions.md):**

1. **Identity:** a stable AOI id, a name (renamable), its AOI number for list order, a colour, who created it and when, and whether it is abandoned.
2. **Variations:** one or more named layouts under the AOI. Each variation has its own id and name (for example "Hill WF" and "Hill WF with Transmission"). One variation is the active one.
3. **Version history** for each variation: every Finish or other saved change becomes a numbered version, with who made it, when and a short label ("Layout edit", "Verify dwellings", "Constraints"). Undo steps back through these versions.
4. **Land pieces** for each variation, as an ordered list. Each piece is one of:
   - **Whole property**: Vicmap property id (PFI) and the source data version.
   - **Property with parcels removed**: property PFI plus the list of excluded parcel ids. The property keeps its identity, landowner and titles.
   - **Selected parcels of a property**: parcel ids plus their parent property PFI. Used when only part of a large property is wanted, as with one migrated AOI.
   - **Split property**: property PFI, the cut line and the side kept.
   - **Drawn area**: a polygon drawn by the user, with a note.
   - **Other-source land**: layer id and feature id (for example the HVP estate, or an uploaded KMZ or shapefile).
   - **Removed area** (optional, see the open questions): a drawn area cut out of the result.
5. **Gap-join setting**: the maximum gap to bridge, default 30 m.
6. **Dwelling records**: every dwelling point the user touched (moved, added, classified), with its class, any custom setback, notes and who verified it and when. Unreviewed candidates come from the reference building layer and are not copied in until touched.
7. **Setbacks**: internal, external, shed, and an individual distance for each Other or Custom dwelling.
8. **Constraints**: the list of constraint layers in use, each with on/off, a buffer distance and map visibility.
9. Turbines, wind, grid, next steps and so on are covered by other spec sections. They are listed here only so the data model has a place for them.

**Derived (recalculated, never hand-edited, and may be cached):**

- AOI boundary = union of all land pieces, with gaps of 30 m or less joined.
- Area (ha), property count and landowner count.
- Internal/external label of each dwelling, and the setback circles.
- Available land = boundary minus all enabled constraints.
- Any derived result is marked **stale** when its inputs change, and is rebuilt when the user asks or automatically if it is fast enough.

**AOI family and variations.** The old app grouped variations by AOI number, for example "AOI 7 Big", "AOI 7 Small" and "AOI 7 Land Titles" under AOI 7. The rewrite stores the family link explicitly. It does not guess from names: AOI 7 must never merge with AOI 70.

## Features

### 1. AOI list and opening an AOI
- **What the owner wants:** to reach any AOI quickly from the home layer map, see them all on the map and choose which ones are visible.
- **Agreed behaviour:**
  - The home Layers panel has an **AOIs** group with one row per AOI, in numeric order. Each row has a show/hide checkbox, and one header checkbox shows or hides all AOIs. (REQ085, REQ123, REQ155, REQ253)
  - Each AOI has its own distinct colour, a clear solid border and an interior that is about 80% transparent. Hovering over an AOI highlights it. (REQ115, REQ254)
  - An AOI opens **only** by clicking its name in the left list ("that is the only way I want to get the AOI", 29 Oct). Clicking an outline on the map does not open it.
  - Variations are **not** separate list rows. Each AOI has one row, and the variation is chosen inside the AOI view. (REQ039, REQ040)
  - The navigation path is AOI → All AOIs → Layers. Both back buttons are real, easy-to-press buttons. (REQ020, REQ042)
  - Opening the app shows the home Layers map. If an AOI draft was unfinished, the app resumes it instead.
- **Do not carry over:** category folders such as "Wind Pioneers AOIs" and "New AOIs" (REQ039); the overlap chooser that opened an AOI from the map; zooming out to all AOIs when clicking "All AOIs" (the view is kept); the legend on the All AOIs screen (REQ175).
- **Sources:** REQ039, 040, 085, 115, 123, 155, 175, 253, 254; 01-master 2026-10-27/29; 14-fix-aoi-navigation.

### 2. Creating an AOI
- **What the owner wants:** creating an AOI is "so quick and easy" (12 Nov), and editing must feel exactly the same.
- **Agreed behaviour:**
  - Press **Create AOI**. A small dialog asks for a name and offers three start methods: **Select properties** (default, full Vicmap property layer, all sizes), **Select parcels**, or **Draw an area**.
  - On the map, the app hides unrelated layers and shows only the selectable property or parcel borders, the 1 km dwelling-buffer reference layer and the basemap. It restores your earlier layers afterwards. (REQ166)
  - Click a property to add it (highlighted straight away) and click again to remove it. The cursor changes to a selection cursor, and short clicking instructions show at the bottom right. (29 Oct)
  - **Create** saves the AOI as version 1 of its first variation. In the background, dwelling candidates within 2 km load and the 150 m Global Wind Atlas wind rose is fetched and saved. (REQ317) Fetching a new AOI's wind needs outside-service approval under the testing rules; the manual or local wind fallback must remain.
  - The draft is saved as you work. A reload or crash reopens the unfinished AOI with its selections intact. (29 Oct "go to the half made AOI instead of deleting all that progress")
  - Only one AOI draft can be open at a time.
- **Do not carry over:** the 30 ha property cut-off (decisions.md: full property layer); Vicmap live-connection requirements; the separate wizard dialog for each method; the old "New AOI" default name sitting in the list (five saved "New AOI" records exist).
- **Sources:** REQ166, 259, 317, 318; 00-main 2026-11-12T04:54; 01-master 2026-10-29; old `aoi-wizard.js`.

### 3. Land from other sources (multiple inputs)
- **What the owner wants:** to build a layout from several layers, not only properties. Examples are the HVP logging-company estate in Gippsland, drawn pieces and the owner's own uploaded files.
- **Agreed behaviour:**
  - In Edit layout, a land-source chooser defaults to **Properties**, with Parcels, the HVP estate, any registered layer and **Add a file** (Browse, KMZ/shapefile/GeoPackage) as other choices.
  - **Draw extra land** adds a drawn polygon. Every piece records where it came from.
  - All pieces combine into one boundary. The property count counts only real properties. If the layout also contains other kinds of land, the count shows an asterisk, for example "12*". (REQ100)
- **Do not carry over:** the three-button "Select land on map / Draw extra land / Add a file" panel with More tools (REQ069 and REQ099 were both later replaced by the Edit layout workspace); typed file paths (REQ046 requires a Browse button).
- **Sources:** REQ044, 045, 046, 051, 069, 099, 100; 00-main 2026-11-04T03:12–03:41.

### 4. Edit layout (Properties mode)
- **What the owner wants (10 Nov, verbatim intent):** "click edit and then it should bring me in to a new section where it show the propreties layer, the dwelling buffers layer along with the current border of the AOI as well as the current internal and external dwellings and their buffers. … if I click on a proprety it will automatically change the AOI layout and the internal and external dwellings … if I click an already existing proprety then it will delete it … this should all happen instantly. … a button called finish … add this as a new version of the AOI or save it as a replacement."
- **Agreed behaviour:**
  - **Layout → Edit layout** opens an editing workspace. Editing tools appear only after pressing Edit. (REQ098)
  - The workspace shows the AOI boundary, property borders (very transparent fill, clear border), reference 1 km dwelling buffers and the current internal/external dwellings with their buffers. Each of these has its own checkbox: property layer, reference buffers, internal buffers and external buffers. (REQ293, REQ295, REQ345)
  - Click a property: it is added, highlighted as new, and the boundary and dwelling classes update **instantly**. Click a selected property: it is removed. The update must not wait for the server.
  - Properties load only within **15 km** of the AOI and only in the visible area. Each property is drawn once, never as several stacked copies. (REQ304)
  - **Undo** steps back through clicks in this session.
  - **Finish** opens a choice between **Save as new variation** (enter a name) and **Replace current**. **Cancel** throws the draft away and restores the saved layout. Finish with no changes just closes.
  - If someone else saved the AOI meanwhile, Finish shows the conflict **inside** the Finish dialog and keeps the draft. (audit Nov 12)
  - The map does not zoom when entering or leaving the editor.
- **Do not carry over:** loading every property in Victoria; a "Load" button before parcels can be clicked; per-click saving; a separate header "Edit AOI" button (REQ260); the "Map display" block (REQ256).
- **Sources:** REQ098, 258, 259, 265, 293, 295, 304, 318, 345; 00-main 2026-11-10T03:27, 2026-11-11T23:35, 2026-11-12T00:55.

### 5. Edit layout (Parcels mode) and partial properties
- **What the owner wants:** to remove some parcels from a property (or add only certain parcels) while "that property is still that property … the landowner is still that landowner … just a reduced size" (12 Nov).
- **Agreed behaviour:**
  - A **Properties | Parcels** switch sits at the top of Edit layout. Each mode shows its own borders: cream for properties, pale blue for parcels. (REQ345)
  - In Parcels mode, clicking a parcel of an included property removes it, shown as red dashed outline until Finish. Clicking it again restores it. Clicking a parcel of a property that is not included adds just that parcel under its parent property.
  - Partial land is still **grouped, counted and displayed as its parent property**, never as one property per parcel. (REQ315) Landowner, titles and research stay attached to the parent.
  - Parcel geometry is fetched **by parcel id** from the parent's official parcel list, not by searching an area around the parent. Every parcel of the parent is accounted for as editable, outside the retained area or unresolved (with the reason). (data audit finding 3)
  - Title ordering uses the retained parcels only. Removed parcels never appear in an order. (REQ312)
- **Do not carry over:** spatial-scan limits (5,001 candidates) that silently drop parcels; selections that expire after a timeout (REQ309); mixed-mode duplicate selection; a sub-metre boundary sliver pulling a neighbouring parcel into the layout.
- **Sources:** REQ306, 309, 312, 315, 318, 329, 345; 00-main 2026-11-12T01:23; data audit Nov 18; one AOI's title delivery.

### 6. Split property
- **What the owner wants:** to keep only part of a property where no parcel line fits, for example north of a road. "When you click edit everything should be normal but there should be a button on the left that says split property … draw a line across it and then choose which side you want to keep." (26-plan, 12 Nov)
- **Agreed behaviour:**
  - A **Split property** button (Properties mode only) lets you draw a line across one property. The app previews both sides, and you click the side to keep.
  - The cut is saved with the variation. The original property and its landowner stay intact.
  - Escape or Cancel split leaves the draft unchanged. Undo reverses a split.
- **Do not carry over:** the "Select parts of this owner's land" option in Landowners (rejected: "na it will have to be in the edit layout section").
- **Sources:** REQ298; 26-plan-partial-landowner-land-selection.

### 7. Boundary building: gap joining, notches, seams
- **What the owner wants:** a clean, single outline. Small slivers between properties should be closed ("anything that is like 30 m gap should be connected", 13 Nov). The real shape of a property must be kept ("that is meant to be there. It is the true border", 12 Nov). No stray lines: "there are a lot of border artifacts, can you make sure this don't happen again" (15 Nov).
- **Agreed behaviour:**
  - Gaps of up to **30 m** between included land are bridged in the AOI outline. The default for new AOIs is 30 m. Property and parcel geometry is never changed.
  - Bridges are stored separately from the land, so removing a property also removes the bridges that only it needed.
  - True notches, real holes and deliberately excluded parcels are never filled by gap joining.
  - The outline never shows internal seams, slivers or microscopic holes, in the preview, the saved result, the AOI overview or the Landowners outline.
- **Do not carry over:** a display-only filter that hides microscopic holes instead of building clean geometry; the old 60 m gap setting (Site C, Site J) applied silently; storing a pre-join "base geometry" that can become invalid.
- **Sources:** REQ310, 313, 323, 324, 333; 00-main 2026-11-12T04:09, 2026-11-13T06:24, 2026-11-15T01:04.

### 8. Renaming, abandoning and restoring an AOI
- **What the owner wants:** an obvious way to rename an AOI, and protection against losing one by accident: "I would hate to lose an AOI accidentally" (4 Nov).
- **Agreed behaviour:**
  - A pencil icon next to the AOI name renames it. Rename is undoable, and the id and variations do not change. (REQ314) Variations can be renamed the same way.
  - A small **bin icon** abandons an AOI. One confirmation step ("Cancel / Abandon"), with no typing of the name. (REQ052, REQ053)
  - Abandoned AOIs go to an **Abandoned AOIs** list with **Restore**. All variations, history and linked titles, research and orders are kept.
  - A single variation can also be binned and restored.
- **Resolving "if I delete them I delete them":** that remark (4 Nov 05:44) came right after the turbine-editing requests and is logged as REQ109. It removed the extra confirmation for **deleting turbines**, and does not apply to AOIs. The final intent for AOIs is recoverable abandon with one simple confirmation.
- **Do not carry over:** typed-name confirmation; an "Abandoned" folder in the main layer tree.
- **Sources:** REQ052, 053, 109, 314; 00-main 2026-11-04T03:35, 04:18, 04:19, 05:44.

### 8a. Owners, "What's your name?" and the AOIs list by state (added 7 Dec 2026)
- **What the owner wants:** see who looks after each AOI, find your own quickly, and keep the list tidy as AOIs appear in more states. Keep it simple and uncluttered for business-development users.
- **Agreed behaviour:**
  - **Name once:** the first time Web GIS opens on a computer, a small box asks "What's your name?" (one field, Save). It is kept by that computer's copy of the app, so saves record the name beside the Windows login. It can be changed under AOIs > More > "Your name".
  - **Owner per AOI:** a new AOI belongs to the person who made it. Older AOIs belong to their creator (shown by the name that person gave, or by their Windows login in a readable form until they do); the old app's migrated AOIs belong to the app owner (owner, 7 Dec 2026), named in the local, git-ignored config (`migratedAoiOwner`); without it they say "No owner yet". In the AOI, a small **Owner** dropdown hands it to someone else (people who gave their name, every owner already used, or "Someone else…" typed in). It saves at once, is recorded with who and when, shows in the version history, and the AOI's Undo takes it back.
  - **AOIs tab** (was "All AOIs"; the back button says "← AOIs"): AOIs under a heading per state that has any (Victoria, New South Wales, South Australia, …), each heading foldable with a count; the owner's name in small grey text on the right of each row. Clicking an AOI of another state opens that state's map and the AOI. Private states (the Automated Siting Study) appear only on the computer that holds them and are labelled "(private)". A state without AOIs still shows its note, with the other states' AOIs listed underneath.
  - **One filter** at the top: Owner (Everyone / Me / each name, and "No owner yet" while any AOI has none). No state filter. The choice is remembered in the browser. (10 Dec 2026: the headings are groups that start closed, and real ACCIONA projects have their own group; decisions.md, "The AOIs list in closed groups".)
- **Do not carry over:** owners stored inside AOI geometry; a separate login system.
- **"Not now"** on the name box closes it; it asks again the next time the app is opened after 12 hours.

### 8b. AOI types: Wind, Solar, Battery and hybrids (added 7 Dec 2026)
- **What the owner wants:** AOIs for solar and battery projects as well as wind, without wind-only tools getting in the way.
- **Agreed behaviour:**
  - **Create:** the New AOI box asks for a type: Wind, Solar or Battery (Wind preselected), and "Hybrid with" ticks for the other two.
  - **Change later:** "Type" under Owner in the AOI; saves at once, recorded with who and when, shown in the version history, one step on the AOI's Undo.
  - **Existing AOIs** are Wind (worked out when read; old files are never rewritten).
  - **Icons:** a turbine, sun or battery beside each AOI in the AOIs list (a hybrid adds a small second icon) and the type next to the AOI name.
  - **Sections:** Wind exactly as before. Solar and Battery hide Wind, Brolga & wetlands, Birds & bats, Airports, Telecom and Turbines (and turbine views in Topography), keep the general sections, and get **Available land** (today's land rules, with the note "Solar rules coming — currently using wind rules"). Hybrids show the sections of each kind. Solar-only sections (sunshine, solar land rules) come later.
  - **Type filter** beside Owner in the AOIs list: All / Wind / Solar / Battery (a hybrid counts for each kind).

### 9. Sending an AOI to another computer
- **What the owner wants:** "just sending a small layout file and then all the processing will be done on their computer" (12 Nov).
- **Agreed behaviour:**
  - **Export AOI file** writes a small file containing the AOI's land pieces, variations, settings, dwelling decisions, constraints and turbines. It contains no bulk GIS data and no title PDFs.
  - **Open AOI file** in All AOIs imports it as a new local copy. If the source data versions differ, the app warns. Derived results are then rebuilt.
  - The same file format is the per-version storage file in the shared folder (decisions.md, point 1), so transfer and storage share one format.
- **Do not carry over:** the separate `.aoi.json` format next to a SQLite store; the old full-app ZIP snapshots for coworkers.
- **Sources:** REQ316; Broad audit item 13; decisions.md.

### 10. AOI header and section navigation
- **What the owner wants:** every AOI tool in one left panel. Clear sections that show only their own data, and a map that stays where you left it.
- **Agreed behaviour:**
  - The header shows the AOI name (with pencil), a variation selector, **Landowners: N** (each known owner counted once, plus a count of properties whose owner is unknown) and the property count. Back buttons go to All AOIs and to Layers. (REQ281)
  - Opening an AOI goes to **Layout** by default. (REQ041, REQ058)
  - Section buttons switch on and stay on until clicked again, and several sections can be shown on the map together. (REQ151) Each section's map shows only its own layers plus general ones (basemap, AOI boundary).
  - Groups inside a section can be collapsed and start collapsed. (REQ149) Each reference layer has an always-visible "Show on map" checkbox. (REQ248)
  - Switching sections never moves the map. **Only Airports** zooms out to include the nearest airport. (REQ268, REQ090)
  - Rarely used sections (Mining, Nearby energy projects) stay hidden until added through **Edit sections**, a small link at the bottom. Custom sections are removed with a bin icon. (REQ031, REQ054, REQ092)
  - The Identify tool is on the AOI map toolbar. (REQ179)
- **Do not carry over:** raw layer lists such as "Generated results", "Empty/additional" and "Original source" in the AOI (REQ027); section headings with count badges; the Roads, Watercourses and Evidence tiles (REQ029, 030, 091); a small Presentation link (REQ073).
- **Sources:** REQ013, 020, 027–031, 041, 058, 090–092, 149, 151, 179, 248, 268, 281.

### 11. Layout section (view mode)
- **What the owner wants:** a calm view of the land with dwellings in context.
- **Agreed behaviour:**
  - Shows the AOI boundary and the included properties with soft varied fills (no blue property outlines), plus dwelling points. No dwelling buffers are shown here. A checkbox can hide the dwelling points. (REQ078, REQ095, REQ096, REQ110, REQ234)
  - A summary shows area, property count (with * if there is other land) and the Edit layout button. The Land group is called **Edit**. (REQ258)
- **Do not carry over:** rainbow-coloured parcels and strongly coloured buffers (REQ234); owner labels outside Landowners (REQ034).
- **Sources:** REQ034, 078, 095, 096, 110, 234, 256–258.

### 12. Dwellings: internal, external, buffers
- **What the owner wants:** to see which houses constrain the site, with setbacks that are clear to read.
- **Agreed behaviour:**
  - Dwelling candidates within **2 km** of the AOI come from the reference building/dwelling layer.
  - A dwelling inside the AOI boundary is **internal**, usually an involved landowner. One outside is **external**.
  - Each dwelling gets a setback circle: by default **1,000 m internal** and **1,500 m external**, editable per AOI. Shed default 0 m. A dwelling classed "does not exist" has no circle.
  - Circles are geometrically **smooth**, not polygon-boxy, at every zoom. (REQ072, REQ209)
  - When the boundary changes, internal/external labels and circles update instantly in the Edit layout preview.
- **Do not carry over:** showing the raw "buildings" layer where dwelling buffers were meant (REQ076); the Buildings group switched on at startup (REQ116).
- **Sources:** REQ071, 072, 076, 077, 209; model.py defaults; 00-main 2026-11-04.

### 13. Verify dwellings
- **What the owner wants:** very fast checking of candidate dwellings: "there should only be one button … if I click and drag over the dwelling then it should prompt me to press R for residential dwelling, X for does not exist, S for shed and O for other … click and drag the dwelling it will move it … double click it will add a dwelling. This should happen really quick" (10 Nov).
- **Agreed behaviour:**
  - The Dwellings section has one **Verify** mode button. (REQ105, REQ266)
  - **Drag a box** over empty map to select points (or click one point). A prompt shows the keys: **R** residential, **X** does not exist, **S** shed/storage, **O** other, **C** custom.
  - **C** marks the dwelling as residential and immediately asks for its own setback distance (any value, 0 m upwards). Use it when an external owner agrees to turbines closer, or a dwelling wants more than 1.5 km. The value is visible, editable and resettable. (REQ267)
  - **Drag a point** to move it. **Double-click** empty map to add a dwelling. **Escape** leaves Verify.
  - The map updates instantly. Saves are batched in the background and rolled back with a message if a save fails.
  - Every decision records who and when.
  - After changes, available land is marked stale.
- **Do not carry over:** a separate per-dwelling review form; a candidate count that mixes classes (show "N unverified building candidates" and "N classified Other" separately).
- **Sources:** REQ105, 263, 266, 267; 00-main 2026-11-10T03:28–03:39; functionality audit.

### 14. Setbacks
- **What the owner wants:** setbacks in their own place, showing only what is relevant.
- **Agreed behaviour:**
  - **Setbacks** is its own collapsed group in Dwellings, next to Verify.
  - It shows internal and external distances. A shed distance appears only if sheds exist. Each Other and each Custom dwelling gets its own distance row. (REQ264)
  - Changing a setback redraws the circles instantly and marks available land stale.
- **Sources:** REQ264; 00-main 2026-11-10T03:36.

### 15. Dwelling legend and colours
- **What the owner wants:** a legend anyone can understand: "if I can't understand what this means no one else will" (4 Nov).
- **Agreed behaviour:**
  - Internal and external use **different colours**. A verified dwelling uses a **different shade of the same colour**, for example external orange becomes deeper orange. Verified entries show in the legend only once some dwellings are verified. (REQ089)
  - Dwellings use a **circle** symbol in the legend and the AOI boundary uses a **square**. Turbines use a circle. (REQ089, REQ106)
  - Background/reference dwelling points (not part of the AOI) all share one colour, labelled "Dwellings". (REQ112, REQ140)
  - Reviewed buffer shades must be clearly visible: orange, not brown. (REQ111)
- **Do not carry over:** REQ104's "all dwelling points one colour" (corrected by REQ112: "I meant these dwelling points should be one color. not the ones that are in or around the AOI").
- **Sources:** REQ089, 104, 106, 111, 112, 140; 00-main 2026-11-04T04:35, 05:12, 05:49.

### 16. Constraints and available land
- **What the owner wants:** "when I click on constraints … come up in the full tab on the left … show all the constraints that are affecting the available land … hide and show those layers and also add new constraints and take others away" (4 Nov).
- **Agreed behaviour:**
  - **Constraints** opens as a full left panel listing every constraint that cuts available land. Each row has the name, a buffer distance (0–100,000 m), an **in use** switch and a separate **show on map** switch. (REQ114)
  - **Add constraint** has a searchable list of layers with clear names. Duplicate or historic layers are not offered. (Broad audit item 16) Remove uses a bin icon.
  - Default constraints: dwelling setbacks, wetlands (with the wetland setback), transmission lines (300 m), roads (200 m) and airports (5.6 km, 5,600 m, since 30 Nov 2026; was 5 km). Watercourses, Mining, Military and similar are available to add. The mining and military datasets are linked to their real layers. (REQ055, REQ056, REQ080 "the mining and military … should have those layers included")
  - Site-specific constraints can be attached to one AOI: for example the **Golden Plains 2023 Brolga buffers** or the **Willatook published Brolga areas (2026)** for an AOI near them. (REQ148, REQ255)
  - Centre-pivot circles and other drawn no-go areas count as constraints. (Turbines spec)
  - One button, **Save constraints & update land**, saves and recalculates. (REQ332) Until then, available land shows as stale.
  - The Turbines section can show available land, with a toggle. (REQ075)
- **Do not carry over:** the long multiselect dialog (REQ038); a separate Save and a separate Update land.
- **Sources:** REQ038, 055, 056, 075, 114, 148, 255, 332; 00-main 2026-11-04T05:53, 2026-11-08T23:05.

## AOI sections

Recommended order. Layout opens by default. Other spec writers cover the details of each.

1. **Layout**: land, boundary, properties, Edit layout (this spec).
2. **Dwellings**: points, Verify, Setbacks (this spec).
3. **Constraints**: full constraint panel and available land (this spec; in the old app it sat under Turbines).
4. **Brolga & wetlands**: wetlands, setbacks, Brolga breeding and sighting records, site-specific Brolga layers.
5. **Birds & bats**: Fauna 25/100 records without Brolga, Probable/Precautionary concern only.
6. **Native vegetation**
7. **Planning**: planning overlays by default; zones and land use optional.
8. **Cultural heritage**
9. **Wind**: wind maps, wind rose, dominant direction.
10. **Turbines**: generate/edit, count and MW at the top, available land toggle, show properties.
11. **Grid**: existing lines by voltage, substations, user substations and routes.
12. **Telecom**
13. **Airports**: the only section that moves the map.
14. **Landowners**: property pages, titles, research, document ordering.
15. **Military** (optional, added via Edit sections)
16. **Mining** (hidden until added)
17. **Nearby energy projects** (optional)
18. **Next steps**: always last.

Small links below the sections: **Export**, **Edit sections**.

## Rules the geometry must always obey

Each rule is testable on fixtures and on the migrated AOIs (Site C, Site D, Site H). Areas are measured in GDA2020 / MGA zone 55 (EPSG:7855).

1. Removing a property never removes land that a still-selected property, parcel, split side or drawn piece contributes. (Site C simulation lost 60.04 ha.)
2. Adding then removing the same piece returns exactly the previous boundary (area equal within 0.05 m²).
3. The preview, the saved result, the new variation and the reopened file give the same area for the same choices.
4. The boundary is always a valid polygon or multipolygon after saving, reloading and reprojecting. Invalid stored geometry is never possible. Legacy invalid input is repaired on a copy, with the area change shown before saving.
5. Gaps of 30 m or less between included land are bridged. Gaps over 30 m are not.
6. Gap bridges never fill an excluded parcel, a true notch of a single property or a real hole.
7. Removing a piece also removes any bridge that only that piece needed. No orphan strips remain.
8. No interior seam, sliver or hole smaller than 1 m² exists in the boundary. Real holes are kept.
9. Property and parcel source geometry is never modified, straightened or snapped.
10. A parcel-mode change keeps the parent property's PFI, landowner, titles and research. The property count does not change because of parcel edits.
11. Every parcel of a parent property is classified as included, excluded or unresolved (with a reason). None silently disappears.
12. A parcel enters the layout only by explicit id, never because a sub-metre overlap touched it.
13. Properties are drawn once each: no stacked duplicates at the same location.
14. A dwelling is internal if and only if its point lies inside the current boundary. The label updates on every boundary change.
15. A setback circle is a true circle of the stated radius (at least 64 segments) around the point. "Does not exist" has no circle, and Custom uses its own radius.
16. Available land equals the boundary minus all enabled constraints, and it is marked stale whenever the boundary, dwellings, setbacks or constraints change.
17. A late server response for an old map view never replaces the current view's data.
18. Turbines, locked turbines and manual edits are never deleted by a layout change. Turbines left outside are flagged instead.

## Known old-app defects to design out

| # | Defect | Measured fact | Rewrite design |
|---|---|---|---|
| 1 | Whole-property removal subtracts overlapping land kept by another property | Site C r5: removing one property removed 60.04 ha of an overlapping kept property. Site H lost 25.53 m². Test case: 10,000 m² kept property ends up with only 7,500 m² covered | Boundary = union of what remains. Never "old boundary minus removed shape" (rule 1) |
| 2 | Stored pre-gap-join geometry becomes invalid after reprojection | Site D r17: all 5 property-removal previews fail ("Polygon is invalid"; repeated vertices) | Store pieces, not a base polygon. Validate after every round trip (rule 4) |
| 3 | Parcel loader misses parcels that exist on disk | Site D: 194 shown out of 278 records. One parent hit the 5,001-candidate scan limit. 82 missing parcels were found by id, 67 of them inside the AOI | Fetch by parcel id; report each parcel's status (rule 11) |
| 4 | A late response blanks the parcel view | Panning A→B→A: count fell from 1 to 0 when B's late response arrived | Request generation numbers (rule 17) |
| 5 | Every click resends and redraws unchanged geometry | Site D opening preview 2.48 MB (0.75 MB properties, 0.82 MB buffers). One removal took 372–1,234 ms on the server | Load once per version, compute clicks in the browser, change only what changed |
| 6 | Seams and stray strips after parcel removal | About 162 m² of stray strips (Site C r4). 8 microscopic holes hidden only by a display filter | Clean union (rule 8) |
| 7 | Mixed-mode duplicate selection | Parcel added, then clicked in Properties: 2 additions, Finish disabled | One selection model across modes |
| 8 | Save conflict hidden behind the Finish dialog | A 409 conflict was invisible | Errors shown in the dialog that caused them |
| 9 | Parcel selections expired after a timeout | 7 draft changes at risk (REQ309) | Drafts persist until Finish or Cancel |
| 10 | A sub-metre sliver pulled an unselected parcel into an order | Site C companion parcel 2009/PP2308 | Explicit id membership (rule 12) |
| 11 | Uncounted "other land" inside the outline | Site C: 55.96 ha of outline outside its 38 listed property shapes, unexplained | Every hectare traceable to a stored piece or a recorded bridge |
| 12 | Gap setting inconsistent | Old AOIs use 0, 30 or 60 m. A 60 m join would have added 34.19 ha to Site C | One default (30 m), shown visibly, and the AOI's setting preserved on migration |
| 13 | Property groups differ between Layout, Landowners and ordering | Site D: 157 saved parcels, 4 ordering parents, 0 Landowners property contexts | One membership model shared by all screens |
| 14 | Stale count left in a summary | `pending_native_parcels=1` with no pending parcel | Derive counts; never store them as facts |
| 15 | Constraints save and recalculation were separate steps | Users saved without updating land | One action (feature 16) |
| 16 | Slow first parcel loads | 30–50 s uncached; lookups scan a 3.3 GB file | Prebuilt id index or tiles at data-prep time |

Coverage of the old audit was 20 pass, 13 partial, 7 not tested and 2 not applicable. The untested items (excluded-parcel restore after reopen, split undo, delayed or out-of-order previews, a dwelling crossing the edited boundary) must be acceptance tests in the rewrite.

## What saved AOI data exists today

Store: `04 Data and outputs/Local_GIS_Workspace_2026-11-04_v6_12/User projects/projects.sqlite` (218 MB, read-only inspection).

- **Tables:**
  - `projects`: 17 rows; fields id, name, revision, payload (JSON), updated_at, undo, redo.
  - `history`: 94 rows; one full payload per revision.
  - `sources`: 15 user-registered layers (10000 HVP estate, 10001 Golden Plains Brolga buffers, 10009–10011 Willatook Brolga, connection maps).
  - `workspace`: 1 row; map view, AOI visibility, layer order, opacity, open draft.
  - `aoi_drafts`: 0 rows.
  - `views`: 0 rows.
- **Project payload (schema 2):** id, name, created_at, updated_at, active_layout, `source.family` (variation grouping), and `layouts[]`. Each layout has:
  - **settings**: metric_crs, inside_setback_m, outside_setback_m, shed_setback_m, dwelling_search_m, property_gap_m, property_source, dwelling_source, wetland settings, route_buffer_m, `turbine` (model, spacing, wind rose, GWA/NASA provenance) and `constraints[]` (key, name, enabled, buffer_m, sources).
  - **layers** (GeoJSON): boundary, properties, dwellings, wetlands, flocking, turbines, routes, no_go (centre pivots), evidence, substations.
  - **outputs** (derived): spacing ellipses, available land, dwelling buffers, wetland exclusions, combined exclusions.
  - **summary**, input_log, **aoi_inputs** (mode `composite`, base_boundary and entries of kind `source` or `drawing`), **aoi_gap_join** (gap_m, base/joined/added/blocked geometry), next_steps and analysis fingerprint/staleness.
- **Dwelling fields:** verification_status (unverified, residential_dwelling, does_not_exist, shed_storage, other), location_class (inside/outside), custom_setback, buffer_override_m, manually_added, reviewed_at, notes, source ids.
- **Saved AOIs and variations (latest revision):** the real list (names, revision numbers, property and turbine counts) is kept out of git; at the time it held about a dozen AOIs, several with two or three variations, plus five unnamed "New AOI" test records (see the open questions).
- **Other stores beside it** (other spec sections): `AOI archive` (abandoned AOIs), Titles, Landowner research, Document orders, Parcel input relationships, Property input cache, Wind cache, Source files, Presentations.
- **Migration notes:** keep history revisions as version history. Convert `aoi_inputs` entries and parcel masks into land pieces. Keep each AOI's own gap and setback settings. Verify the migrated boundary area against the saved one (and report differences, for example Site D's invalid base). Older AOIs (1 Big, 9, 18, Site C "Site C") have no `aoi_inputs`, only a property list and boundary, so migrate them as "property list plus a residual drawn piece" wherever the boundary is larger than the properties.

## Open questions for the owner

1. **Removed-area tool:** should Edit layout also let you draw an area to cut out of the layout, beyond Split and Parcels? *Recommend:* no for the first slice. Split and Parcels cover the cases you asked for.
2. **Default setbacks for new AOIs:** 1,000 m internal / 1,500 m external, as the old default? Existing AOIs also use 600/2,000 m (Site C) and 1,000/1,000 m (Site D). *Recommend:* yes, keep 1,000/1,500 m and migrate each AOI's own values.
3. **Old AOIs with 60 m or 0 m gap settings** (Site C, Site J, Site D): convert to 30 m? *Recommend:* keep their saved setting on migration, and show it with a one-click "use 30 m" option.
4. **The five "New AOI" records and "Site K" (empty):** migrate as normal AOIs, or put them straight into Abandoned? *Recommend:* migrate into Abandoned, where they can be restored.
5. **Constraints placement:** its own section (recommended above) or kept inside Turbines as in the old app? *Recommend:* its own section, matching the pipeline order dwellings → constraints → turbines.
6. **Site C's 55.96 ha of unexplained "other land":** keep it as a drawn piece on migration, or drop it? *Recommend:* keep it as a clearly labelled "unexplained land" piece for you to review, never dropped silently.
7. **Who may abandon or restore an AOI** now that everyone can edit: anyone, or only the creator? *Recommend:* anyone, with the action recorded in history.
