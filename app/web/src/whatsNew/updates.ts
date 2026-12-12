// What's new in Web GIS: the list behind the "What's new" button at the bottom of the map (WhatsNew.tsx).
//
// HOW TO ADD AN UPDATE (part of every publish to coworkers; docs/dev/coworker-setup.md):
//   1. Add one line at the TOP of the list: { date: 'YYYY-MM-DD', states: 'all' or ['vic'] / ['qld', 'nsw'], title:'…' }, optionally section and details.
//   2. Write for a business-development user: what they can now do or what changed, in plain words.
//      No file names, code words, commit hashes, personal details or landowner names.
//   3. Several small changes on one day: merge them into one line. Keep the list newest first.
//   4. Build the web app (npm run build), then publish. The dot on the button tells everyone there is something new.
// The tests (app/web/src/test/whatsNew.test.ts) check the dates and the order.

import type { Update } from './entries';

export const UPDATES: readonly Update[] = [
  // ---- 13 December 2026 ----
  { date: '2026-12-13', states: 'all', title: 'Every update now says which state it is in', details: 'A small label on each line here: "All states", or the state such as VIC, QLD or NSW.' },
  { date: '2026-12-13', states: 'all', title: 'Undersea telecommunication cables', details: 'Under Constraints, Telecommunications in the layers: the 16 international cables that land at Sydney and Perth, as published by ACMA in 2021. Click a cable for its name. Newer cables and Bass Strait cables are not in it.' },
  // ---- 11 December 2026 ----
  { date: '2026-12-11', states: 'all', section: 'Turbines', title: 'Import a turbine layout from a file', details: 'Press "Import layout" in Turbines, or drop the file on the map while Turbines is open. Any file of points works: KMZ or KML, GeoPackage, shapefile, GeoJSON, GPX, Excel or CSV. It becomes its own layout beside the ones you have, so you can move the turbines and see every problem. Spacing ellipses are not counted as problems on an imported layout; switch that under More.' },
  { date: '2026-12-11', states: 'all', title: 'Wind, solar and battery layouts in every state, with owners', details: 'Turn them on under Energy in the layers. Click a site or turbine for a short summary; "More details" holds the rest, with links to the source.' },
  { date: '2026-12-11', states: 'all', section: 'Wind', title: 'The app asks before it changes the wind direction', details: 'Opening Wind or Turbines no longer adds a wind rose by itself. If an AOI has none, a message offers the Bureau of Meteorology rose: press "Use the Bureau rose" or "Not now". New AOIs still get their rose when they are first saved.' },
  // ---- 10 December 2026 ----
  { date: '2026-12-10', states: 'all', title: 'Open GeoPackages from your computer', details: 'Use "Files from this computer" under the layers, on the home map or in an open AOI. If the GeoPackage holds several layers, tick the ones you want; each becomes its own row. Australian map grids are converted for you. As with the other files, it is read in your browser only and is not uploaded or saved.' },
  { date: '2026-12-10', states: 'all', title: 'Change the type and owner of an AOI at the top, by clicking them', details: 'Click the type beside the name (Wind, Solar or Battery) to change it or make it a hybrid. The owner is under the name. Linking an AOI to a real ACCIONA project is in the type box too.' },
  { date: '2026-12-10', states: 'all', title: 'The AOIs list is in groups you open: one per state, then existing projects', details: 'Every group starts closed and shows how many AOIs it holds. AOIs that are real ACCIONA projects are in their own group after the states, with their state beside them. Rows show the full name and the hectares. Choosing an owner or a type opens the groups with matches. When you come back from an AOI, its group is open.' },
  { date: '2026-12-10', states: 'all', title: 'Adding a file while an AOI is open no longer leaves the screen half white', details: 'This happened with "Files from this computer" under Map layers in an open AOI. A KMZ, KML or other file that cannot be read now says why in plain words.' },
  { date: '2026-12-10', states: 'all', title: 'Web GIS no longer opens as a white window after an update', details: 'The browser could keep the start of the old version. It now always fetches the new one. If the app cannot open, or one part of it stops working, a message says so with a "Try again" button.' },
  { date: '2026-12-10', states: 'all', section: 'Access tracks', title: 'Plan access tracks for a turbine layout', details: 'Press "Plan access tracks" in the new Access tracks section. It joins the turbines to public roads and shows the length, entrances, steep spots and tight bends. A control favours fewer entrances or less track, and you can place an entrance or a point the track must pass through. The tracks are saved with the AOI and can be exported. Gradients are checked where the app has ground heights (Victoria and southern New South Wales). Preliminary.' },
  { date: '2026-12-10', states: 'all', title: 'AOIs that are real ACCIONA projects say so, and show their real turbines', details: 'Open the AOI, click its type beside the name, then press link beside "ACCIONA project". The AOI, the AOIs list, the map, presentations and exports then say whether it is operating, being commissioned or built, or not built yet. Turbines opens on the ACCIONA layout from RenewMap, which cannot be edited; your own layouts stay and you can still make new ones.' },
  { date: '2026-12-10', states: 'all', title: 'Right-click a name and choose Rename', details: 'Works on the AOI name, its variations, the AOIs list and turbine layouts. While you create an AOI, its name is a box at the top of the panel that you can change at any time. Enter saves, Escape cancels. Undo takes back a rename in the open AOI.' },
  { date: '2026-12-10', states: 'all', section: 'Turbines', title: '"Unlock all turbines" lets every turbine be placed again', details: 'Shows when some turbines are locked in place (dark ring). Nothing moves until you press "Fill the free land again". Undo takes it back.' },
  { date: '2026-12-10', states: 'all', section: 'Layout', title: 'Change the gap joining distance', details: 'In the Layout section press More, then Change beside "Gap joining", or type it in Create AOI or Edit layout to see the outline follow. Gaps up to that width between properties are joined.' },
  { date: '2026-12-10', states: ['qld', 'nsw'], title: 'Queensland AOIs: wind speed colours, Airports and Grid', details: 'Wind shows the 150 m wind speed map and the average for the AOI (New South Wales too). Airports shows every airport and airstrip as a point with the buffer round it; runway sizes are Victoria only for now. Grid shows the nearest power line and substation, and you can add substations and connection routes.' },
  { date: '2026-12-10', states: 'all', section: 'Wind', title: 'The wind rose is taken at the centre of the whole layout, not one property', details: 'An AOI with turbines keeps its rose until you press "Use the layout’s centre", because the direction sets the turbine spacing.' },

  // ---- 7 December 2026 ----
  { date: '2026-12-07', states: ['qld'], section: 'Dwellings', title: 'Queensland AOIs: reserves cannot be chosen, and houses use the national address file too', details: 'Queensland reserves (state land set aside for a community purpose, such as recreation, stock routes, water or cemeteries) show grey with a dashed edge in Edit layout and cannot be added to an AOI. Freehold, lease, state land and protected land can. Address points now add houses the building map missed, and buildings with no address near them or on their lot show grey as possible sheds (click one and say House if it is a home).' },
  { date: '2026-12-07', states: 'all', title: 'Web GIS now notes when it is used and how many things are saved', details: 'Counts only (time the app was open, and how many AOIs, changes, exports and requests were saved), never what is in them, so the owner of the app can help people who are stuck. Only the owner can read it.' },
  { date: '2026-12-07', states: 'all', title: 'AOIs have a type: Wind, Solar or Battery, or a hybrid', details: 'Choose the type when you create an AOI, or change it later next to Owner (Undo takes it back). Existing AOIs are Wind. A small icon shows the type in the AOIs list, where you can also show one type only. Solar and Battery AOIs hide the turbine and wind-only sections and get an "Available land" section, which uses the wind land rules until solar rules are added. The name question now has a "Not now" button.' },
  { date: '2026-12-07', states: 'all', title: 'Every AOI has an owner, and the AOIs list is sorted by state', details: 'Web GIS asks your name once, so your saves and your AOIs show it. The "AOIs" tab (was "All AOIs") lists AOIs under each state with the owner on the right; choose Owner: Me to see just yours. Open an AOI and use Owner to hand it to someone else (Undo takes it back). Change your name under AOIs > More.' },
  { date: '2026-12-07', states: ['qld'], title: 'Queensland: state aerial and topographic backgrounds, click a property for its live lot details, and a search box', details: 'Choose "Aerial (Qld)" or "Topo (Qld)" at the bottom left. Click the map (zoomed in) to see the lot on plan, tenure, area, locality and council from the state parcel service, with links to SmartMap and the State planning map. Search for a place, an address or a lot on plan at the top right. These need an internet connection; the rest of the map does not.' },

  // ---- 3 December 2026 ----
  { date: '2026-12-03', states: 'all', title: '"Request a change" (bottom right of the map) sends your request straight to the owner', details: "Say what you would like changed and, if you like, where. Tick \"Attach what I'm looking at\" to include the map position, the layers shown and the open AOI. The owner reviews every request before anything changes." },
  { date: '2026-12-03', states: 'all', title: "Setting up Web GIS is simpler: one setup window, no black windows, a new icon, and it's in the Start menu — type 'webgis'" },
  { date: '2026-12-03', states: ['vic'], section: 'Dwellings', title: 'Dwelling checks from everyone now merge instead of overwriting each other', details: "Other people's checks on the AOI you have open appear within about 20 seconds." },
  { date: '2026-12-03', states: ['qld'], title: 'Queensland: choose a state when the app opens', details: 'The first page asks which state to look at. Queensland starts with a home map of transmission lines and data centres; AOIs for Queensland are coming. Switch at any time with "State" at the top of the map; Victoria works as before.' },
  { date: '2026-12-03', states: ['vic'], section: 'Cultural heritage', title: 'See which Registered Aboriginal Party (Traditional Owner group) covers an AOI', details: 'Cultural heritage names the Registered Aboriginal Party for the AOI, or says none is appointed, and the nearest other one within 50 km. The areas are also a map layer under Constraints > Cultural heritage.' },
  { date: '2026-12-03', states: 'all', title: 'A "What\'s new" button at the bottom of the map lists every update', details: 'A dot on the button means there are updates you have not seen yet.' },

  // ---- 30 November 2026 ----
  { date: '2026-11-30', states: ['vic'], section: 'Turbines', title: 'Keep several turbine layouts in one AOI and switch between them', details: '"+ New layout" copies the one shown. Each layout has its own turbines, model and spacing, and shows its turbine count and MW on its button. Exports name the layout.' },
  { date: '2026-11-30', states: ['vic'], section: 'Turbines', title: '"Fill the free land again" fits more turbines', details: 'A new way of placing turbines also uses the edges of the free land: on real AOIs it fitted about 14-58 % more. Saved layouts only change when you fill again. Still a preliminary layout, not wake-optimised.' },
  { date: '2026-11-30', states: ['vic'], section: 'Turbines', title: "Turbines of existing wind farms get spacing ellipses that can limit the free land", details: 'Operating and under-construction turbines within 10 km are included. Switch the rule on and change the ellipse size in Turbines > More > What limits the land; new turbines too close to them are flagged.' },
  { date: '2026-11-30', states: ['vic'], section: 'Grid', title: 'Proposed collector substations get a layout, and there is an "Add a substation" button', details: 'Choose a size option on the substation card; its footprint is drawn on the map.' },
  { date: '2026-11-30', states: ['vic'], section: 'Topography', title: '3D view: spacing ellipses, a Street View-style lens and sharper detail where you look', details: '"Down to eye level" now stands exactly at the spot you clicked. "Edit turbines" in Topography takes you to the Turbines section.' },
  { date: '2026-11-30', states: ['vic'], section: 'Birds & bats', title: 'Bird and bat records show species drawings on the map', details: 'From zoom 11 each spot shows its most concerning species with a count; click it to spread the birds out. The drawings are also beside each species in the section.' },
  { date: '2026-11-30', states: ['vic'], section: 'Regional context', title: 'Renewable Energy Zones shown with their names, and the AOI\'s zone named' },
  { date: '2026-11-30', states: ['vic'], section: 'Planning', title: 'Crown land and road reserves added as map layers (off to start with)' },
  { date: '2026-11-30', states: ['vic'], section: 'Airports', title: 'The default airport buffer is now 5.6 km, and airport buffers show only while Airports is the section in front' },
  { date: '2026-11-30', states: ['vic'], section: 'Native vegetation', title: 'Native vegetation looks 5 km around the AOI and shows every patch from zoom 10', details: 'The Communities list starts open, and every colour on the map has its row in the legend.' },
  { date: '2026-11-30', states: ['vic'], section: 'Brolga & wetlands', title: 'Brolga & wetlands looks 10 km around the AOI; the Golden Plains 2023 Brolga areas are on by default', details: 'Saved AOIs keep their own choice for the Golden Plains areas.' },
  { date: '2026-11-30', states: ['vic'], section: 'Layout', title: 'Neighbouring properties in a layout never get similar colours' },
  { date: '2026-11-30', states: ['vic'], section: 'Landowners', title: 'Properties used only in part now show in Landowners' },
  { date: '2026-11-30', states: ['vic'], title: 'Point at an available-land constraint in the legend to light up its land on the map' },
  { date: '2026-11-30', states: ['vic'], title: 'New section order, with Next steps last', details: 'Layout, Dwellings, Wind, Brolga & wetlands, Native vegetation, Birds & bats, Airports, Telecom, Cultural heritage, Turbines, Grid, Topography, then Regional context, Planning, Landowners and Next steps.' },
  { date: '2026-11-30', states: ['vic'], section: 'Wind', title: "Every AOI's wind direction now comes from the Bureau of Meteorology wind rose" },
  { date: '2026-11-30', states: ['vic'], title: 'Web GIS starts by itself when you sign in and comes back if it stops', details: 'An update no longer closes the app until the new version has fully arrived, and a broken update is rolled back.' },

  // ---- 27 November 2026 ----
  { date: '2026-11-27', states: ['vic'], section: 'Turbines', title: 'Turbines has a 3D view where you can pick up turbines and move them', details: 'The free land is shown in 3D too.' },
  { date: '2026-11-27', states: ['vic'], title: 'Web GIS opens even when it was busy or stuck', details: 'It waits for a busy app or restarts a stuck one. READ ME FIRST in the Install folder has a new part, "If Web GIS does not open".' },

  // ---- 26 November 2026 ----
  { date: '2026-11-26', states: ['vic'], section: 'Topography', title: 'New Topography section: ground heights, steepness, contours and a 3D view with turbines at true size', details: 'Click a spot to see which turbines would be seen, show only blade tips or be hidden by the ground (ground only: trees and buildings are not counted). Open the layout in Google Earth as a KMZ.' },
  { date: '2026-11-26', states: ['vic'], section: 'Topography', title: '3D at eye level: walk with the wheel, look round by dragging, turn with the middle button' },
  { date: '2026-11-26', states: ['vic'], section: 'Topography', title: 'Street photos (Mapillary) with the proposed turbines drawn in' },
  { date: '2026-11-26', states: ['vic'], section: 'Airports', title: 'Airports shows where turbines would be too tall for runways, in red on the map and in 3D', details: 'Choose each airport\'s size on its runway card, draw a runway that is missing with two clicks, and follow the links to the guidelines behind the sizes.' },
  { date: '2026-11-26', states: ['vic'], section: 'Brolga & wetlands', title: '"How the buffers were worked out" explains every Brolga buffer step by step', details: 'Click a wetland to see why it got its buffer. The Victorian handbook is linked from the section.' },
  { date: '2026-11-26', states: ['vic'], section: 'Landowners', title: 'Get titles: tick properties by clicking the map, with step-by-step instructions for ordering in Terrain' },
  { date: '2026-11-26', states: ['vic'], section: 'Wind', title: 'Wind speed maps in clearer colour bands, with hill shading and smoother edges' },
  { date: '2026-11-26', states: ['vic'], section: 'Planning', title: 'Planning zones are easier to see, and each overlay has an (i) explaining it', details: 'Land use categories now show properly instead of "Other".' },
  { date: '2026-11-26', states: ['vic'], section: 'Dwellings', title: 'Dwelling setback distances are typed straight into the section' },
  { date: '2026-11-26', states: ['vic'], title: 'A bigger "Suggest a change" button at the bottom right; the clicked property is outlined in bright blue' },
  { date: '2026-11-26', states: ['vic'], title: 'Terminal stations have a new, clearer symbol' },
  { date: '2026-11-26', states: ['vic'], title: 'Faster: big AOIs no longer freeze the page, and free land is drawn without stray triangles' },

  // ---- 24 November 2026 ----
  { date: '2026-11-24', states: ['vic'], title: '"Update now": one click brings in a new version', details: 'When an update is ready a banner says so; Web GIS restarts and the page reloads by itself.' },
  { date: '2026-11-24', states: ['vic'], section: 'Export', title: 'Export the available land and everything that limits it, with a legend', details: 'Every part of the export has its own tick, with quick ticks for each team.' },
  { date: '2026-11-24', states: ['vic'], title: 'Click a layer to change its colour and transparency' },
  { date: '2026-11-24', states: ['vic'], title: 'Drag the side panel wider; Presentation, Export and Copy link sit under the section tiles; sharper slide pictures' },
  { date: '2026-11-24', states: ['vic'], section: 'Turbines', title: 'Edge of the site: turbines keep 100 m inside the AOI outline (on for new AOIs)', details: '"Show available land constraints" draws the land each rule takes in its own colour.' },
  { date: '2026-11-24', states: ['vic'], section: 'Layout', title: 'Gaps up to 50 m are joined, including roads through one property', details: '"Split property" can also cut part of a property, and extra layers can be shown while editing a layout.' },
  { date: '2026-11-24', states: ['vic'], section: 'Birds & bats', title: 'Bird and bat records from 1980 onwards; click a record for its own card', details: 'Pointing at a record lights its species in the legend.' },
  { date: '2026-11-24', states: ['vic'], section: 'Dwellings', title: 'Moving a dwelling counts as checking it, and Enter closes the dwelling card' },
  { date: '2026-11-24', states: ['vic'], section: 'Brolga & wetlands', title: 'Flocking areas and published Brolga areas drawn whole; Willatook published Brolga setbacks added under Local files' },

  // ---- 23 November 2026 ----
  { date: '2026-11-23', states: ['vic'], section: 'Layout', title: 'Layout editor: select by Property or Parcel, properties coloured by size' },

  // ---- 22 November 2026 ----
  { date: '2026-11-22', states: ['vic'], milestone: true, title: 'Web GIS shared with the team', details: 'Coworkers install it from the team folder\'s Install folder and work on the same AOIs in the Shared store.' },
  { date: '2026-11-22', states: ['vic'], title: 'One Undo and Redo for the whole AOI (Ctrl+Z, Ctrl+Shift+Z) and a calmer look for every section' },
  { date: '2026-11-22', states: ['vic'], section: 'Birds & bats', title: 'Bird and bat records of the 57 species of concern, by concern level; pick species to show on top' },
  { date: '2026-11-22', states: ['vic'], section: 'Airports', title: 'Airports: one editable buffer distance, and runways drawn in red' },
  { date: '2026-11-22', states: ['vic'], section: 'Turbines', title: 'Show the spacing ellipse around every turbine (under More)' },
  { date: '2026-11-22', states: ['vic'], title: 'The legend lists species by concern level and AOI categories by area, with tick boxes' },
  { date: '2026-11-22', states: ['vic'], title: 'A reload brings you back to the same AOI and section; check dwellings with the A, S, D, F keys' },
  { date: '2026-11-22', states: ['vic'], title: 'Saved views and Files from this computer fold away in the Layers panel' },

  // ---- 21 November 2026 ----
  { date: '2026-11-21', states: ['vic'], section: 'Slides', title: 'Slides for reports: download PowerPoint, pictures or a web page', details: 'Each picture has a title, legend, scale bar and north arrow. Everyone keeps their own presentation and can copy someone else\'s.' },
  { date: '2026-11-21', states: ['vic'], title: '"Copy link to this AOI", "Suggest a change" and "Back up now"' },
  { date: '2026-11-21', states: ['vic'], section: 'Wind', title: 'Wind roses at 150 m from the Bureau of Meteorology, filled in for every AOI' },
  { date: '2026-11-21', states: ['vic'], section: 'Landowners', title: 'Landowners: titles read from PDFs and linked to parcels, owners, research notes and contacts' },
  { date: '2026-11-21', states: ['vic'], section: 'Next steps', title: 'Next steps: notes and a checklist that save themselves, and what is still open in the AOI' },
  { date: '2026-11-21', states: ['vic'], section: 'Export', title: 'One Export dialog: Shapefile, GeoJSON, CSV, Google Earth KMZ and an HTML report' },
  { date: '2026-11-21', states: ['vic'], section: 'Turbines', title: 'Turbines can avoid steep ground and valleys (off to start with)' },
  { date: '2026-11-21', states: ['vic'], title: 'Search for an address; properties show their addresses' },
  { date: '2026-11-21', states: ['vic'], title: '"About the layers": what each layer shows and where it comes from, with (i) buttons' },
  { date: '2026-11-21', states: ['vic'], title: 'Measure distances and areas, save map views for the team, open files from your computer, use part of a property' },
  { date: '2026-11-21', states: ['vic'], title: 'Grid, Airports, Native vegetation, Telecom, Cultural heritage, Planning and Regional context answer in plain words' },

  // ---- 20 November 2026 ----
  { date: '2026-11-20', states: ['vic'], section: 'Dwellings', title: 'Check dwellings as House, Shed, Nothing there or Other, with setback circles; export them for ArcGIS' },
  { date: '2026-11-20', states: ['vic'], section: 'Turbines', title: 'Turbines: fill the free land, drag and add turbines, draw keep-out areas, and ask "Why can\'t I put one here?"' },
  { date: '2026-11-20', states: ['vic'], section: 'Brolga & wetlands', title: 'Brolga & wetlands following the Victorian handbook: wetland checks, breeding records, corridors and flocking areas' },
  { date: '2026-11-20', states: ['vic'], section: 'Wind', title: 'Wind: a wind rose with a draggable direction, wind speed maps and wind rose file import' },
  { date: '2026-11-20', states: ['vic'], section: 'Layout', title: 'Edit layout: draw an area, split a property along a line, add other land' },
  { date: '2026-11-20', states: ['vic'], title: 'Everything a section draws on the map opens its card when clicked; changes save themselves' },

  // ---- 19 November 2026 ----
  { date: '2026-11-19', states: ['vic'], title: 'The new Web GIS: the home map with the old layer groups and colours, legend, click for details and Identify' },
  { date: '2026-11-19', states: ['vic'], title: 'AOIs: the list, Create AOI and Edit layout by clicking properties; the old AOIs brought across' },
];
