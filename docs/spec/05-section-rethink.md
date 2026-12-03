# Section rethink: how each AOI section should work

Written 20 November 2026 by the manager at the owner's request: "do a full audit … think about what's simplest
and easiest for me to use … I don't like all this bloat … I'm giving you creative liberty."

Status: the owner answered "You decide and we can change it later" (20 Nov 2026). The manager's choices are in
`docs/decisions.md`, "Section rethink": every proposal below is adopted, with keep-out areas kept as one button. Where it disagrees with specs 02-04, this
document wins once agreed. Kept from the old app because the owner likes them: how information looks on the map,
the grid of section buttons, and the legend with its hover and show/hide behaviour. All results stay preliminary
prospecting information.

Sources: every control the old v6.12 app shows in each section (read from its code), the owner's requests in
`docs/history/` and specs 02-04, and the owner's comments of 20 November.

## What is wrong today, in one paragraph

The old app grew one request at a time, so each section is a pile of controls rather than a way of getting a
job done. The same thing can be done in two to five places (a dwelling's setback: the Setbacks form, the
Verify prompt, the Inspector, and Site settings). Many buttons exist only to tell the app to catch up
("Save settings", "Save setbacks", "Save section", "Apply", "Update land", "Check"). Lists and tables repeat
what the map already shows. Tools in the map toolbar (Select, Move points, Vertices, Box select) repeat tools
inside sections. Leftovers are still on screen (Evidence, "Load VIC data centres", three wind sources).

## Seven rules for every section

1. **Every section has the same shape.** One line of headline numbers; one main button (the section's job);
   then the legend. Anything used rarely sits behind a single "More" link.
2. **No Save buttons.** Every change saves itself. **Undo** (button and Ctrl+Z) takes back the last change,
   and version history takes you back further. This removes about 15 Save / Discard / Apply buttons.
3. **No "Update land" and no "Check".** Available land and turbine problems recalculate by themselves when
   anything that affects them changes, with a small "updating…" note.
4. **Click the thing itself. Every feature a section draws is clickable, and its card offers what you can do to
   that thing, right there** (owner, 20 Nov 2026). A dwelling or its setback circle: what it is and its setback,
   editable on the card. A turbine or its spacing ellipse: the turbine's card. Excluded land: "No turbine here"
   with the rules. A wetland or its setback band: the answers and a note. A published Brolga area: the study and
   "Use in the layout". A Brolga record: what the record says. A property of the AOI: area, property number and
   Edit layout. A wind map: the original value; the rose's sample point: where and when. The section in front
   decides which features answer; one card at a time; Escape or × closes; cards never block panning. Outside the
   AOI and for layers that belong to no section, the map's normal details box still works.
5. **Editing is always on in the section in front, with the same moves everywhere** (owner, 20 Nov 2026; there is
   no separate edit mode). Click opens the card, press-and-drag (at least 6 px) moves, Shift+drag a box over
   empty map selects several, double-click adds, Delete removes what was added by hand, Ctrl+Z / Undo takes back.
   A plain drag on empty map pans; double-click zoom is off only while such a section is in front. A section that
   is on but collapsed to its header only shows. Drawing tools (keep-out area, wetland) stay buttons. "Go through
   the unchecked ones" is an optional helper that only adds the queue (next, Skip, Back, Done returns the camera).
   The map toolbar keeps only Identify, Measure and Google Earth.
6. **The legend is the only place to show or hide things.** Each legend row has its show/hide switch, hidden
   rows stay listed in grey, and the hover highlighting stays as it is. Sections no longer carry their own
   lists of "Show on map" tick boxes.
7. **A distance rule lives with the thing it belongs to.** The dwelling setback is in Dwellings, the wetland
   setback in Brolga & wetlands, the 5 km ring in Airports, the line setback in Grid. Turbines shows a
   read-only roll-up of every rule that is cutting the land. No separate Constraints screen.

One more change to the frame: several sections can still be switched on together on the map, but the panel
shows **one section's controls at a time** (the one last clicked). Others that are on shrink to a one-line
header. Today two open sections stack and push each other off the screen.

## Section by section

### Layout
- **You go here to:** see what land is in the AOI; change it; keep alternative versions.
- **Proposed:** headline "54 properties · 15,576 ha". Main button **Edit layout** (already built: click land to
  add or remove, Draw an area, Split, Undo, Finish). One addition replaces "Parcels mode": **Use part of a
  property** - click the property, its parcels appear, click the parcels to keep, or cut it with a line.
- **Goes:** Add parcel reference, Replace boundary, Find parcels, the Properties table, the per-property
  Inspector (Vertices, Repair copy, Delete), the Site settings window (working CRS and source pickers are not
  choices any more; setbacks move to Dwellings; gap joining sits under More in Edit layout), Layout notes with
  Save / Discard / History (notes move to Next steps).
- **Under More:** import a boundary from a file.

### Dwellings
- **You go here to:** know which houses limit the site; check the candidates quickly; record special cases.
- **Plain words:** "candidates", "unverified", "reviewed", "classification accuracy" and "corrections" become
  **not checked yet** and **checked**.
- **Headline:** "39 inside · 74 nearby · 113 not checked yet", plus one line "Setbacks: 1,000 m inside ·
  1,500 m nearby - change".
- **Amended 20 Nov 2026 (owner):** editing is always on (rule 5); "Check dwellings" became the optional helper
  **Go through the unchecked ones**; "What is it?" has four answers, **House (H)**, **Shed (S)**, **Nothing there
  (N)**, **Other (O)**, replacing House / Not a house. Houses take the inside / nearby default; sheds and other
  buildings none unless given their own; Nothing there none. The card shows "Setback: [1,500] m — nearby default":
  typing a number makes it this building's own distance at once (reason Other by default, with Agreement with
  owner / Involved landowner / Other and a note beneath), with quick links "Use the inside / nearby distance" and
  "Back to the default". Under More: **Export dwellings…** (one zip for ArcGIS). The text below is the first design.
- **Main button: Check dwellings.** Two ways to work, same keys:
  - **One at a time (new):** the map jumps to the next unchecked building at a close zoom. You press one key
    and it moves to the next. Buildings whose setback actually reaches the AOI come first; ones that cannot
    affect the site come last and can be left.
  - **Several at once:** drag a box over points, press one key.
- **Two answers instead of five:** **House (H)** - the setback applies. **Not a house (N)** - shed, ruin,
  nothing there: no setback, with an optional few words on why. Unchecked buildings count as houses, to be
  safe. Shed, Does not exist, Other and Custom all reduce to one of these two plus the exception below.
- **Exceptions replace the Setbacks form.** Click a house and its card offers **Different setback for this
  house**: use the inside distance, use the nearby distance, or its own distance in metres, with a reason
  (Agreement with owner / Involved landowner / Other, plus a note). This is the landowner who accepts 600 m:
  the record says what was agreed, who entered it and when. The section lists "Exceptions (3)"; click one
  to go to it, or remove it to return to the default.
- **Still there:** drag a point to move it, double-click to add a missing house, Undo.
- **Goes:** the Candidates table, "Load candidates" (automatic), the four statistics tiles, the Inspector
  form (Classification list, Setback override, "Use dwelling buffer", Save & next), "Future dwelling",
  Save setbacks / Discard, the per-dwelling rows inside the Setbacks form, "Show buffers" (legend).

### Brolga & wetlands
- **You go here to:** see Brolga records and wetlands; decide which wetlands matter.
- **Proposed:** same pattern as Dwellings. Headline "12 wetlands near the site · 9 not checked yet · 2 Brolga
  breeding records within 3 km". Main button **Check wetlands**: one at a time or by box, four answers that
  each say what they do: Not a wetland (0 m) · Wetland (50 m) · Possible Brolga breeding (300 m) · Brolga
  breeding (900 m). Unchecked means 50 m. The "within 2 km of a breeding wetland" rule is applied for you.
  Where a published Brolga study covers the AOI (Golden Plains, Willatook) one switch: "Use the published
  Brolga areas".
- **Goes:** the Review / Sources / Screening groups, both source pickers, "Import nearby" and "Import
  flocking" (automatic), the screening-mode list, Apply / Discard, the Reviewer box (recorded for you), the
  wetlands table, the Inspector.
- **Under More:** draw a wetland, import wetlands from a file.

### Wind
- **You go here to:** judge the wind; make sure turbine rows face the right way.
- **Proposed:** the wind rose with one sentence, "Strongest wind from WSW (247°) - Global Wind Atlas, 150 m",
  and one control: **Change direction** (drag the arrow on the rose or type a number; "Back to the atlas
  value" undoes it). The mean 150 m speed map is on; the other four maps are legend rows.
- **Goes:** all NASA controls (saved NASA roses stay as history only), the eight compass buttons,
  Save wind direction / Discard, the second copy of all this inside Turbines.
- **Under More:** import a wind rose from a CSV file.

### Turbines
- **You go here to:** get a first layout; adjust it by hand; see count, MW and problems.
- **Headline:** "42 turbines · 260 MW · 3 problems". One line for the machine: "Turbine: 6.2 MW · 162 m
  rotor · 150 m hub - change" (three numbers). Spacing follows the rotor (8 rotor widths along the wind,
  3 across) without being asked.
- **Main button:** **Generate layout** the first time; after that **Edit turbines**, with "Fill the free
  land again" as the second button. A turbine you place or move is kept when you fill again; its card says
  "Kept when refilling - release". That replaces Lock, Unlock and "manual".
- **Editing:** the common moves (rule 5). While you drag a turbine the free land and its spacing ellipse
  show, and it turns red where it would break a rule.
- **Problems:** no Check button and no Validation block. Problem turbines have a red ring. Clicking
  "3 problems" walks through them one at a time, in words: "This turbine is 240 m from its neighbour; the
  minimum is 300 m."
- **Why can't I put one here? (new):** click any excluded land and it names the rule: "Within 1,500 m of a
  house" or "Wetland setback (300 m)".
- **What limits the land:** a short read-only list of the rules in force, each with an on/off switch and a
  link to the section where it is set.
- **No-go areas:** the table, enable/disable column, two draw tools and overlay tick box go. Either one
  button in Edit turbines, **Draw a keep-out area** (click it later to remove it), or nothing at all -
  owner's call below.
- **Goes:** Update land, Check, the Constraints screen, the Settings block and Save settings, Terrain & wind,
  the turbine table and Renumber (IDs appear only in exports), Select / Box / Move points / Lock / Unlock /
  Clear selection, five overlay tick boxes, the Inspector.
- **Under More:** import turbines from a file; set spacing by hand; add a rule from another layer.

### Grid
- **You go here to:** see how far the network is; sketch a substation and a connection.
- **Proposed:** headline worked out for you (new): "Nearest line: 220 kV, 4.2 km · nearest terminal station
  18 km". Two buttons: **Add substation** (click the map, type its name on the card; drag to move; card has
  Rename and Remove) and **Draw connection route** (its card shows length and properties crossed, kept up to
  date without a "Check route" button).
- **Goes:** Route & source settings, the routes table, the name box before placing, Save name / Discard name.

### Regional context
- **Proposed:** stays a look-only section: distance list of nearby wind, solar and battery projects with a
  radius choice. The separate optional "Nearby energy projects" section is the same thing and merges into it.

### Airports, Birds & bats, Native vegetation, Telecom, Cultural heritage, Planning (and optional Mining, Military, Bent-winged Bat)
- **You go here to:** find out whether this topic is a problem for the site.
- **Proposed:** each opens with **the answer in words** (new), worked out from the map: "Nearest airport:
  12 km away, outside the 5 km ring"; "3 heritage sites inside the AOI"; "Planning overlays on the AOI:
  ESO2, SLO1". Then the legend with its category controls (Only, hide, hover), unchanged. Then one line:
  "Keeps turbines out: off - turn on" with a distance where it makes sense.
- **Goes:** the "Edit screening" block (source pickers, Save section, Discard, Update land), "Use for
  Identify", the information counts, the per-layer tick lists. Record tables move under More.

### Landowners (with Contact details folded in)
- **You go here to:** know who owns each property; get the titles; keep research and contacts.
- **Proposed:** headline "54 properties · 31 owners known · 9 titles to get". The map colours properties by
  one of three things, chosen in the legend: owner, title status, or contact status. **Contact details stops
  being a separate section** - it is the third colouring.
  - Click a property: its card shows owner, titles, notes and contacts. Drop a title PDF on it and the owner
    name is read and filled in.
  - Main button **Get titles**: the properties without a title, biggest first, already ticked. Step 1,
    "Download the order list for Terrain". Step 2, "Add what you bought": drop the PDFs or the ZIP and they
    attach themselves to the right properties. The app never buys anything.
  - Research is one notes box per owner with links, files and simple contact rows.
- **Goes:** the title-search list tick boxes, quote and batch records, "Mark selected as purchased",
  "Exclude already purchased" (automatic), the Properties | Parcels switch, most of the 25 ordering buttons,
  the size-colour tick box (the Get titles list is already sorted by size).
- **Under More:** plan references and scanned-plan matching, alternative parcel references when Terrain
  rejects one, company look-up on ASIC.

### Next steps (with notes)
- **Proposed:** a notes box and a checklist. Type a line and press Enter to add; tick to finish. Above your
  own items, the app lists **what is still open in this AOI** (new): "113 dwellings not checked", "9 titles
  to get", "3 turbine problems", each a link to the place. This is the path through the sections.
- **Goes:** the three-state status list, the "Desired outcome" box, the edit form with Save / Discard, the
  second Next steps button in the header.

### Around the sections
- **Export** stays one link: choose what (layout, + dwellings, + turbines and grid, + wetlands and Brolga,
  + titles) and which file types. **Share viewer** and **Presentation** wait until the sections are done.
- **Evidence**, "Load VIC data centres", the hidden header controls and the old multi-source land editor are
  not carried over.

## Decisions for the owner

1. Dwellings: two answers (House / Not a house) plus per-house exceptions, instead of R, X, S, O, C?
2. Keep-out areas in Turbines: one "Draw a keep-out area" button, or drop them entirely?
3. Fold Contact details into Landowners, and Nearby energy projects into Regional context? (The grid would
   then have 15 tiles.)
4. Rules set in the section they belong to, with the roll-up in Turbines, instead of a Constraints screen?
5. The legend as the only show/hide control?
6. One section's controls in the panel at a time, while several stay on the map?
7. No Save, Update land or Check buttons anywhere; Undo instead?

## Suggested build order

Dwellings checking and exceptions (the data and display underneath are already built) → Turbines with
available land and the rules roll-up → Brolga & wetlands → Wind → Grid → the reference sections → Landowners
→ Next steps → Export.
