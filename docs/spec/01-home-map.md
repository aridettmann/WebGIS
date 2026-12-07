# Home map

Spec section 01 for the rewrite. Written 19 November 2026 from the owner's decisions (`docs/decisions.md`), the request log (REQ001–REQ345), the extracted chats in `docs/history/`, the project guide, the 9 November layer naming proposal (v2), and the old v6.12 code (used only to confirm what the old app currently does). Where the owner changed his mind, the **last** instruction wins, and the earlier one is listed under "Do not carry over".

## Summary

The home screen is the owner's "QGIS in a browser": one big map of Victoria with every prospecting layer listed down the left, where you scan the state for sites and then drill into an AOI. His words: "a replica of GIS, but on a web thing… all of the layers on the left side panel… select and unselect them, and… they show up on the map" (master chat, 20 Oct).

It should feel like Google Maps. Every layer, state-wide, should appear instantly at any zoom ("load as fast as the google maps base map", 9 Nov). The map is the main thing on screen. The panel stays plain and quiet, with few words ("make sure there is not much waffle", 20 Oct).

Defaults matter to him. Things he didn't ask for must start switched off, and the panel must open tidy (groups collapsed, legend hidden). What he sees in the list must match the map exactly: list order is draw order, a ticked box means the layer shows, and the legend explains only what is on screen.

Clicking anything should tell you what it is: Identify, legend highlighting, wind values. He also wants direct control of looks (transparency, colour wheel) without asking anyone.

All AOIs live on the home map as their own coloured outlines. You open an AOI from the list or by clicking its outline. Everything inside an AOI is covered in other spec sections.

All results remain preliminary prospecting information.

## Features

### 1. Three-level navigation: Layers (home) → All AOIs → one AOI
- **What the owner wants:** a clear split between the regional prospecting home page and AOI work. The app always opens on home, not inside an AOI ("when I open the web app I should go to the home page which shows all the layers I have not [an AOI]", 29 Oct).
- **Agreed behaviour:**
  - The app opens on the home Layers view. Exception: if an AOI was half-created when the app closed or reloaded, it reopens that unfinished AOI with its progress intact (29 Oct).
  - Home shows the layer panel with no "Prospecting home" heading (29 Oct, "get rid of this").
  - Back buttons are real, larger buttons: "← Layers" from All AOIs, and "← All AOIs" from an AOI. Each goes to exactly that level (REQ020–REQ022, REQ042).
  - Going to All AOIs keeps the current map position and zoom (chat 14, 4 Nov).
  - The generic AOI heading, count, plus and search controls appear only on the main Layers list (REQ023).
  - All AOIs shows no map legend (REQ175).
- **Do not carry over:** the "Working AOI" group at the top of home (29 Oct). The "Victoria extent" and "AOI extent" map buttons (REQ162). A second editing column (29 Oct: "I want all the functionality in the left"). Opening the app on Site H. Auto-start at Windows sign-in, which company security flagged and which was removed (29 Oct).
- **Sources:** REQ020–023, REQ042, REQ162, REQ175; 01-master 27–29 Oct; 05-aoi-workspace; 14-fix-web-gis-aoi-navigation (4 Nov).

### 2. Layer panel: groups, show/hide, collapse
- **What the owner wants:** the QGIS layer tree. Every layer has a checkbox, layers sit in groups, and the panel is quick to scan.
- **Agreed behaviour:**
  - Groups are collapsible. On first open every group is collapsed, but layers that are switched on stay on (29 Oct: "have these groupings closed but still selected").
  - A group checkbox hides and later restores exactly the children that were ticked. It must never switch on every child of a partly ticked group. His example: "if I have 5 layers open in infrastructure then when I check the check box… I want it to hide and unhide those 5 layers" (REQ164).
  - Clicking a layer name highlights it, which makes it the target for Identify and right-click. Highlighting is separate from the visibility tick box (REQ248 principle).
  - The mouse pointer over the layer list is a normal arrow, not a hand (4 Nov).
  - Every layer has an Edit appearance menu (feature 5).
  - Planning, native vegetation and bird/bat layers have an expandable category list under them (feature 6).
  - Layers whose data is still loading show "loading" and then "ready". They never sit silently empty (REQ178).
- **Do not carry over:** drag "grip" dots (27 Oct, "get rid of this symbol, just click and drag"). Raw AOI folder groups such as "Wind Pioneers AOIs", "New AOIs", "Operational" and "Abandoned" (REQ039, REQ085).
- **Sources:** REQ039, REQ047, REQ085, REQ164, REQ178; 01-master 27 & 29 Oct; 00-main-map-editor 4 Nov 03:26, 9 Nov 01:39.

### 3. Draw order = list order, with drag to reorder
- **What the owner wants:** "like in QGIS if a layer is above another layer in the legend then in the map that layer also is visually on top" (27 Oct, repeated 9 Nov as REQ225).
- **Agreed behaviour:**
  - The higher a layer is in the list, the higher it draws on the map. This applies to every kind of layer: polygons, lines, points, rasters and AOI outlines.
  - You reorder by dragging the row itself, within a group or between groups. Whole groups can be dragged too. Keyboard raise/lower is a fallback.
  - Each person's order is saved and survives reloads.
  - Sensible starting order within groups: points above lines above fills. Brolga breeding draws above Brolga sightings (REQ197), and both draw above wetlands (REQ243). Modelled Brolga breeding wetlands draw above other wetlands (REQ238).
- **Do not carry over:** the separate floating Fast Victoria control that drew above everything (REQ226, REQ275). A hard-coded order that ignores the list.
- **Sources:** REQ035, REQ197, REQ225, REQ238, REQ243, REQ275; 01-master 27 Oct; 05-aoi-workspace (v6.5 drag).

### 4. Layer styling rules (home map)
- **What the owner wants:** layers you can read over satellite imagery, with crisp edges, sensible see-through fills, and colours that group related things.
- **Agreed behaviour:**
  - **Polygon outlines:** every polygon layer has a clear, solid, crisp outline. Changing transparency changes the fill only; the outline stays solid ("every layer needs a very clear border… and that border need to be solid", 9 Nov; REQ189/190/207). The outline uses the same hue as the fill, and native vegetation outlines use the exact fill colour (REQ196). Unticking the layer hides both fill and outline.
  - **Default fill transparency:** 30% for all reference layers (REQ186). This was confirmed twice after it went missing (REQ203, 9 Nov 23:25). The 30% rule applies to the **home map only**. AOI working layers keep their own lighter fills (REQ236, see the AOI spec).
  - **Transparency control:** 0% transparency means completely solid. There is no hidden second multiplier, so a full bar is fully opaque (REQ168, REQ183).
  - **Fixed exceptions:** green planning-zone fills (rural/agricultural zones) are fully transparent, so only their outline shows (REQ221, 9 Nov). Turbines are 100% opaque (27 Oct).
  - **Points:** the RenewMap wind turbines are solid-colour triangles coloured by status, with no border or halo (27 Oct). Airports are bright green points. Airport 5 km buffers are smooth circles centred on the runway midpoint or airport, with a clear ring (21 & 27 Oct). Background dwelling points are one colour and labelled "Dwellings" (REQ104/112/140).
  - **Smooth geometry:** buffers are perfectly round, and property and dwelling-buffer edges are crisp, not boxy or fuzzy (REQ072, REQ188, REQ208, REQ209). Wind-farm and REZ boundaries are solid and crisp (REQ185, REQ187, REQ188).
  - **Lines:** transmission lines keep one colour per voltage (13 voltage classes) with matching legend keys. Only the substation symbol was restyled (REQ133, REQ138). The telecom buffer has solid edges on both sides (REQ198).
  - **Colour families on the home map:** the ordinary main map uses calm, normal colours. Bright, saturated colours belonged only to the old Fast Victoria picture (REQ247: "this bright colouring was only meant to be for the vic fast overlay not the whole project").
  - **Planning colours:**
    - Farming, agricultural and lower-conflict zones are greenish. Unsuitable areas such as national parks get a clearly different colour (rose-magenta) from livestock (REQ171).
    - Overlays use colour families: flooding in blues (REQ158), environmental significance in greens (REQ191), heritage in rose/red and not brown (REQ193, 17-chat), design and development (DDO) in indigo.
    - Quarry and bushfire must clearly differ (REQ192), and heritage must differ from DDO2 (REQ193). Schedules within one family may be similar shades.
    - Planning scheme boundaries each get a different colour plus a light matching interior tint, so you can tell which scheme you are in away from the edge (REQ159).
  - **Native vegetation:** endangered communities each get their own red shade, and other conservation-status groups get other colour families (REQ195).
  - **Wind maps:** see feature 8.
- **Do not carry over:**
  - The 10% default for the property layer (REQ167, replaced by the 30% rule).
  - Bright fast-overlay colours on normal layers (REQ247).
  - Rainbow or strong buffers on reference layers (REQ234).
  - Blue property outlines on top of coloured property fills (REQ110). Note: that request was about AOI views. On home, the general solid-outline rule now applies.
  - QGIS-rendered pictures of vector layers, which looked "fuzzy and transparent" (27 Oct). Everything vector is drawn natively.
- **Sources:** REQ072, REQ110, REQ133, REQ138, REQ158, REQ159, REQ167, REQ168, REQ171, REQ183, REQ185–REQ196, REQ198, REQ203, REQ207–REQ209, REQ221, REQ236, REQ247; 01-master 21 & 27 Oct; 02-map-styling; 17-fast-overlay.

### 5. Right-click "Edit appearance" (transparency and colour wheel)
- **What the owner wants:** to change how any layer looks himself, the QGIS way.
- **Agreed behaviour:**
  - Right-click any layer (reference layer, AOI outline or working layer) and choose **Edit appearance** (REQ165).
  - The dialog has a transparency slider in % with a live preview (fill only, as in feature 4) (REQ165, REQ207).
  - Colour is picked with a visible **colour wheel**, a brightness slider and a hex box (REQ199, REQ227: "I want a colour wheel").
  - Buttons: Save, Cancel (reverts the preview) and **Original colours** (removes the override; transparency is kept).
  - Multi-colour category layers keep their palettes, but transparency still works. Single-colour rasters such as the telecom buffer can be recoloured.
  - Each person's choices are saved and take priority over defaults.
- **Do not carry over:** the tiny colour swatch (REQ227).
- **Sources:** REQ165, REQ199, REQ227; project guide 9 Nov.

### 6. Category controls for planning, native vegetation and birds & bats
- **What the owner wants:** to see only the zones, overlays or vegetation types he cares about, with a legend that follows what is on screen.
- **Agreed behaviour:**
  - Under each planning layer (Planning zones, Land use, Planning overlays) there is a **Categories** dropdown. You can untick categories, use **Only** for one, **Hide all** and then tick a few, and **Undo** the last change (REQ172, REQ173).
  - The list shows the categories present in the current view and updates as you pan. Any category you changed by hand stays listed even after it leaves the view (REQ173).
  - Filters change the display only, never the source data.
  - **Native vegetation** uses the same control structure (REQ250). Its rows show the community name (EVC) and conservation status, ordered most endangered first (REQ180). Bioregion is kept. Within each status, the AOI view sorts rows by nearest to screen centre (REQ239, AOI spec).
  - **Birds & bats** (raw Victorian fauna records, Brolga excluded) uses the same structure and concern ranking (REQ340). It shows only the Probable and Precautionary concern groups (REQ343).
  - The 25 m and 100 m record variants are treated as the same species category (REQ131).
- **Do not carry over:** the curated bird draft that was rejected (REQ339). Separate legends that behave differently per layer.
- **Sources:** REQ131, REQ156, REQ158, REQ172, REQ173, REQ180, REQ250, REQ339, REQ340, REQ343.

### 7. Adaptive map legend
- **What the owner wants:** "an adaptive legend that changes depending on what layers are in view" (8 Nov). It must not get in the way.
- **Agreed behaviour:**
  - The legend shows only the categories actually visible: ticked layers, inside the current view, at current transparency. Examples are voltage classes, turbine statuses, AOIs shown and planning categories present (REQ141).
  - It updates when you toggle, pan, zoom, change appearance or when data finishes loading.
  - It is **collapsed by default** on every load. Click "Map legend" to open it (REQ144).
  - It never covers map controls or other content; it sits clear of the footer and other panels (REQ132).
  - **Scroll stability:** if you are reading a row (e.g. BMO), that row stays put on screen while other rows come and go during panning (REQ176).
  - Symbols match the map: squares for areas, circles for points (dwellings, turbines), lines for lines (REQ089, REQ106).
  - Labels state what things mean, e.g. "5 km airport buffer" (REQ134) and "Dwellings" (REQ140).
  - Wetlands rows distinguish the wetland types with matching swatches (REQ079, REQ177).
  - Brolga records come first in the legend, above wetlands (REQ243).
- **Do not carry over:** a legend on the All AOIs screen (REQ175). A legend that jumps back to the top on every update.
- **Sources:** REQ079, REQ089, REQ132, REQ134, REQ140, REQ141, REQ144, REQ175–REQ177, REQ243; 00-main-map-editor 8–9 Nov.

### 8. Linking map features and legend rows (hover and click)
- **What the owner wants:** to point at something and immediately know which legend entry it is, and the reverse.
- **Agreed behaviour:**
  - **Legend → map:** hovering a category row (e.g. a vegetation community or a species) highlights every matching feature on the map. The highlight clears when you leave the row (REQ233). It stays steady with no flashing while the mouse rests on the row (REQ245).
  - **Map → legend:** hovering a feature of a categorised layer highlights that feature and its legend row (REQ251). Hovering does not force hidden categories to show.
  - **Click → legend:** clicking a feature opens the legend at that feature's exact category and highlights it. Where layers overlap, it picks the topmost painted feature. Transparent interiors do not block layers underneath. Clicking empty map clears the selection (REQ261; owner 10 Nov: "if there are layers on top of each other show the one on top").
- **Do not carry over:** hover banners showing address or area on properties (REQ137). Click instead (feature 9).
- **Sources:** REQ137, REQ233, REQ245, REQ251, REQ261; 17-fast-overlay 10 Nov.

### 9. Identify (click for information)
- **What the owner wants:** click a spot and read the real attributes of what is there, quickly.
- **Agreed behaviour:**
  - An **Identify** button is on the map toolbar on home and in AOI views (REQ179).
  - Pressing Identify asks once: **Highlighted layer** or **All visible layers** (REQ200, which replaced the earlier highlighted-only rule REQ194).
  - Highlighted layer means only the layer highlighted in the panel is queried. If no layer is highlighted, the layer is hidden, or the layer cannot be queried, a clear message says so.
  - All visible layers queries every ticked layer, including wind maps.
  - Results open on the first match. **Previous / Next** arrows and a "2 of 5" counter step through overlapping results without reopening popups (REQ201).
  - Results always show original source attributes, e.g. EVC name and code, zone code, voltage (REQ202).
  - A plain click on a property (when the property layer is on) shows address, area, property ID (PFI) and parcel SPI (REQ084, REQ137).
  - **Wind maps:** clicking where a wind map is visible shows the value at that point, with units if the source states them. If units are unknown, it says so and invents nothing (REQ169). In Identify "Highlighted layer" mode, only that wind map is sampled (REQ332).
  - Late answers are thrown away if the highlight has changed meanwhile.
- **Do not carry over:** the non-working first Identify (27 Oct). Mandatory highlighted-only Identify (REQ194, superseded).
- **Sources:** REQ084, REQ137, REQ169, REQ179, REQ194, REQ200–REQ202, REQ332.

### 10. Wind maps
- **What the owner wants:** wind resource maps he can read at a glance and with fine detail.
- **Agreed behaviour:**
  - The three wind-speed maps (blended, day, night, all at 150 m) share one colour ramp: purple → blue → green → yellow → orange → red, with only a small pale/white tail at the very top (REQ170, REQ219). Each has a numeric legend.
  - The power-price-weighted value map and the shear map keep their own honest scales. The power-price map is shown in fine steps (about 40 colour stops and a 20-value legend) because the owner wanted "more granular" detail (REQ160, REQ204).
  - Pixels are shown at native resolution, with no smoothing that invents values.
  - Clicking shows the value (feature 9).
- **Do not carry over:** the mostly-white ramp (REQ219).
- **Sources:** REQ160, REQ169, REQ170, REQ204, REQ219.

### 11. "See everything state-wide, fast" (old Fast Victoria overlay)
- **What the owner wants:** to switch on all the layers he cares about (his 9 Nov Edge view of about 37 layers) and pan anywhere in Victoria with them all showing "as fast as the google maps base map", while Identify still returns real attributes. He was frustrated by first-visit waits: "why is it not as fast as google maps" and "surely there are ways to make this faster" (9 Nov). He explicitly wanted everything prebuilt.
- **Agreed behaviour (rewrite):**
  - There is **no separate overlay layer**. The normal layers are themselves fast: they are prebuilt map tiles drawn by the browser (see `architecture.md`).
  - Any combination of layers appears at any zoom across Victoria with no "generating" wait. Panning and zooming feel like Google Maps.
  - Identify, click-to-legend and hover work everywhere, because the real features are in the tiles.
  - Each layer keeps its own checkbox, order, transparency and colours. The old overlay forced a single frozen combination.
  - The layer list position always decides drawing order (REQ275 intent).
  - There is enough detail at close zoom that property-scale features are crisp. The old raster got one extra zoom level because it lacked detail (REQ262).
  - Optional: a one-click saved **view preset** (e.g. "My prospecting view") that ticks the owner's chosen set at once. This reproduces the convenience of the overlay (see open questions).
- **Do not carry over:**
  - The baked raster picture and its frozen colours.
  - The bright-only palette. Its owner-chosen tweaks (brighter planning overlays, no greens or browns in overlays, non-brown heritage) applied only to that picture (REQ230, REQ247).
  - Removal of grid, substations, telecom and dwellings from the picture, which only made sense for a frozen bake (REQ206, REQ229).
  - The "?fast-overlay=1" mode, launchers, render threads and cache.
  - Black offshore NoData.
- **Sources:** REQ202, REQ206, REQ222, REQ226, REQ228–REQ230, REQ241, REQ247, REQ261, REQ262, REQ275; 17-web-gis-victoria-fast-overlay; 00-main-map-editor 9 Nov 04:46.

### 12. Basemap and imagery
- **What the owner wants:** sharp satellite imagery under everything, never blank holes.
- **Agreed behaviour:**
  - Satellite imagery is on by default and listed as a normal bottom layer ("Google imagery" today).
  - It loads progressively: while detail loads, show the coarser image stretched, never blank or blocked squares (REQ080).
  - Imagery is high definition at close zoom. The 10 m prepared satellite picture was "visibly blurry" and rejected for close work (REQ278). The old app reached HD through cached online tiles (21 Oct fixes).
  - Repeat views come from a local cache. The old app measured 0.23 s.
  - The basemap is separate from data layers, so it can be switched off or swapped.
- **Do not carry over:** Sentinel-2 10 m imagery as the only basemap (REQ241/278). Bulk-saving Google tiles: Google restricts this, as noted 9 Nov in 17-chat.
- **Sources:** REQ080, REQ241, REQ278; 01-master 21 Oct; 17-fast-overlay 9 Nov.

### 13. AOIs on the home map (All AOIs list)
- **What the owner wants:** see every AOI on the map, tell them apart, and open or delete them easily without risk of losing one.
- **Agreed behaviour:**
  - The **AOIs** group is at the top of the layer list. It uses the same names and order as the All AOIs screen (REQ085): numeric order as shown, e.g. AOI 2, AOI 7, AOI 20, AOI 70 (REQ123).
  - Variations (e.g. "AOI 7", "AOI 7 small", "Land Titles") are grouped as variations of one AOI and chosen inside the AOI, not listed separately (REQ039, REQ040).
  - Each AOI has its own show/hide checkbox (REQ123). The AOIs group header checkbox shows or hides all of them at once, with mixed state shown (REQ155, REQ253).
  - Each AOI has a distinct stable colour. Outlines are solid, and the fill is 80% transparent (REQ115, REQ254).
  - Hovering an AOI in the list or on the map highlights it with a stronger outline and fill, and the highlight clears exactly on mouse-out (REQ115).
  - Open an AOI by clicking its name in the list, or by clicking its outline on the map. Where outlines overlap, offer a short chooser (REQ040; chat 14, 4 Nov).
  - **Delete:** a small bin icon beside each AOI (REQ052, REQ054). One confirmation with Cancel / Abandon and no typing of the name (REQ053). The AOI moves to "Abandoned AOIs", where it can be restored ("resurrect them if I want", 4 Nov). Nothing is ever hard-deleted from the list.
  - Renaming an AOI is available (REQ314, AOI spec).
- **Do not carry over:** typed-name confirmation (REQ053). Folder headings such as "Wind Pioneers AOIs" (REQ039). Hover banners. Zooming out to all AOIs when you go to All AOIs (chat 14).
- **Sources:** REQ039, REQ040, REQ052–REQ054, REQ085, REQ115, REQ123, REQ155, REQ253, REQ254, REQ314; 00-main-map-editor 4–5 Nov; 14-fix-web-gis-aoi-navigation.

### 14. Create AOI (entry point from home)
- **What the owner wants:** start a new AOI quickly and clearly, seeing only what helps pick the boundary.
- **Agreed behaviour:**
  - A **Create AOI** button on home starts the flow. When pressed, the map switches off all layers except the ones that help choose the boundary (REQ166):
    - the full property layer, all sizes (decisions.md)
    - the 1 km dwelling buffers layer ("Buffers around building groups — 1 km", source 381), not raw building points (REQ076, REQ077)
    - the basemap
  - Parcels are available as an alternative input.
  - While selecting: a property-picking cursor and short click instructions at the bottom right (29 Oct). Clicking adds or removes a property instantly (decisions.md: "instant click-to-add/remove").
  - Cancel restores the exact previous layer view (REQ166).
  - An unfinished AOI survives reload (feature 1).
  - The wind rose is fetched automatically once the AOI is saved (AOI spec; REQ317). Note: outside-service calls need the owner's approval in the rewrite.
- **Do not carry over:** green building-candidate dots on Create AOI (REQ076). The 30 ha property cut (decisions.md, REQ259).
- **Sources:** REQ076, REQ077, REQ166, REQ259, REQ317; 01-master 29 Oct.

### 15. Send to Google Earth (pick tool)
- **What the owner wants:** jump to an exact spot in Google Earth for a 3D look, without accidental jumps.
- **Agreed behaviour:**
  - A Google Earth button on the map toolbar. Pressing it **arms** the tool and changes the cursor.
  - The **next** map click shows the coordinates and opens Google Earth Web at that exact point, with a visible pin there (REQ108, superseding REQ050).
  - After one use, or on Esc, the tool disarms.
  - Ordinary map clicks never open Google Earth.
- **Do not carry over:** "click any point then press the button" (REQ050; owner: "this click on any point and sending it to google earth is a bit annoying", 4 Nov). The first version that opened the map centre (chat 11).
- **Sources:** REQ050, REQ108; 11-add-click-to-open-google-earth; 00-main-map-editor 4 Nov 05:43.

### 16. My own layers ("Local files")
- **What the owner wants:** add GIS files he or ChatGPT produced, e.g. the HVP forestry estate, Willatook Brolga setbacks and connection-route maps, and use them like any other layer.
- **Agreed behaviour:**
  - The **Add data** action uses a normal **Browse files** picker (REQ046). Pasting a path is not enough.
  - Accepted formats: GeoPackage, GeoJSON, KML/KMZ, Shapefile (select .shp, .shx, .dbf and .prj together), GeoTIFF and ASC.
  - Added layers go into a "My files" / Local files group. They get the same panel features as everything else: tick box, order, appearance, Identify, legend.
  - Existing added layers carried over: the HVP forestry estate (Victoria) (REQ044/045), Golden Plains 2023 Brolga buffers (REQ148), Willatook published Brolga setbacks and corridors (REQ252), Victorian wind-farm connection research and routes (REQ211, REQ220), and Willatook / Ryan Corner / Hawkesdale connection route maps (REQ342).
  - In a shared setup, added layers should be visible to the whole team. Their files are stored in the shared folder.
  - Added layers can also be used as AOI land inputs (REQ051, AOI spec).
- **Do not carry over:** a generic "import area" feature unrelated to the actual layer (REQ045 clarification).
- **Sources:** REQ044–REQ046, REQ051, REQ148, REQ211, REQ220, REQ252, REQ342; 00-main-map-editor 4 Nov 03:12–03:22.

### 17. Layer names
- **What the owner wants:** names "more understandable" than raw file names (9 Nov). Each name says what is mapped plus a key qualifier.
- **Agreed behaviour:**
  - Use the 9 Nov proposal v2 names as the user-facing names. Keep the original technical name and source in the layer's details/Identify.
  - The owner's explicit corrections are fixed:
    - "Wetlands — international significance", "Wetlands — national significance" and "Wetlands — state significance" (the state-significance designation of source 411 still needs checking) (REQ212)
    - "Telecommunications buffer" (REQ213)
    - "Substation outlines" (REQ214)
    - "REZ - 2026" (REQ215)
    - The AOI section is called "Telecom" (REQ218)
    - Background dwelling points are labelled "Dwellings" (REQ140)
  - The rest of the proposal was not reviewed line by line. Treat those names as accepted drafts, with the owner able to rename any layer (see open questions).
  - AOI-derived layers follow the pattern "AOI name · variation · purpose", e.g. "AOI70 · V2 · Boundary".
- **Sources:** REQ140, REQ210, REQ212–REQ215, REQ218; Layer_Naming_Proposal_2026-11-09_v2; 00-main-map-editor 9 Nov 05:42–06:00.

### 18. Measure
- **What the owner wants:** a measure tool that actually works ("make the measure function more functional", 27 Oct).
- **Agreed behaviour:**
  - Distance and Area modes, with a live reading while drawing.
  - Click to add points. Double-click or Finish ends the measurement. Undo and Clear are available.
  - Units are metres/km and hectares.
- **Sources:** 01-master 27 Oct; 06-dwellings-and-constraints (v6.7).

### 19. Remembered view and settings
- **What the owner wants:** the app comes back the way he left it, but his requested defaults must actually show (he twice asked "what happened to the default 30%", REQ203).
- **Agreed behaviour:**
  - Each person's map position, layer ticks, order, appearance edits and category filters are saved and restored.
  - Hard rules beat saved state on every open: groups start collapsed, the legend starts collapsed, and the Buildings layers and the full property layer start off (REQ116, REQ048).
  - Unset layers use the catalogue defaults.
  - A **Reset to defaults** action restores the "Default state on first open" below.
- **Sources:** REQ048, REQ116, REQ144, REQ203; old `map.js restoreWorkspace`.

## Default state on first open

These are the final values after all corrections.

- **Screen:** home Layers view, or the unfinished AOI if one was mid-creation. The map is fitted to all of Victoria, or the person's last view if one is saved.
- **Panel:** all groups collapsed. Infrastructure is collapsed too (REQ047 overrode the 29 Oct "grid and substations open"). Ticked layers stay ticked inside collapsed groups.
- **Legend:** collapsed (REQ144).
- **Layers ON:**
  - Satellite imagery basemap
  - Substation outlines
  - Electricity terminal stations
  - Electricity transmission lines
  - Transmission projects in development
  - Wind turbines (RenewMap)
  - Wind, solar and battery project layouts
  - Saved AOIs, each with its checkbox ticked

  The grid layers were restored after they vanished (REQ296). The basemap, other wind and solar farms and their turbines were requested on 29 Oct ("the base map and the other wind and solar farms should be still there as well along with their turbines").
- **Layers OFF:** everything else, notably:
  - REZ - 2026: first on (REQ163), then "do not select REZ by default" (REQ297, last)
  - All other REZ variants
  - Property boundaries (REQ048)
  - Buildings and building clusters, which the old startup forced off (REQ116)
  - Wind maps
  - Planning
  - Native vegetation
  - Birds & bats, Brolga and wetlands
  - Mining
  - Local files
- **Fill transparency:** 30% for reference polygons. Outlines are solid. Green planning-zone interiors are fully transparent. Turbines and points are opaque.
- **Identify:** off until pressed. **Google Earth:** not armed. **Measure:** off.
- **Removed entirely:** Airports + Helipads (21 Oct), Brolga WP (REQ182), historic wetland_1788 and wetland_1994 (REQ184), and the extent buttons (REQ162).

## Layer list

The old catalogue has **463 source layers**: 84 reference/thematic layers plus 379 AOI/layout outputs, plus 14 working AOI layer types.

The 379 AOI outputs (title parcels, AOI boundaries, dwelling points and buffers, turbine layouts, routes, by AOI and variation) **do not appear as raw layers on home**. They belong inside each AOI, and home shows only one outline per AOI (feature 13).

The 84 reference layers fall into these families:
- Land and property
- Planning
- Roads and road land
- Crown land and easements
- Environment (native vegetation, biodiversity habitat, bird and bat records, Brolga records, wetlands and Brolga habitat)
- Cultural heritage
- Grid infrastructure
- Energy projects
- Wind maps
- Renewable energy zones
- Constraints and hazards (airports, mining and quarrying, military, telecommunications, roads, watercourses, exclusion zones)
- Terrain
- Reference prospecting areas
- Buildings
- Basemap
- Local files

Proposed groups follow the naming proposal, in this order: AOIs; Grid & energy; Wind; Land & planning; Environment; Heritage; Other constraints; Reference areas; Buildings; My files; Basemap.

| Proposed group | User-facing name | Old name / old id | Default | Notes |
|---|---|---|---|---|
| AOIs | (one row per AOI, e.g. "AOI 70") | AOI's tree | on | Distinct colours, 80% transparent fill, bin icon |
| Grid & energy | Substation outlines | Substation Layout WP / 446 | on | Owner-approved name |
| Grid & energy | Electricity terminal stations | Terminal stations / 447 | on | |
| Grid & energy | Electricity transmission lines | Electricity_Transmission_Lines / 448 | on | Colour by voltage (13 classes) |
| Grid & energy | Transmission projects in development | 449 | on | Solid boundary |
| Grid & energy | Wind turbines — RenewMap, Australia-wide (7 Dec 2026) | 452 | on | Status-coloured triangles, opaque; cut at Victoria's border |
| Grid & energy | Wind farms (RenewMap) | new (7 Dec 2026) | off | One status-coloured point per wind project |
| Grid & energy | Wind, solar and battery project layouts | 453 | on | Solid boundary; Wind/Solar/Battery filter |
| Grid & energy | Wind farm cable routes | wind_farm_cable / 450 | off | |
| Grid & energy | Data centres (RenewMap) | 454 | off | |
| Grid & energy | Wind-farm grid connections (research) | local file, REQ211/220/342 | off | Owner's researched routes |
| Grid & energy | REZ - 2026 | Rez_2026 / 492 | off | Owner-approved name; solid purple outline |
| Grid & energy | Renewable energy zones — western boundary; Indicative REZ 2026 GIS source | 491, 493 | off | Variants; consider hiding |
| Wind | Wind value — power-price weighted (150 m) | Overall Value 3 (Power Price)-WS150 WP / 457 | off | Fine-step legend |
| Wind | Blended / Daytime / Night-time wind speed at 150 m | 459 / 460 / 461 | off | Shared purple→red ramp |
| Wind | Wind shear exponent (alpha) | ShearAlpha WP / 458 | off | Own scale |
| Land & planning | Property boundaries | Property Size With WF's / 548 (in rewrite: full Vicmap property, all sizes) | off | Click → address, area, PFI, SPI |
| Land & planning | Land parcels | v_parcel_mp / 465 | off | |
| Land & planning | Planning zones | All Zones / 462 | off | Categories; green zones transparent |
| Land & planning | Land use classifications | Land Use / 463 | off | Categories |
| Land & planning | Planning overlays | plan_overlay / 464 | off | Categories; colour families |
| Land & planning | Planning scheme boundaries | 466 | off | Coloured edges + light tint |
| Land & planning | Crown land tenure — areas / lines; Mapped easements | 469 / 468 / 467 | off | |
| Land & planning | Road corridor areas; Government road areas | 470 / 471 | off | |
| Environment | Native vegetation communities — 2005 | Native Veg 2005_evcbcs / 415 | off | EVC + status legend, red shades for endangered |
| Environment | Birds & bats (fauna records, excl. Brolga) | 393–402 and raw Fauna 25/100 | off | Probable + Precautionary only; 25/100 merged |
| Environment | Brolga breeding records / Brolga sighting records | 403–406 | off | Breeding above sighting; above wetlands |
| Environment | Brolga breeding wetlands — modelled suitability | 408 | off | Above other wetlands |
| Environment | Wetlands — international / national / state significance | 409 / 410 / 411 | off | Owner-approved names |
| Environment | Brolga habitat — modelled; Brolga flocking areas; Brolga screening — combined preliminary | 417 / 420 / 419 | off | |
| Environment | Golden Plains brolga buffers — preliminary (2023); Willatook published Brolga setbacks | local 10001; REQ252 | off | |
| Environment | Southern bent-wing bat habitat — modelled | 418 | off | |
| Environment | Restricted biodiversity records; Habitat value — 2024; Key Biodiversity Areas; Combined biodiversity value; Habitat importance | 414 / 416 / 437 / 444 / 445 | off | |
| Heritage | Victorian Heritage Register sites; Heritage Inventory sites; Cultural heritage sensitivity areas | 390 / 391 / 392 | off | Rose/red, never brown |
| Other constraints | Airport locations; Airport runways (5 km circles) | 387 / 384 | off | Bright green points; smooth cyan rings |
| Other constraints | Telecommunications buffer | Telecom line WP / 389 | off | Owner-approved; solid edges |
| Other constraints | Mining licences / Retention / Prospecting / Exploration / Quarry work authorities — current; Mineral sands; Mining register | 421–427 | off | |
| Other constraints | Military areas (OpenStreetMap) | Military WP / 432 | off | |
| Other constraints | Road buffers — 250 m; Mapped watercourses | 430 / 431 | off | |
| Other constraints | Wind farm exclusion areas — source reference | 495 | off | Solid boundary |
| Other constraints | Elevation contours | 494 | off | |
| Reference areas | Reference prospecting areas — refined / full list / broad | 544 / 545 / 546 | off | Wind Pioneers sites |
| Buildings | Building points — unverified candidates; Building cluster centres; Buffers around building groups — 1 km | 383 / 382 / 381 | off (forced) | 381 used by Create AOI; points labelled "Dwellings" |
| My files | HVP forestry estate — Victoria | local 10000 | off | Ownership not title-verified |
| Basemap | Satellite imagery | Google imagery / 549 | on | Source to be confirmed |

Legacy/hidden entries not carried over: 385, 386 and 388 (old airport variants), 407 (Brolga WP), 412 and 413 (wetland_1788/1994), 428 (hidden exploration filter), 429 (legacy mining layout, unless the owner wants it). Hidden local entries 10003–10008 need checking against the old `app-config.json hidden_map_layers`.

## Known old-app problems to design out

- **Slow first view of any area:**
  - Uncached Fast Victoria detail took 6–21 s per tile group, and 19.18 s for a cold group. A native sample took 13.2 s, cut to 4.2 s with threads. Only cached tiles were fast (8–24 ms).
  - The owner asked "why is it not as fast as google maps".
  - Fix: everything prebuilt as vector tiles. No on-demand rendering.
- **Click lookups slow after restart:** 16 s for the first pick, versus 0.34–0.44 s warm (REQ261/262).
- **Heavy layers slow or never loading:**
  - Native vegetation was slow and in one case never loaded (REQ156, REQ178).
  - Building clusters took 2.3 s for 4,218 polygons.
  - Airports took about 8 s before compaction, about 0.1 s after.
  - Layer setup took 2.52 s, cut to 0.094 s.
  - The property layer had to be cut to properties over 30 ha "because they were making the thing too slow" (10 Nov). The rewrite must carry the full layer at speed.
- **Duplicated drawing:** the same properties were drawn by several stacked layers (REQ304). One source must mean one drawing.
- **Fuzzy or QGIS-rendered images** standing in for vector layers (27 Oct). Turbines faded at 65% opacity.
- **Things silently disappearing after unrelated changes:**
  - Transmission lines and substations vanished from home (REQ296), and Grid and Telecom stopped loading (REQ244, REQ246).
  - Bright fast-overlay colours leaked into the normal map (REQ247), and the 30% default leaked into AOI views (REQ236).
  - The 30% default seemed lost because saved settings overrode it (REQ203).
  - Need: clear separation of home vs AOI defaults, and tests for default state.
- **Legend:** it jumped to the top on every update (REQ176), flashed on hover (REQ245) and covered map content (REQ132).
- **Imagery:** it was blank, blocked or blurry at close zoom (REQ080, 21 Oct "slow and not working", REQ278).
- **Local server kept stopping:** "can't reach the site" (REQ122, REQ242, and several times in October). Requested changes were often installed but not visible until a refresh or release. The app should start reliably and say when a newer version is loaded.
- **Inconsistent behaviour per layer type**, e.g. outlines solid on some layers but not others, needing about 10 separate requests (REQ185–REQ198). Styling rules must be global, not per layer.

## Open questions for the owner

1. **Remembered vs fixed defaults:** should the app reopen with your last layer ticks and position, or always start from the default state? *Recommend:* remember your last view per person, but always start with groups and legend collapsed, plus a "Reset to defaults" button.
2. **Property layer look on home:** keep your original colouring by property size (the "Property Size With WF's" idea), now over the full all-sizes layer? Or use one colour with a crisp outline? *Recommend:* size-band colours with thin same-hue outlines and 30% fill. Small properties appear from closer zooms.
3. **Basemap source:** Google imagery can't be bulk-saved under Google's terms, and the free 10 m satellite was too blurry. Is there company-licensed aerial imagery (e.g. Vicmap/Nearmap), or should we keep streaming Google/Esri imagery online with a local cache? *Recommend:* stream an online HD provider with cache; use free satellite only as an offline fallback.
4. **Fast "everything" view:** now that all layers are fast, do you still want a one-click preset that switches on your 9 Nov set of about 37 layers? *Recommend:* yes, as "Saved views" that anyone can save and name, instead of a special overlay layer.
5. **Group structure:** adopt the flatter thematic groups above, or keep your original QGIS folder tree (Constraints › Environmental › Bird and Bat Sightings…)? *Recommend:* the flatter groups, with AOIs first.
6. **Layer names you haven't reviewed:** may we use the remaining proposal v2 names as-is, and let you rename any layer from its right-click menu? *Recommend:* yes.
7. **Abandoned AOIs:** after you bin an AOI, where should it be restorable from? (On 4 Nov you said "if I delete them I delete them".) *Recommend:* hide them from the list. Put a small "Abandoned AOIs (n)" link at the bottom of All AOIs to restore one.
8. **Duplicate source variants:** merge the 25 m/100 m bird record pairs, and the three REZ variants, into single layers? *Recommend:* yes. Keep one bird layer per dataset (source shown in Identify) and only "REZ - 2026" in the list, with the other REZ sources under a "more" item.
