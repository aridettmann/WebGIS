# AOI analysis: turbines, wind, grid, environment

Spec section 03. Written 19 November 2026 from the owner's decisions (`docs/decisions.md`), the request log (REQ001–REQ345), the owner's own words in `docs/history/`, the project guide and the old v6.12 code/reports (read only). Where the old app did something the owner later reversed, the final intent wins. All results remain preliminary prospecting information.

## Summary

- Inside an AOI the owner works through sections that each switch on their own map layers and legend. Sections stay on until clicked again and several can overlap (REQ151). Switching sections never moves the map, except Airports (REQ268).
- **Turbines** is the end of the screening chain. Every enabled constraint is cut out of the AOI to give "available land". A layout is auto-generated inside it, oriented to the dominant wind with directional spacing ellipses (8 rotor diameters along the wind, 3 across). The owner then hand-edits it: move, add, delete, lock. Regenerating keeps locked and hand-placed turbines.
- Turbine count and total MW sit at the top. A "Show properties" checkbox colours properties and shows turbines per property on hover. An issues browser lists every conflict. Turbines are never silently deleted.
- **Wind** shows the 150 m wind maps (a purple-to-red colour range with only a little white at the top), lets you click to read values and shows a full wind rose. When an AOI is created, the 150 m Global Wind Atlas rose is fetched once automatically and sets the spacing direction. NASA 50 m data is superseded.
- **Grid** shows existing transmission lines in 13 voltage colours and the substations. The owner can place, move, rename and remove their own proposed substations.
- **Brolga & wetlands** shows real breeding and sighting records above the wetlands. Published Brolga areas (Golden Plains, Willatook) can feed the turbine constraints.
- **Birds & bats** shows raw Victorian fauna records, without Brolga, limited to the Probable and Precautionary concern classes, with a searchable species legend.
- The remaining sections are reference sections, and their screening is off by default: Native vegetation, Planning, Telecom, Airports, Cultural heritage, Nearby energy projects, and the optional Mining, Military and Southern Bent-winged Bat sections. Planning and native vegetation share one category-legend control: show/hide, Only, Undo, and hover highlighting both ways.
- Showing a layer on the map and using it to screen land are always two separate switches.

## Common rules for every section in this area

- **Order of the section buttons:** Layout, Dwellings, Brolga & wetlands, Wind, Turbines, Grid, then the reference sections, with Next steps always last (REQ128).
- **Roads and Watercourses have no section buttons** (REQ029, REQ091). Mining is hidden until the owner adds it with "Edit sections" (REQ092, owner: "Hide Mining until I add it"). Custom sections are removed with a small bin icon (REQ054).
- **Clicking a section button:**
  - shows that section's layers and legend;
  - a second click hides them;
  - several sections can be on at once;
  - the map does not zoom to the AOI. Only Airports re-frames, out to the nearest airport.
- **Groups inside a section start collapsed** (REQ149).
- **Every layer has two independent controls:** a "Show on map" checkbox and, where relevant, a "Use in available land" (screening) switch. Ticking display never changes screening (REQ093, REQ114, REQ248).
- **Identify:**
  - works only on the highlighted layer, or asks whether to use all visible layers (REQ194, REQ200);
  - Next/Previous steps through overlapping results (REQ201);
  - Identify is on the AOI toolbar (REQ179).
- **Styling:**
  - polygons have a solid outline in the same hue as their fill, and transparency changes only the fill (REQ189, REQ207);
  - a full opacity bar means fully solid (REQ183);
  - inside AOI views, use the per-layer defaults below rather than a blanket 30% (REQ236).
- **Legend:**
  - lists only the categories present in view;
  - keeps the row you are looking at steady while panning (REQ176);
  - hovering a legend row highlights the matching features on the map, and hovering a map feature highlights its legend row (REQ233, REQ245, REQ251).
- **Point layers draw above polygons** (REQ035).

## Sections

### Turbines

- **What the owner wants:** a fast, believable first layout in the land that is actually free. The owner can then adjust it by hand and immediately see the count, MW, landowner spread and any rule breaches. Owner: "make this more functional. there isn't even a delete turbine button"; "we also in the turbine section need the number of MWs".

- **Layers shown and legend rules:**
  - **Turbines:** plain round dots, no numbers, with a circular legend symbol (chat 09, 4 Nov; REQ087, REQ106). Locked, invalid and selected states are shown by a ring or marker change.
  - **Spacing ellipses:** an amber outline with no fill, one per turbine, long axis along the dominant wind (Spacing_Ellipse_Style; REQ322).
  - **Available land:** on by default, with a checkbox to turn it off (REQ075).
  - **Constraint layers:** shown on demand from the Constraints panel.
  - **Dwelling points:** shown, but not dwelling buffers, unless their own toggle is on (REQ078, REQ096).
  - **Properties:** off by default. "Show properties" turns on varied translucent fills (REQ147).

- **Agreed behaviour:**
  - **Top of the section:**
    - the turbine count and "Capacity · MW" (the sum of each turbine's own rating, or the default rating where a turbine has none) sit above Generate/Regenerate (REQ150);
    - turbines without a rating are flagged;
    - capacity is nameplate, not yield.
  - **Generate:** fills the available land using the layout rules below. It needs up-to-date available land. If the constraints changed, the app recalculates the land first: one "Save and update land" action, not two buttons (audit EW5).
  - **Editing tools:** Select, Box select, Add turbine, Move, Delete selected, Lock, Unlock and Clear selection (REQ037).
    - Delete removes the selection straight away, with no extra confirmation, even for locked turbines. Undo restores them (REQ109).
    - A turbine that is added or moved by hand becomes "manual" and locked. Its turbine ID is kept.
  - **Regenerate:** keeps every locked or manual turbine exactly where it is. New turbines are placed around them. New IDs (T001, T002, …) skip IDs that are already used.
  - **Property counts:** "Show properties" is off on entry. When it is on, hovering a property shows how many current turbines are inside it, including locked and manual ones (REQ147; chat 12: "if I hover over a propreite can you show how many turbines are in there"). The count follows the property as shown in the layout, not each parcel (REQ315).
  - **Issues browser** (REQ325-A12):
    - each turbine's checks are listed with filters by severity and type, plus Next/Previous issue, and clicking an issue zooms to the turbine;
    - issue types: outside the AOI; inside an exclusion or outside available land; inside an enabled centre-pivot no-go area; closer than 300 m to another turbine; inside another turbine's spacing ellipse; inside the spacing ellipse of (or closer than the minimum to) an existing wind farm's turbine, while "Existing turbines' spacing" is on; duplicate or blank ID; bad geometry; terrain flag (when terrain screening is on); available land out of date;
    - invalid turbines stay on the map and are marked. They are never deleted automatically.
  - **Constraints panel:**
    - a full left-side panel listing every constraint that shapes available land;
    - each constraint has an enable switch, a setback in metres, its source layers and a separate show-on-map checkbox;
    - the owner can add, remove or restore constraints, using a searchable source picker (REQ038, REQ114, audit EW7).
  - **No-go areas:**
    - drawn no-go polygons and centre-pivot circles are included; a pivot is drawn by pressing at its centre and dragging to its edge;
    - each one can be enabled or disabled as a constraint.
  - **Wind direction and the spacing ellipse come from the Wind section** (see Wind). Changing the direction redraws the ellipses and rechecks spacing but never moves turbines (REQ322).
  - **Saved layouts to switch** (owner, 30 Nov 2026: "Can you make it so that I can create an alternate wind turbine layout if I want?", then chose "Saved layouts to switch"): a variation keeps several named turbine layouts on the same land ("Layout A", "Layout B", …; at most 12), one of them shown. Each layout has its own turbines (with their kept flags and ids) and its own turbine model and spacing; land rules, keep-out areas and the wind belong to the variation. At the top of Turbines a row of buttons shows each layout with its turbines and MW ("Layout A · 62 · 434 MW"), the shown one highlighted; clicking one switches the map, problems, legend, Topography, 3D and exports to it; "+ New layout" copies the shown one; double-click (or the pencil) renames; × deletes (not the last one). Every change saves itself as a version and Ctrl+Z takes it back. Exports carry the shown layout and name it. Data shape: docs/aoi-model.md "Turbine layouts (as built, 30 Nov 2026)".
  - **Import layout** (owner, 11 Dec 2026: "you can import a turbine layout ... in a bunch of different formats, as long as they're just like points ... just chuck it in"): a button beside "+ New layout", or a file dropped anywhere while Turbines is in front. KMZ / KML (by folder), GeoPackage, shapefile (zipped or its parts picked together), GeoJSON, GPX, Excel and CSV (longitude / latitude, or eastings / northings; without a zone, the MGA zone that puts them at the AOI). Read in the browser (`app/web/src/turbines/layoutPoints.ts`). The points become a layout of their own (or fill an empty one), marked kept, with the file's turbine names when every one differs, on the AOI's present machine. Several sets of points in one file: the person picks. Points over 50 km from the AOI, repeats, lines and areas are left out and counted. Its model carries `guideSpacing: true` (owner: "maybe don't emphasize as much about the ellipses, because the actual layouts will take into account more detailed wind data"): ellipses, its own and existing turbines', are not problems, only the minimum distance is, and the ellipse switch moves under More, where counting them can be switched back on for any layout.

- **Feeds turbine constraints?** This section is where constraints are applied. See "Turbine layout algorithm" for the default constraint list.

- **Do not carry over:**
  - numbered turbine labels (reversed in chat 09);
  - the extra "locked/manual" delete acknowledgement (REQ109);
  - separate "Save constraints" then "Update land" steps;
  - the "Map display / Show dwellings / Verify dwellings" block inside Layout and Turbines (REQ256);
  - the address/area hover banners (REQ137). The turbine-count hover is the only hover in Turbines.

- **Sources:** REQ036, REQ037, REQ075, REQ087, REQ106, REQ107, REQ109, REQ114, REQ147, REQ150, REQ322, REQ325-A12; chats 09 (4 Nov) and 12 (4 Nov); 00-main 4 Nov 02:58 and 04:44, 8 Nov 23:01 and 23:10; Turbine_Capacity_Summary, Turbine_Property_Count_Toggle, AOI18_Brolga_Constraint.

### Wind

- **What the owner wants:** to judge the wind resource across the site, and to have the real 150 m wind climate set the turbine row direction automatically. Owner:
  - "the nasa data is only at max 50m elevation. we need 150 m";
  - "you should show the actual complete wind rose and then whatever wind direction is dominant you should show that the turbine rows are in that direction";
  - "the long axis of the ellipse should be in the dominant direction".

- **Layers shown and legend rules:** these are wind maps from the 20 October data package, with their original pixel values and resolution kept.
  - **Mean wind speed, 150 m (source 459):** shown by default when Wind opens (REQ286).
  - **Optional maps:** Day (460) and Night (461) speed, Shear alpha (458) and Overall Value 3 PowerPrice WS150WP (457).
  - **Speed-map colours** (459, 460 and 461 share one fixed scale so they can be compared):
    - the scale runs from 3 to 10+, from dark purple/blue through green and yellow to orange and red;
    - only a small pale tail at the top end;
    - fine steps (quarter-unit colour stops, half-unit legend ticks) (REQ170, REQ219).
  - **Shear map:** its own −0.2 to 0.5 scale.
  - **Value map (457):** its own percentile scale, made more granular with about 41 colour stops and 21 legend values (REQ160, REQ204).
  - **Units:** the source files do not state units. The legend says so rather than claiming m/s.
  - **Wind rose panel:** sits in the section sidebar, not on the map.

- **Agreed behaviour:**
  - **Click to read:** clicking the map while a wind map is visible shows the original cell value, the measure's name and its units (or "units not stated") (REQ169). Identify on a highlighted wind map must also work (audit EW3).
  - **Wind rose:**
    - the full rose shows every direction sector, Atlas-style, like the owner's Site F "AOI atlas" ("see how the wind rose show wind from all sides", REQ217);
    - it is labelled with: source, height, period, sample location and whether it shows frequency or power;
    - a marked arrow shows the dominant FROM direction, and a second marker shows the turbine row/long-axis direction;
    - it never invents a distribution: if there are no frequencies, it shows a plain direction compass.
  - **Automatic Global Wind Atlas (GWA) fetch for new AOIs** (REQ224, REQ317):
    - when an AOI is created, the app requests the GWA 150 m frequency rose once, in the background;
    - the sample is one point inside the AOI (a saved sample point if one exists, otherwise a representative interior point), covering about a 3 km pin area;
    - the result is cached and saved with the AOI; it is not re-fetched on every open;
    - if the request fails, the AOI keeps whatever wind input it had and shows a visible Retry.
  - **Dominant direction sets the spacing** (REQ322):
    - when there is a single top sector, the dominant FROM direction becomes the ellipse long axis;
    - when two sectors tie, the current direction is kept;
    - if the along-wind spacing is shorter than the across-wind spacing, the app stops with a clear message;
    - existing turbines are never moved; conflicts are reported.
  - **Alternatives that remain available:** a manual direction (compass buttons N/NE/…/NW or a number), a local CSV of `direction_deg,frequency`, and the saved NASA history.
  - **Only one source is active at a time.** The chart and the spacing must always describe the same active source. Earlier sources are kept as history (audit EW1).
  - **Duplicate directions** in a CSV, and 0°/360°, are summed before the dominant direction is chosen, so the chart and the spacing agree (audit EW2).
  - **Sample location:** show the sample point and date on the map/panel. Warn when the AOI boundary has moved away from the sample, and offer an explicit refresh (audit EW4).

- **Feeds turbine constraints?** Not as land exclusion. It sets the spacing direction (the ellipse angle). The optional terrain screening can also use wind map 459 as a scoring input.

- **Do not carry over:**
  - NASA POWER as the main source. It is 50 m only and 2017 only, and it is superseded by GWA 150 m (REQ231, REQ240). Keep the saved NASA roses as read-only history.
  - Manual "Fetch / Use for spacing" steps for GWA.
  - A rose shown on its own without updating the spacing (the earlier "preview-only" policy was reversed by REQ322).
  - Too much white in the colour range (REQ219).
  - Mixing up the frequency rose and the power rose: the app saved a frequency rose, while the owner compared it with the GWA website's power rose at a point 6.7 km away (REQ336).

- **Sources:** REQ107, REQ160, REQ169, REQ170, REQ204, REQ217, REQ219, REQ223, REQ224, REQ231, REQ240, REQ286, REQ317, REQ322, REQ336; 00-main 9 Nov 02:31–23:49, 12 Nov 04:33, 13 Nov 06:11–06:19, 15 Nov 07:03; 01-master 29 Oct 05:29–05:30; GWA_Dominant_Spacing, Wind_Rose_Comparison, Wind_Map_Colour_Range, Broad_App_Research_Audit/editing-wind-usability.

### Grid

- **What the owner wants:** to see where the AOI could connect, and to sketch a proposed substation. Owner: "make sure that it shows the existing transmission lines and substations … actually make the being able to place your own substation in there"; "all the lines need to be different colors depending on their transmission voltage".

- **Layers shown and legend rules:** all three existing-network layers are shown by default when Grid is on.
  - **Existing transmission lines (448):** coloured by voltage (the `capacitykv` field), using the original 13 light-to-dark blues. The legend lists all 13 voltages:

    | Voltage | Colour | Voltage | Colour |
    |---|---|---|---|
    | 11 kV | #f7fbff | 220 kV | #4d99ca |
    | 22 kV | #e8f2fa | 275 kV | #3787c0 |
    | 33 kV | #dae8f6 | 330 kV | #2474b6 |
    | 44 kV | #cbdff1 | 400 kV | #135fa7 |
    | 66 kV | #b7d5ea | 500 kV | #084991 |
    | 88 kV | #a0cbe2 | Unknown voltage | grey #8b9298 |
    | 110 kV | #82bbdb | | |
    | 132 kV | #65aad4 | | |

  - **Existing terminal stations (447):** teal station symbol.
  - **Existing substation footprints (446):** yellow outline, no fill (named "Substation outlines", REQ214).
  - **Transmission projects under development (449):** optional extra layer.
  - **Proposed substations:** purple square symbol.

- **Agreed behaviour:**
  - "Place proposed substation" arms the next map click.
  - A proposed substation can be renamed, dragged to a new spot, hidden or removed, with Undo/Redo. It is saved with the AOI version and included in the "Layout + turbines + transmission" export (REQ103).
  - Existing stations are read-only.
  - Grid layers are not part of the frozen main-map background, but they must always load when the Grid section is on (REQ229, REQ244; owner on 12 Nov: "What the heck happened to the transmission lines").
  - About the 5 km buffer: the only 5 km ring is the airport buffer (see Airports). Grid lines are never labelled as buffers (REQ134).

- **Feeds turbine constraints?** Yes. "Transmission" is a default constraint: a 300 m setback from the lines in 448. Proposed substations do not feed constraints.

- **Future (backlog only):** automatic connection routing from the AOI to the nearest suitable substation (REQ127). Do not build it in phase 1, but store proposed substations as named points so a router can use them later.

- **Reference maps that belong on the main map (Local files), not in the AOI section:**
  - Victorian wind-farm connection research: 12 operating farms with evidence points and routes (sources 10002–10008, REQ211, REQ220);
  - Tarrone connection strategies: the Ryan Corner/Hawkesdale 2021 route raster, the Willatook 2026 proposed map and its linework (10012, 10014, 10016; REQ342; about 100 m screening accuracy).
  - Grid may offer a "show nearby connection references" checkbox that turns these on.

- **Do not carry over:**
  - the uniform-blue transmission lines (REQ133, reversed by REQ138);
  - a separate Transmission section (merged into Grid, REQ126);
  - the duplicate Tarrone raster copies 10013 and 10015.

- **Sources:** REQ125, REQ126, REQ127, REQ133, REQ134, REQ138, REQ211, REQ220, REQ229, REQ244, REQ296, REQ342; 00-main 5 Nov 22:58, 6 Nov 04:17, 12 Nov 00:13; chats 18 and 22 (17 Nov); Grid_Substations, Grid_Voltage_Colours, Tarrone_Connection_Maps.

### Brolga & wetlands

- **What the owner wants:** real Brolga evidence and the wetlands that matter, readable at a glance, with the published Brolga exclusion areas able to shape the layout. Owner:
  - "brolga and wetlands need the actual brolga data";
  - "the brolga breeding should sit above the sighting";
  - "Brolga sighting and breeding records should sit above the wetlands on both the map view and the legend";
  - "can you add those brolga buffers to the brolga and wetlands section and can you make it affect the turbine layout".

- **Layers shown and legend rules:** order on the map and in the legend, top to bottom:
  1. **Brolga breeding records:** sources 403/404 (Breeding 100 and 25, treated as one category), large hot-pink #ff1493 dots with a dark rim and white halo.
  2. **Brolga sightings:** 405/406 (Sighting 100 and 25, one category), yellow #ffdf00 dots, same style (REQ130, REQ131, REQ197, REQ243).
  3. **Modelled suitable Brolga breeding wetlands (408):** drawn above the other wetlands and the setbacks (REQ238).
  4. **Wetlands by significance:** 409–411, named "Wetlands — international / national / state significance" (REQ212). The legend has a matching swatch for each type actually drawn (REQ079, REQ177).
  5. **Working (reviewed) wetlands and wetland setbacks.** The setbacks are a dashed orange line with a light fill (REQ113, REQ237).
  6. **AOI-specific published Brolga areas.** Each is its own group with Show and Table controls:
     - Golden Plains Brolga buffers 2023 (10001);
     - Willatook breeding-wetland buffers (10009, 5 polygons), foraging/movement corridors (10010, 5) and potential-breeding 300 m buffers (10011, 40). Fill is light, about 14% (REQ341).
  - Default: records and wetlands are on when the section opens. Flocking areas use magenta when present.

- **Agreed behaviour:**
  - **Wetland screening rule** (used when a wetland is reviewed in the app; the owner's agreed preliminary method):

    | Wetland review result | Setback |
    |---|---|
    | Not a wetland | 0 m |
    | Unchecked or unresolved | 50 m |
    | Potential breeding habitat | 300 m |
    | Breeding wetland, or potential habitat within 2 km of a breeding wetland | 900 m |

    A plain "wetland only" mode uses a single setback instead (default 50 m).
  - **Published areas** are used exactly as drawn, with 0 m extra setback (they are already buffers). They carry their source, date and uncertainty: Golden Plains about 150 m, Willatook about 100 m.
  - **Export:** "Layout + wetlands + brolga" exports the Brolga observations within 5 km of the AOI, with 25/100 duplicates merged only where they are identical (REQ103, REQ332).

- **Feeds turbine constraints?**
  - **Yes for reviewed wetland setbacks:** they are on by default, as the "Wetlands" constraint (sources 409–411 plus the review rule).
  - **Published Brolga areas, switchable per AOI:** Golden Plains is **on by default** (owner, 30 Nov 2026: a turbine constraint, like the flocking areas; was optional) and enabled for the AOI it was made for (REQ148); AOIs saved with it switched off keep it off. Willatook is off by default; it is linked for Site H (REQ255) but currently switched off in the saved Site H (see open questions).
  - **No for the observation dots:** records are evidence, not exclusions.

- **Do not carry over:**
  - Brolga WP (407) (REQ182);
  - historic wetland_1788 and wetland_1994 (412/413) (REQ184);
  - the separate 25 vs 100 legend entries;
  - the old bug that rejected the Willatook polygons (numeric geometry type).

- **Sources:** REQ079, REQ103, REQ113, REQ124, REQ130, REQ131, REQ148, REQ177, REQ182, REQ184, REQ197, REQ212, REQ237, REQ238, REQ243, REQ252, REQ255, REQ332, REQ341; 00-main 4 Nov 04:49, 5 Nov 22:53, 8 Nov 23:05, 9 Nov 02:54 and 04:14, 10 Nov 00:59, 17 Nov 03:36; chat 22 (10 Nov); AOI18_Brolga_Constraint, Willatook_Brolga_Published_Setbacks, Willatook_Wetland_References; `wetland_rules.py`.

### Birds & bats

- **What the owner wants:** to see the other bird and bat records that could be a concern for turbines, in the same legend style as Native vegetation and Planning. Owner:
  - "take the raw data and just exclude the brolga out of it … this data is the fauna 25 and 100 from the vic data server";
  - "maybe … just leave out the birds and bats that are unrated or have no match".

- **Layers shown and legend rules:**
  - **Data:** Fauna25 and Fauna100 (Victorian Biodiversity Atlas, from the Victorian open-data WFS), combined into one species legend, with Brolga (taxon 10177) removed.
  - **What is kept:** only taxa that exactly match the Gipps 2024 concern lists by scientific name: 46 Probable and 12 Precautionary. The legend is grouped "Probable concern" first, then "Precautionary concern".
  - **Legend controls:** search, Show/Hide per species, Only, Show all, Undo.
  - **Hover:** hovering a species highlights its points, and the reverse (REQ233).
  - **Display:** points draw above the imagery. The section is on by default for every AOI.

- **Agreed behaviour:**
  - Records are loaded for the visible map extent around the AOI, not all of Victoria, and cached per AOI. Cached or partial loads are labelled.
  - Original dates and attributes are kept; there is no date cut-off.
  - The concern groups are a screening order, not a risk score.

- **Feeds turbine constraints?** No. Reference only.

- **Do not carry over:**
  - the rejected five-species curated prototype (REQ339);
  - showing Unrated or no-match taxa (REQ343 reverses REQ340).
  - The separate Southern Bent-winged Bat section (393/394/418) stays optional and is not merged.

- **Sources:** REQ339, REQ340, REQ343; 00-main 17 Nov 02:41–05:56; Birds_Bats_Raw_Data, Birds_Bats_Concern_Only v2; `raw_fauna.py`.

### Native vegetation

- **What the owner wants:** to spot threatened vegetation communities quickly. Owner: "make the legend structure for the native veg the same as the planning one … when you hover over the element on the map it will highlight it and it will highlight where it is in the legend".

- **Layers shown and legend rules:**
  - **Layer:** Native Veg 2005_evcbcs (415).
  - **Legend rows:** each row shows the community name, EVC code and bioregion, plus conservation status (REQ180).
  - **Legend order:** most threatened status first, unknown last. Within a status, the community nearest the screen centre comes first (REQ239).
  - **Colours:** each Endangered community gets its own red shade. Other status groups use separate families (orange, gold, green). Border and fill use the same bright colour (REQ195, REQ196).
  - **Category controls:** the same as Planning (REQ250).
  - **Hover:** highlighting stays steady while the pointer is on the legend row (REQ245).

- **Agreed behaviour:**
  - The section is on by default.
  - Loading progress and Retry are shown, so "still loading" is never confused with "no data" (REQ178).
  - The data is vegetation communities, not species records.

- **Feeds turbine constraints?** Optional. Off by default.

- **Do not carry over:** the slow first load. Pre-build the tiles.

- **Sources:** REQ156, REQ157, REQ178, REQ180, REQ195, REQ196, REQ239, REQ245, REQ250, REQ251.

### Planning

- **What the owner wants:** to read planning controls at a glance, with land that suits a wind farm looking "greenish" and unsuitable land looking clearly different. Owner: "national parks should be a very clearly different color to livestock".

- **Layers shown and legend rules:**
  - **Planning overlays (464):** the only layer on by default (REQ235).
  - **All Zones (462) and Land Use (463):** optional checkboxes.
  - **Planning scheme boundaries (466):** each scheme has its own colour with a light interior tint (REQ159).
  - **Colour families:**
    - Flooding overlays and zones: blues (FO, LSIO, SBO, UFZ);
    - Environmental Significance, Vegetation Protection and Significant Landscape overlays: shades of green (REQ191);
    - Heritage: a rose/red family, kept distinct from Environment and from DDO2 (REQ193);
    - Bushfire (BMO) and Quarry/extractive: clearly different colours (REQ192);
    - schedules within one family share near-identical shades;
    - Agricultural and lower-conflict land uses (farming, cropping, grazing): green;
    - parks and conservation: a clearly different rose-magenta (REQ171);
    - green zone interiors are fully transparent (REQ221).
  - The bright high-contrast palette applies only to the fast Victoria overlay. Ordinary AOI views use the original palette (REQ230, REQ247).
  - All planning polygons have clear solid borders (REQ190).

- **Agreed behaviour:**
  - Each planning layer has a "Categories" drop-down with: a checkbox per class, Only, Only shown, Hide all, Show all and Undo (REQ172).
  - The list follows the categories in the current view. Categories you changed by hand stay listed when you pan away. Undo works per layer (REQ173).
  - Hovering a feature highlights its legend row, and the reverse.
  - Filters change the display only, never the source data or the screening.

- **Feeds turbine constraints?** Optional. Off by default.

- **Do not carry over:** All Zones and Land Use being on by default.

- **Sources:** REQ158, REQ159, REQ171, REQ172, REQ173, REQ174, REQ176, REQ190–REQ193, REQ221, REQ230, REQ235, REQ247, REQ251; 00-main 9 Nov 01:28–03:51 and 23:26.

### Telecom

- **What the owner wants:** to avoid microwave links and telecommunication corridors.

- **Layers shown and legend rules:**
  - **Layer:** the telecommunications corridor (389, a raster), named "Telecommunications buffer" (REQ213).
  - **Style:** a clear, solid 2 px edge in the same colour as the fill (REQ198).
  - **Visibility:** shown when the section is on. It is not part of the frozen main background, but it must always load in the section (REQ246).

- **Agreed behaviour:** the section button is labelled "Telecom" (REQ218).

- **Feeds turbine constraints?** Optional. Off by default.

- **Do not carry over:** the corridor loading without a border.

- **Sources:** REQ157, REQ198, REQ213, REQ218, REQ229, REQ246; 00-main 9 Nov 04:17 and 11:30, 10 Nov 01:02.

### Airports

- **What the owner wants:** to see how close the nearest airport is, and its 5 km clearance ring.

- **Layers shown and legend rules:**
  - **Airport layers:** one airport point layer (bright green) and one runway line layer (red). The combined "airports + helipads" layer is removed.
  - **Clearance ring:** a cyan 5 km circle with a defined edge, labelled "5 km airport buffer" in the legend (REQ134).
  - **How the ring is drawn:** the circle is centred on the airport or runway centre, not buffered around the runway outline (owner, 21 Oct: "make an invisible circle in the center … and then make a 5K buffer around that").
  - **Duplicates are merged:** circles that overlap by 80% or more, and points within 1 km of each other.

- **Agreed behaviour:**
  - Opening Airports zooms out just far enough to include the AOI and the nearest airport (REQ090).
  - This is the only section that moves the map (REQ268).

- **Feeds turbine constraints?** Yes. "Airports" is a default constraint with a 5,600 m (5.6 km) setback since 30 Nov 2026 (was 5,000 m). In the new app, the constraint must use the same centred circles that are displayed. The old engine buffered the raw geometry instead.

- **Sources:** REQ090, REQ134, REQ268; 01-master 21 Oct 06:18–23:10.

### Cultural heritage

- **What the owner wants:** to see heritage sites inside and near the AOI.

- **Layers shown and legend rules:**
  - **Layers:** Heritage register (390), Heritage inventory (391) and Cultural Heritage sensitivity (392).
  - **Style:** 30% transparency (70% fill opacity) with an opaque border (REQ232). Colours must not be brown.

- **Agreed behaviour:** the section is on by default as a reference section.

- **Feeds turbine constraints?** Optional. Off by default.

- **Sources:** REQ161, REQ230, REQ232.

### Nearby energy projects

- **What the owner wants:** to see neighbouring wind, solar and battery projects.

- **Layers shown and legend rules:** source 453, with separate Wind, Solar and Battery switches. All three are on when the section is added.

- **Agreed behaviour:** an optional section, added with "Edit sections". Display only (REQ249).

- **Feeds turbine constraints?** No.

- **Sources:** REQ249.

### Mining (optional), Military (optional), Southern Bent-winged Bat (optional)

- **Mining:**
  - hidden until it is added with "Edit sections" (REQ092);
  - layers: current mining, retention, prospecting and exploration licences and quarry work authorities (421–425), with mineral-sands mapping and the mining layout (426, 429) as references;
  - the source panel must state which layers are shown and which are hidden (REQ093).
- **Military:** Military WP (432), reference only (REQ056).
- **Southern Bent-winged Bat:** the 25 and 100 records (393/394) and the habitat layer (418) (REQ057).
- **Feeds turbine constraints?** Optional for all three. Off by default.

### Removed sections

- **Roads:** the section button is removed (REQ091). Owner: "if I click roads then the roads should come off if I click away", which was solved by sections that toggle on and off (REQ151). See the open question about the default roads setback.
- **Watercourses, Evidence:** the section tiles are removed (REQ029, REQ030). The watercourse setback remains a default constraint.

## Turbine layout algorithm

These are the plain-words rules found in `runtime/placement/` (`layout_generator.py`, `models.py`, `terrain.py`), `layout_engine.py` and `model.py`. The defaults are a sensible starting point for each new AOI and every value can be edited per AOI version.

**Turbine model (default)**

| Setting | Default |
|---|---|
| Model name | "Generic 6.8 MW" |
| Rating | 6.8 MW (allowed range 0.01–100) |
| Rotor diameter | 175 m |
| Hub height | 150 m |

Each turbine stores its own model, rating, rotor and hub height. Capacity uses each turbine's own rating.

**Spacing**

- Each turbine has an exclusion ellipse centred on it. No other turbine centre may fall inside it, though the ellipses themselves may overlap.
- The along-wind half-length is 1,400 m (8 × rotor diameter). The across-wind half-width is 525 m (3 × rotor diameter).
- "8D / 3D" stays linked to the rotor diameter until the owner types their own distances.
- The ellipse long axis points along the dominant wind. The default direction before any wind data is FROM 225° (south-west), so the axis lies at 45°.
- Converting a wind direction to the drawing angle: the angle measured counter-clockwise from east is (90 − FROM) mod 180. For example, FROM 300° gives an angle of 150°, an axis running 300°/120°.
- Absolute minimum distance between any two turbines: 300 m (minimum allowed setting 300 m). Both ellipse axes must be at least this.
- The along-wind spacing must be at least the across-wind spacing.

**Default constraints that build available land**

Available land = the AOI minus everything in this table.

| Constraint | Default | Source (old app number) |
|---|---|---|
| Dwellings | on: 1,000 m around dwellings inside the AOI, 1,500 m outside, 0 m sheds, a custom distance per "Other/Custom" dwelling (search radius 2,000 m) | verified dwellings (spec section on Dwellings) |
| Wetlands | on: the review rule (50 / 300 / 900 m; see Brolga & wetlands) | 409–411, searched within 7,000 m |
| Watercourses | on: 100 m | 431 |
| Transmission | on: 300 m | 448 |
| Roads | on: 200 m (see open question) | 430 |
| Airports | on: 5,600 m (5.6 km; was 5,000 m) | 384, 385, 387, 388 |
| No-go areas and centre pivots | on, per drawn shape | drawn in the AOI |
| AOI-specific published Brolga areas | 0 m extra | 10001; 10009–10011 |
| Optional reference sections (Planning, Native vegetation, Telecom, Heritage, Mining, …) | off; owner may enable with a setback | as listed above |

Points and lines must have a setback above 0 m. Polygons may use 0 m.

**Optional terrain screening (off by default)**

- Inputs: a DEM (elevation) and wind map 459.
- Each candidate site is compared with 8 neighbours 250 m away.
- A site is rejected if it is a valley (10 m or more below the neighbour average) or steep (more than 20% slope).
- Sites are scored 65% on wind and 35% on terrain position.

**How generation works** (rewritten 30 Nov 2026; `app/geometry/src/turbinePacking.ts`, decisions.md "Turbine packing rewritten")

The aim is the **most turbines** the free land takes with no turbine's centre inside another's spacing ellipse. Free land on a real AOI is in many pieces and a turbine needs only its centre on free land, so the edges of the pieces matter more than their area; one regular grid across the AOI leaves a lot unused.

1. Recalculate available land if anything it depends on has changed (AOI shape, dwellings, wetland reviews, no-go areas, constraint settings or source files).
2. Rescale the land so that every spacing ellipse becomes a circle.
3. Gather candidate sites: the points of the best regular (triangular) grids out of 6 rotations × 9 shifts; an even fine grid in rows across the wind (84 m along the wind and 32 m across for a 1,400 × 525 m ellipse, coarser by itself on very large land so memory stays within about 32 MB); points every grid step along the free land's own edge, 30 cm inside it, and at its corners; and points touching each kept turbine's ellipse. A site inside a kept turbine's ellipse, or inside an existing wind farm turbine's spacing, is left out.
4. First layout: the best regular grid, then every other site that still fits, row by row.
5. Search for more: 20,000 small moves (fewer on very small land). Each move puts one site into the layout, takes out what it blocks, refills the land around, and swaps one turbine for two wherever the sites only that turbine blocks are a full spacing apart. A move that leaves fewer turbines is undone. The moves are counted, not timed, and drawn from a fixed seed, so **the same input always gives the same layout**. Only a 20-second limit on the search can cut it short (a very slow computer); the best layout so far is then used and the panel says so.
6. When terrain screening is on, 5,000 further moves are kept only if the number of turbines holds and the new turbines' total terrain/wind score does not fall. The score never costs a turbine. Nothing else is optimised: not the wind value map, not wakes, not rows or access.
7. Name new turbines T001, T002, … skipping IDs already used, in rows across the wind. Redraw the ellipses and run validation.

Turbines may stand right on the edge of free land (the rules' own distances are the margin), and every piece of free land counts, however small. Typical run time is 1 to 3 seconds; about 5 seconds on the largest AOI (Site D, 525 pieces). Progress and Cancel work throughout. The layouts are irregular, not rows, and are not wake-optimised: preliminary prospecting information only.

**What must be preserved on regenerate**

- Every locked or manually moved/added turbine keeps its position, ID, rating, notes and lock state. Locked turbines count as placed when new ones are added.
- Hand-placed turbines that are no longer valid stay in the layout and are flagged.
- Changing the wind direction, the spacing or the constraints never moves turbines. It only redraws the ellipses and rechecks.
- Each regeneration is a new revision with Undo.

## Outside data sources

| Source | What it supplies | When it is called | What is cached | Approval rule the owner set |
|---|---|---|---|---|
| Global Wind Atlas, `globalwindatlas.info/api/gwa/custom/windFrequencyRose` | 150 m directional frequency rose: 12 sectors, period 2008–2017, for about a 3 km pin area | Once, automatically, when a new AOI is created; otherwise only on an explicit Retry or Refresh | The raw response and its checksum, the request point and area, and the capture time, stored with the AOI and in a local cache keyed by point | The owner approved Site H explicitly (10 Nov), then asked for automatic fetching for new AOIs (REQ317). Send only one coordinate pair. **Tests use dummy data; no live call without approval** (decisions.md). |
| NASA POWER (hourly) | 50 m wind, 16-sector rose, 2017 | **Not called in the new app** (superseded) | Existing saved roses kept as history | Approved once for Site H (9 Nov). Do not call again without a new approval. |
| Victorian open-data WFS, `opendata.maps.vic.gov.au/geoserver/wfs` (`vba_fauna25`, `vba_fauna100`) | Raw fauna records for Birds & bats | When Birds & bats shows an extent that is not already cached (bounded: 0.5° span, at most 10,000 records) | Raw pages per AOI extent, unmodified | Public government data, used in normal operation. Tests use fixtures. Recommendation: pre-build a Victoria-wide snapshot during data prep so no live call is needed (open question 4). |
| Vicmap/DELWP/VBA layers (Brolga records 403–406, wetlands, planning, native vegetation, grid 446–449, telecom 389, heritage, mining, airports, energy projects 453) | Reference and constraint layers | Never at runtime: converted to tiles by the offline Python step | Tiles on each computer | Refresh only as a deliberate data-prep run. |
| Published Brolga areas (Golden Plains 2023 plan, Willatook 2026 assessment) and Tarrone/connection maps | Digitised local files | Never: local files only | n/a | Already approved and digitised. Keep the source, date and accuracy notes. |

## Known old-app problems to design out

- **Two clicks to update land:** Save constraints followed by a separate Update land. The new app uses one action, and stale land is shown clearly.
- **Chart and spacing disagreeing:** after a CSV import the chart still showed GWA while the spacing used the CSV. Duplicate CSV rows gave a different dominant direction in the chart and in the spacing (audit EW1, EW2).
- **The wind sample was invisible:** the location and age were not shown, and no warning appeared when the AOI moved (EW4).
- **Identify could not read a highlighted wind raster** (EW3).
- **Airport constraint shape:** the screening buffered the raw runway geometry, while the display used centred circles, so the two shapes did not match.
- **Grid and Telecom layers disappeared** when the frozen background excluded them (REQ229 → REQ244, REQ246, REQ296). Section layers must not depend on the main background.
- **Native vegetation never finished loading in Site J** (REQ178), and some sections were slow on first open. Pre-build the tiles.
- **Willatook polygons were rejected** because of a geometry-type check (REQ341). Validate geometry with a proper library.
- **Screening and display mixed up in one control.** Always keep the two switches separate.
- **The "Add constraint" picker was an unsearchable list of every source**, including duplicates (EW7).
- **A defaults list still screens Roads (200 m) and Watercourses (100 m)** even though both sections were removed. The rules are therefore hidden from the owner's view (see open question 1).
- **The rose comparison confusion:** a frequency rose was compared against the website's power rose, at a different point (REQ336). Always label which one is shown.

## Open questions for the owner

1. **Roads and watercourse setbacks.** The Roads and Watercourses sections are gone, but the old default screening still removes 200 m around roads and 100 m around watercourses. *Recommendation:* keep both as default constraints, listed and editable in the Constraints panel, with no section button.
2. **Willatook areas.** You asked for them to affect the layout of the AOI near them (10 Nov), but that saved AOI now has their screening off (17 Nov). *Recommendation:* on for that AOI by default, with 0 m extra setback and the "about 100 m accuracy" note; you can switch it off.
3. **Which rose drives the spacing: frequency or power?** GWA's website power rose can point elsewhere (on one AOI: frequency dominant WNW, power share mostly north). *Recommendation:* keep frequency as the default driver. Also fetch and show the power rose beside it if GWA supplies it, with a one-click "use power rose" choice.
4. **Birds & bats data.** Fetch live per AOI (needs internet; it is an outside call) or use a Victoria-wide snapshot built offline? *Recommendation:* an offline snapshot refreshed on demand. It is faster and makes no live calls.
5. **When the AOI boundary changes a lot, should the GWA rose re-fetch automatically?** *Recommendation:* no. Show a "sample is outside or far from the current AOI" warning and a Refresh button.
6. **Default turbine.** Are 6.8 MW, 175 m rotor, 150 m hub and 8D × 3D spacing still the company default? *Recommendation:* keep them, as editable presets per AOI.
7. **Proposed substations and constraints.** Should a proposed substation reserve land (for example a 200 × 200 m pad excluded from turbines)? *Recommendation:* not in phase 1; points only.
