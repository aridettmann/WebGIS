# Landowners, titles and outputs

## Summary

This section covers everything that happens after an AOI layout exists: finding out who owns the land, getting title documents, recording contact research, and producing outputs for managers, engineers and coworkers.

- **Landowners** is one AOI section. Clicking a property opens a left-hand page about that property and its land: address, area, IDs, parcels, titles, owners, research notes and contacts.
- Owner names come from **title PDFs** attached to a property. Extraction and linking are automatic when the match is clear; the owner only steps in when it is not ("I shouldn't need to review the title").
- Properties with the same owner(s) are shown as **one group**: one outline in a distinct colour, one centred name that shrinks to fit, no internal seams.
- **Documents are bought by the user in Dye & Durham Terrain, never by the app.** The app prepares a Terrain-compatible CSV, tracks what is saved/purchased as information only, and takes back the returned ZIP/PDFs.
- **Contact details** colour properties by how reachable the owner is; **research notes** keep everything else.
- Title PDFs, owner names and research are **shared with the whole team** through the SharePoint-synced folder, stored once so nothing is bought twice (decisions.md).
- **Outputs:** export bundles (GIS formats and named content presets), slides per AOI, a Next steps list, a small AOI transfer file, and a share link to the live AOI. The public snapshot site and SharePoint ZIP are not carried over.
- Existing saved work (35 titles, 32 research records, 6 order batches, 2 plan PDFs, contacts, next steps) must be migrated as copies.
- Everything shown is preliminary prospecting information; one parcel's title never proves ownership of a whole property.

## Features

### 1. Landowners section and property page

- **What the owner wants:** one place per AOI to click any property and see everything about that land and its owner, without hunting through separate "Title searches" and "Landowner research" tools.
- **Agreed behaviour:**
  - One AOI section called **Landowners** (replaces the old "Title searches" and "Landowner research" tiles). It behaves like other sections: toggles on/off, can overlap other sections, does not move the map.
  - Clicking a property on the map (or in the list) opens a **property page in the left panel**: address, area (ha), property ID (PFI), every parcel with its SPI, title number(s) with a link to open the PDF, owner names, owner type, research notes, contacts, and an Upload title button.
  - Clicking empty ground does **not** close the page or lose selections.
  - No hover banners for address/area; information appears on click only.
  - The section shows the properties of the **current AOI and layout** only; never silently falls back to another AOI. Titles listed are those linked to properties in this AOI.
  - Parcels removed from the layout are not shown as part of the AOI's land, but the property keeps its identity, owner and research.
- **Do not carry over:** separate Title searches / Landowner research tiles; the AOI/saved-layout dropdown inside the section; a "shortlist" of one chosen SPI per property; a separate global Titles button; duplicate back/return buttons; research tile that gets "ticked" and toggles layers.
- **Sources:** REQ001, REQ004, REQ014, REQ059, REQ060, REQ062, REQ081, REQ084, REQ137, REQ152, REQ153, REQ181, REQ269; 00-main-map-editor 2026-11-10T04:00 ("open to a new section on the left all about that property and that land"); 15-fix-land-title-clicking.

### 2. Owner labels and outlines on the map

- **What the owner wants:** see at a glance who owns what, drawn on the whole property, readable at any zoom.
- **Agreed behaviour:**
  - Only properties with a known owner get an outline and a label; other properties keep their normal fill with no special border.
  - The outline is the **outer boundary of the whole owner group** (all its properties), not each parcel. No internal lines between parcels or same-owner properties; gaps of up to 30 m between same-owner pieces are bridged for display only. Genuinely separate pieces stay separate outlines.
  - The owner name is **centred inside the outline**, stays a normal readable size (about 11–12 px), and **shrinks to fit** rather than disappearing when space is tight. It never crosses the boundary.
  - Each owner group gets its **own clear border colour** (with a light halo), with matching keys in the legend. Same group, same colour.
  - Display geometry is derived; the saved property and parcel boundaries are never changed.
- **Do not carry over:** green outline for every titled property; labels hidden when they don't fit; per-parcel outlines; tooltip-style labels that grow/shrink with zoom.
- **Sources:** REQ024, REQ034, REQ061, REQ129, REQ135, REQ136, REQ276, REQ284, REQ324; 00-main-map-editor 2026-11-05T23:03, 23:37, 2026-11-06T03:49, 2026-11-10T05:15, 06:03, 2026-11-13T09:11.

### 3. Grouping properties by owner

- **What the owner wants:** "if two properties are owned by the same person then they get combined in the map and everything else."
- **Agreed behaviour:**
  - Properties whose **complete recorded owner set is identical** (same names, after normalising case/spacing) form one group: one list entry, one outline, one label.
  - Grouping is within the current AOI. The group entry lists its member properties; each member keeps its own page, titles, research and IDs.
  - A company and an individual with similar names are **not** merged. Two different titles for the same parcel naming different people are **flagged as a conflict**, never combined into joint ownership.
  - A single title that names several people (joint owners) is one owner set.
- **Do not carry over:** merging conflicting title owners into a combined owner set (audit item 1).
- **Sources:** REQ272; Broad_App_Research_Audit_2026-11-14 item 1; 00-main-map-editor 2026-11-10T04:25.

### 4. Landowner count in the AOI header

- **What the owner wants:** know how many landowners the AOI involves.
- **Agreed behaviour:** the AOI header shows **Landowners: N**, visible in every section. Each distinct known owner name counts once (joint owners count separately; the same name on several titles counts once). Properties with no known owner are shown as a separate "unknown" count.
- **Sources:** REQ281; 00-main-map-editor 2026-11-10T05:39.

### 5. Owner type, Crown land and title types

- **What the owner wants:** "state when it is a business not an individual and when it is Crown land", and understand the different kinds of title.
- **Agreed behaviour:**
  - Each title shows, separately: **owner type** (individual / company / mixed / government-Crown / unknown), **tenure** (freehold, Crown land, leasehold, unknown), **registration** (Torrens, general law, unknown) and **co-ownership** (sole, joint tenants, tenants in common, unknown).
  - These are derived from the title text, with the evidence line kept. "Unknown" is allowed; nothing is guessed.
  - A Crown **allotment** reference (e.g. `9C\PP2429`) is just a historical way of describing a parcel; it does **not** mean the land is Crown-owned.
  - A company owner does not imply a company title scheme.
- **Do not carry over:** explanatory "why is this relevant" fields the owner questioned; any checkbox needed to confirm classification.
- **Sources:** REQ063, REQ064; 00-main-map-editor 2026-11-04T04:00–04:02; 27-export-unpurchased 2026-11-12T03:48.

### 6. Company owner lookup (ASIC)

- **What the owner wants:** when the owner is a company, a quick way to find the people behind it.
- **Agreed behaviour:** for company or mixed owners, show **Look up on ASIC** (opens the official ASIC search page) plus a **Copy company name** button. The app does not buy extracts or claim directors/shareholders are the owners.
- **Sources:** REQ066; 00-main-map-editor 2026-11-04T04:15.

### 7. Size-based red gradient

- **What the owner wants:** see which properties are biggest, to prioritise title searches.
- **Agreed behaviour:** an option in Landowners, **off by default every time**, shading properties with a **smooth** red gradient by whole-property hectares, with a legend.
- **Do not carry over:** five stepped bands.
- **Sources:** REQ003, REQ007, REQ008.

### 8. Uploading a title PDF and extracting owners

- **What the owner wants:** drop a purchased title onto a property and have the owner appear, without reviewing it ("I shouldn't need to review the title").
- **Agreed behaviour:**
  - Upload is done **from the property page**; the title is attached to that property whatever its SPI says.
  - The app reads the PDF: volume/folio, land description, parcel references (SPIs), **all registered proprietors** (several names, without qualifiers such as "both of"), owner type, tenure etc.
  - **Automatic linking:** if the extracted parcel reference or volume/folio clearly matches parcel(s) of the property, it links with no review step. Owners appear on the map immediately.
  - If the match is unclear (no parcel match, different property, unreadable), the title is still attached to the chosen property, marked "owner from upload, parcel not confirmed", and the reason is shown. The owner can correct names inline.
  - Each title records **which parcel(s) it covers**. The property page says plainly when only some of the property's parcels have a title.
  - Scanned (image-only) PDFs: the PDF is stored and attached; if no text can be read, the page says so and asks for the owner names to be typed. (Open question 3 covers OCR.)
  - Titles can be put in a **bin** and restored; uploading the same PDF again does not create a duplicate (same file hash).
  - Clicking a titled property shows its **title number (volume/folio)** and a link to the PDF.
- **Do not carry over:** mandatory review and Save-to-approve; extra review checkbox; raw blank SPI editor; titles from one AOI appearing in another AOI's list.
- **Sources:** REQ005, REQ006, REQ064, REQ065, REQ067, REQ082, REQ145, REQ146, REQ153, REQ154, REQ270, REQ271; 00-main-map-editor 2026-11-04T01:12, 2026-11-08T22:57–22:58, 2026-11-10T04:05, 04:10.

### 9. Owner evidence that is not a title

- **What the owner wants:** record ownership the owner has confirmed by other means (e.g. "this whole property is the same company as that title").
- **Agreed behaviour:** on the property page, **Confirm owner** records owner names with basis "user-confirmed", date, who, and which parcels. It shows on the map like title owners but is labelled as **not registry-verified**. It never attaches an unrelated title PDF.
- **Sources:** REQ279, REQ285; 23-research-landowner 2026-11-10T05:34.

### 10. Title storage and sharing

- **What the owner wants:** titles stored once, available to the whole team, never bought twice.
- **Agreed behaviour:** original PDFs are kept unchanged in the SharePoint-synced shared folder, named by content hash, one small record file per title (per architecture.md). Owner names and title PDFs are visible to everyone with access. Records note who uploaded and when.
- **Do not carry over:** per-computer local store (old `User projects\Titles`); privacy split where PDFs are hidden from coworkers.
- **Sources:** REQ006; decisions.md (People and access; Titles).

### 11. Rejected SPIs and alternative references

- **What the owner wants:** when Terrain rejects a parcel reference, a usable alternative straight away.
- **Agreed behaviour:** for each parcel the app shows its SPI and any **alternative references** held in the parcel data (e.g. TP number, allotment/section/parish). A "Not found in Terrain?" link reveals them. Nothing is invented: if no alternative exists, it says so.
- **Sources:** REQ273; 00-main-map-editor 2026-11-10T05:13–05:14.

### 12. Ordering documents (CSV out, results in)

- **What the owner wants:** order titles and plans for chosen land quickly, with **full control**, seeing what was already bought, and have results come back onto the map.
- **Agreed behaviour:** see "Document ordering workflow" below.
- **Do not carry over:** any automated or computer-use purchase; "approve batch/cost" inside the app; reservations created by preparing or downloading a CSV (they blocked 21 Site C parcels that were never bought); one SPI per property; silently dropping already-saved documents; grouped "historical shared title" rows replacing explicit parcel rows.
- **Sources:** REQ002, REQ288–REQ292, REQ299–REQ303, REQ305, REQ307, REQ308, REQ311 (+ sub-rows), REQ312, REQ319, REQ326, REQ330, REQ335, REQ337, REQ338; 00-main-map-editor 2026-11-11T23:14–2026-11-16T03:34; 27-export-unpurchased; 29-deduplicate-parcel-spis.

### 13. Contact details section

- **What the owner wants:** see which landowners can be contacted, "in a similar way to how we show what titles we have".
- **Agreed behaviour:**
  - AOI section **Contact details** colours each owner group by best available contact:
    - **Green** – business phone from an official business source;
    - **Amber** – phone lead, identity or currency unconfirmed (incl. older listings);
    - **Purple** – email only;
    - **Blue** – appointed representative (separate from owner-direct contacts);
    - **Grey** – no contact recorded.
  - A list grouped by owner, phone groups first, with search and an availability filter; clicking focuses the group on the map.
  - Each contact holds: name, business, phone, email, related owner names, status (verified business / unverified lead / possibly outdated / appointed representative), source URL, date checked, notes.
  - Contacts are entered on the property page or imported; free-text notes never turn into contacts automatically.
  - Stock-agent/forwarding routes are not offered as contacts (owner: "I just don't want to go through their stock agent").
- **Sources:** REQ282, contact-details entry of 17 Nov (logged as REQ340/341 in the old project), AOI10_Contact_Details_2026-11-17_v1; 23-research-landowner 2026-11-10T05:43, 2026-11-17T02:53.

### 14. Landowner research notes and library

- **What the owner wants:** "a place where we can put all the research we have gathered of the landowners".
- **Agreed behaviour:**
  - Per property: free-text notes, links, reported owner (kept separate from title proprietors), research status, attachments (files), contacts, and an optional owner confirmation.
  - Every save keeps a revision; previous revisions can be viewed and restored; attachments can be binned and restored.
  - Research done outside the app (other chats, spreadsheets) is brought in by an **import** of a structured file (property ID + notes/contacts/links), showing what will change before saving. Imports never overwrite existing notes silently.
  - Shared with the team in the synced folder.
- **Do not carry over:** research stored only on one computer; no way to restore an earlier note.
- **Sources:** REQ016, REQ018, REQ181, REQ269, REQ274, REQ282, REQ283; audit item 14; 10-research-alanvale-dairy; 13-find-contact-details; 23-research-landowner.

### 15. Export bundles

- **What the owner wants:** hand the right pieces of an AOI to engineers or others in common GIS formats.
- **Agreed behaviour:**
  - Export dialog with **content presets**: Layout only; Layout + dwellings (and buffers); Layout + turbines + transmission (turbines, routes, proposed substations, existing lines within 20 km); Layout + wetlands + Brolga (incl. breeding and sighting records); Layout + titles and SPIs.
  - **Formats** (tick any): GeoPackage, GeoJSON, CSV, KMZ (Google Earth), shapefile, HTML/PDF report. Only ticked formats are produced.
  - Scope option: **current layout** (default) or **all layouts of this AOI** (said in those words).
  - The titles preset exports one row per **parcel** of the current layout: property ID, address, parcel SPI, title volume/folio, owner names, owner basis (title / user-confirmed / unknown), parcels covered. It uses the **current** layout membership, not an old snapshot. PDFs are not included.
  - Every output carries the "preliminary prospecting" note.
- **Do not carry over:** title export following old static membership (audit item 2); "backup" as an export format (see Backups); Brolga export that omitted observations.
- **Sources:** REQ101, REQ102, REQ103, REQ332 (item 12); audit item 2; decisions.md (GIS files for engineers); 00-main-map-editor 2026-11-04T05:31–05:34.

### 16. Presentations / slides per AOI

- **What the owner wants:** a slide deck/report for managers from a finished AOI.
- **Agreed behaviour:**
  - Each AOI layout can have one presentation: a title and 1–40 slides. Each slide has a short title, a chosen set of layers (with opacity), a saved map view, notes, and an on/off switch.
  - Save gives clear feedback ("Saving…", "Saved", or an error) and never loses edits when the save fails.
  - Export to a self-contained file (HTML/PDF; PowerPoint if wanted – see open question 6).
  - Opened from the AOI workspace; no extra Presentation utility button beside Export.
- **Do not carry over:** Save with no message; small duplicated Presentation utility.
- **Sources:** REQ011, REQ012, REQ073; 00-main-map-editor 2026-11-04T02:00–02:06; decisions.md.

### 17. Next steps

- **What the owner wants:** a to-do list per AOI.
- **Agreed behaviour:** **Next steps** is the **last** section tile. Items can be added, edited, set to Not started / In progress / Complete, and archived. Each item: title, detail, outcome, status. Saved with the layout and its history.
- **Sources:** REQ031, REQ086, REQ094, REQ128; audit (archive obsolete next steps).

### 18. Sharing AOIs between computers and people

- **What the owner wants:** send an AOI to someone else cheaply; coworkers see the real app, not a different copy.
- **Agreed behaviour:**
  - Primary route: everyone works on the shared synced folder, and a **share link** opens the live AOI for anyone with the app installed (decisions.md).
  - Secondary: **Export AOI file** (`.aoi.json`): layout geometry, IDs, settings, names and notes only; no PDFs, attachments or local paths. **Open AOI file** creates a new copy and recalculates locally.
- **Do not carry over:** the public snapshot site; the 11.65 GB SharePoint ZIP of the whole app; home-laptop messaging.
- **Sources:** REQ118, REQ119, REQ287, REQ316; 00-main-map-editor 2026-11-04T10:56, 20:13 ("this site is not the same at all"), 20:14 ("why did you not host the existing app?"); 24-sharepoint-package.

### 19. Change requests from coworkers

- **What the owner wants:** coworkers can suggest changes; suggestions are kept for the owner to review, never acted on automatically.
- **Agreed behaviour:** a small **Suggest a change** box (bottom-right) saves the text, who, when, AOI and current screen to a shared review list. Nothing is implemented from it automatically. The owner can mark items reviewed.
- **Do not carry over:** a bot polling an inbox every 15 minutes (the owner turned it off; it never received anything).
- **Sources:** 00-main-map-editor 2026-11-09T05:19; 19-change-request-review (2026-11-10T05:29 "turn the timer off").

### 20. Backups

- **What the owner wants:** never lose work.
- **Agreed behaviour:** with shared work stored as many small files and version history kept (decisions.md), a backup is a copy of the whole shared folder: AOIs, titles **and their PDFs**, research **and attachments**, contacts, orders, slides, next steps. Restore is possible per item through version history.
- **Do not carry over:** project-only backup that omitted the title, research and order libraries (audit item 4).
- **Sources:** Broad_App_Research_Audit_2026-11-14 item 4; REQ101.

## Document ordering workflow

Final agreed workflow (owner: "do this", 16 Nov 2026), adapted to the rewrite: **the app never buys and never talks to Terrain.**

1. In **Landowners**, click **Order documents**.
2. Choose **Titles**, **Plans** or **Both** (select land once for both).
3. Select land **on the map** (no blocking dialog) or in the list:
   - **Select by Properties** (default) – clicking a property selects all its parcels that are in the current layout;
   - **Select by Parcels** – click individual parcels;
   - **Select all** / **Clear**; selected items highlighted; a running count.
   - Parcels removed from the layout cannot be selected; road reserves are not offered.
4. Every parcel/document shows **information labels** (never automatic exclusions):
   - `Title saved` (a PDF is held), `Marked purchased` (date, who), `Plan saved`, `In an earlier CSV` (date only), `No document recorded`;
   - `Needs attention` with a reason (see edge cases).
5. Optional checkbox **"Leave out documents already saved or purchased"** – **unchecked** by default, so fresh copies are included.
6. Summary before download: selected parcels, title rows, unique plans, items needing attention, and an **estimated cost** (count × current unit prices from settings, labelled "estimate – Terrain shows the real total").
7. **Download CSV** (one file for titles, one for plans). Downloading changes no status and can be repeated any number of times. An "Open Terrain" link opens the Terrain website.
8. The user uploads the CSV in Terrain, checks the parcels on Terrain's map and the price, and purchases there.
9. Back in the app, either:
   - tick the documents actually bought and click **Mark selected as purchased** (nothing pre-ticked), or
   - **drop the returned ZIP/PDFs** in: each title is matched by volume/folio or exact parcel reference to the requested parcels, attached, and owners appear on the map. Plans attach to their properties without creating owners. Anything that does not match exactly is listed for the user to place; filenames are never used to guess a property.
10. History per AOI shows each download (date, who, counts), purchases marked, and documents received.

### Terrain CSV formats (from old code and the delivered Site C files)

**Titles file** (`<AOI> - TITLES - Terrain upload.csv`), UTF-8 without BOM, CRLF line endings, two sections each followed by an empty row:

```
Volume,Folio
<volume>,<folio>          (only when a confirmed title number is known)
,
Lot,Plan
<lot>,<plan>              (e.g. 4,PS542843 ; 1,LP116733 ; 9C,PP2429)
,
```

- Volume is 1–6 digits, folio 1–4 digits. A parcel with a known volume/folio goes in the first section only.
- Lot/Plan rows come from the parcel SPI `LOT\PLAN` (e.g. `4\PS542843` → `4,PS542843`; allotment `9C\PP2429` → `9C,PP2429`).
- Duplicates (same volume/folio, or same lot+plan) appear once.

**Plans file** (`<AOI> - PLANS - Terrain upload.csv`): **no header**, one plan number per line, CRLF, each distinct plan once (e.g. `LP115633`). Supported prefixes: PS, LP, TP, RP, PP (title only, see below), CP/PC (attention).

**Not-included file** (`References not included.csv`, explanation only, not for upload): `prop_pfi, spi, parcel_id, product, reason`.

### Edge cases

- **Duplicates:** one row per unique title reference and per unique plan; several lots on one plan → several title rows, one plan row.
- **Shared titles:** different parcels may turn out to share one title. The app keeps one row per parcel, and flags parcels known (from earlier returned titles) to share a title so the user can check before paying. It never replaces parcel rows with a guessed grouped title.
- **Section/allotment (Crown) references with a tilde** (e.g. `7~13\PP1234`, `32B~A\PP1235`): Terrain's bulk format does not accept these. Listed as **Needs attention** with the alternative references held for the parcel (TP number, parish/section/allotment) and the instruction to look it up in Terrain or enter a confirmed volume/folio.
- **Simple allotments** (`9C\PP2429`): orderable as titles; a parish plan (PP) is **not** a survey plan, so no plan row is made unless a separate TP/LP/PS/RP is known.
- **Plan-only / consolidation references** (`CP…`/`PC…` with no lot): titles need a confirmed volume/folio; plans flagged "format not verified in Terrain". No lot is invented.
- **No reference at all** (e.g. "road closed by Shire"): listed under Needs attention.
- **Proposed/pending parcels** (hatched in Terrain): held; the existing parcel underneath is used instead.
- **Missing checkletter** on returned references (e.g. `PS629459R` vs `PS629459`): treated as the same plan when matching.
- **Coverage warning:** if the layout outline contains land not covered by listed properties (e.g. drawn areas, gap joins), the summary says so; no extra parcels are added.
- **Cost display:** shown as an estimate only; GST varies by product, so never compute it as a flat 10 %; the authoritative price is Terrain's.

## Rules that must always hold

1. The app never purchases documents, never logs in to Terrain and never sends anything to Terrain or Dye & Durham.
2. Downloading or re-downloading a CSV never changes any purchase status, reservation or label.
3. A document is "purchased" only when the user marks it or its returned PDF is imported.
4. No parcel is ever silently excluded from a CSV; every selected parcel is either in a CSV row or listed under Needs attention / user-chosen exclusion with a reason.
5. "Leave out documents already saved or purchased" is unchecked whenever the order screen opens.
6. Each unique title reference and each unique plan appears at most once per CSV.
7. Parcels removed from the current layout are never offered for ordering.
8. No SPI, lot, plan, volume/folio or owner name is ever invented.
9. Titles with conflicting owners for the same parcel are never merged into joint ownership; the conflict is shown.
10. Properties are grouped only when their complete recorded owner sets are identical.
11. A title covering one parcel is labelled as covering that parcel only; a property is "fully titled" only when every parcel in the layout has a title.
12. Uploading a title never requires a review step when the match is exact; an unclear match is shown, not hidden.
13. Original PDFs are stored unchanged and once (by content hash); re-uploading the same file does not duplicate it.
14. Owner labels always sit fully inside their group outline, centred; they shrink rather than disappear.
15. Owner group outlines never show internal seams; saved property/parcel geometry is never altered for display.
16. The size gradient is off every time Landowners opens.
17. The Landowners section only ever shows the current AOI's properties and titles.
18. Exports use the current layout membership at export time.
19. AOI transfer files never contain PDFs, attachments or local file paths.
20. A backup or migration includes titles with PDFs, research with attachments, contacts and orders.
21. Suggestions from the change-request box are never implemented automatically.
22. User-confirmed owners are always labelled "not registry-verified".

## What saved data exists today

Location: `...\16 Local Web Prospecting Workbench\04 Data and outputs\Local_GIS_Workspace_2026-11-04_v6_12\User projects\`. All read read-only on 19 Nov 2026. JSON "payload" columns hold the records.

| Store | Format and layout | Counts | Fields (no values) |
| --- | --- | --- | --- |
| `Titles\titles.sqlite` + `Titles\Original PDFs\<sha256>.pdf` | SQLite: tables `titles(id,payload)`, `reviews(id,title_id,payload)`, `title_events(id,title_id,action,revision,payload,at)`; PDFs named by hash | 35 titles (34 status active, 0 binned), 30 reviews, 26 events, 35 PDFs (30 one-page, 5 two-page) | title: id, filename, uploaded_at, revision, status, pages, text, binned_at, restored_at; extracted: volume, folio, land_description, spis, owners, proprietor_block, address, produced, owner_entity_type, tenure, registration_form, co_ownership, crown_description, classification_evidence, matching_note, parcel_reference_complete; candidates[] (prop_pfi, spi, address, aois); review: owners, spis, bindings[] (prop_pfi, spi, address, aois), scope, link_method, reviewed, human_reviewed, auto_linked_at, reviewed_at + classification; property_assignments[] (prop_pfi, owners, owners_source, provenance, registry_verified, aoi_context, assigned_at); upload_contexts[] (project_id, layout_id, name) |
| — value spread | | link_method: 15 automatic, 12 manual, 8 none; owner type: 17 company, 16 unknown, 2 blank; tenure: 33 freehold; registration: 33 Torrens; 12 titles have more than one proprietor; 7 explicit property assignments; 28 with parcel bindings, all scope "parcel title only" | |
| `Landowner research\research.sqlite` + `Attachments\<prop_pfi>\<sha256>` | SQLite: `records(prop_pfi,payload)`, `history(prop_pfi,revision,payload)`, `files(prop_pfi,id,payload)`; attachment files without extension in a folder per property | 32 property records (all status "To research"; 32 with notes, 29 with links), 116 history revisions, 24 attachments in 24 property folders | record: prop_pfi, revision, status, reported_owner, notes, links, updated_at, contacts[], ownership_confirmation (prop_pfi, owners, parcel_spis, basis, scope, source_note, registry_verified, confirmed_at, aoi_context); file: id, filename, bytes, sha256, uploaded_at |
| Contacts (inside research records) | `contacts[]` on research records | 22 contacts on 14 properties: 4 verified business, 14 unverified lead, 2 possibly outdated, 2 appointed representative; 15 with phone, 7 with email; all checked 2026-11-10 | id, name, business, owner_names, phone, email, status, checked, source_url, notes |
| `Document orders\orders.sqlite` + `Plan PDFs\<sha256>.pdf` | SQLite `terrain_batches(id,signature,project_id,layout_id,payload)` | 6 batches (5 titles, 1 plans; 3 results imported, 2 needs attention, 1 cancelled/released); 80 document lines; 2 plan PDFs | batch: product, terrain_product (VicStructuredTitle / VicPlanSearch), status, aoi_context, property_count, document_count, documents[] (key, spi, spis, lot, plan, volume, folio, property_ids, addresses, status, reference_type, warning, history_*), issues[], requested_references[] (prop_pfi, parcel_pfi, spi, address), results[] (filename, sha256, status, title_id, plan_id, property_ids, document_keys, identity), price (currency, ex_gst, gst, total, source), job_reference, ordered_at, csv_exported_at, release_events[], selection_completeness, selection_coverage, held_parcels[] |
| `AOI archive\archive.sqlite` | SQLite `archives(id,fingerprint,label,entries,created_at,restored_at)`, `history(id,archive_id,action,payload,at)` | 8 abandoned AOIs, 8 history events | entries[] (id, kind, label), status |
| `projects.sqlite` (218 MB) | SQLite `projects(id,name,revision,payload,updated_at,undo,redo)`, `history`, `sources`, `workspace`, `views`, `aoi_drafts` | 17 AOIs, 20 layouts, 94 history rows, 15 custom sources; 1 layout has Next steps (3 items); no saved presentation found in any layout | layout: id, name, layers, settings, notes, outputs, next_steps[] (id, title, detail, outcome, status, origin), aoi_inputs, parcel_grouping, summary, issues, … (covered by other spec sections) |
| `Parcel input relationships\<hash>.json` | one JSON per parcel lookup | 196 files | parcel-to-property links (covered by the layout spec) |
| `Presentations\`, `Exports\` | folders | empty (0 files) | — |
| Outside the app: `11 Property Titles and Landowners\04 Data and outputs\Tall_Tree_Terrain_Upload_2026-11-15_v1\` | 3 CSVs + validation | titles 52 requests (55 lines incl. section rows), plans 39 distinct plan numbers, 21 not-included rows | formats above |

Migration notes: research and titles are keyed by property PFI; title PDFs and attachments by SHA-256, so they can be copied as-is into the shared folder. The 8 titles without a link method and the 7 with explicit property assignments need checking against the old app after migration. The released Site C preparation (cancelled batch) should migrate as history only, never as a purchase.

## Known old-app problems to design out

- Preparing or exporting a CSV created reservations; 21 never-bought Site C parcels were blocked and the review showed 28 of 55.
- Orders defaulted to one SPI per property; the owner wanted every parcel ("not just one for each").
- CSV builders missed selected parcels (Lot 4 case) and the parcel under a pending overlay; files were called complete too early ("this is real money being spent so it needs to be correct").
- Grouped historical title numbers replaced explicit parcel rows, hiding parcels on Terrain's map.
- Mandatory title review and checkboxes before owners showed.
- Proprietor parser dropped a second owner and kept the qualifier word.
- Titles from Site H showed in Site J; section silently fell back to Site H.
- Property clicks repeatedly broke (invisible layers blocking clicks).
- Two conflicting titles merged into joint ownership; export used an old membership snapshot.
- Owner outlines showed internal seams and parcel lines; labels hid when they didn't fit.
- Backups omitted titles, research and orders; research attachments could not be restored.
- Public review site was a different app ("not the same at all"); 11.65 GB ZIP package hard to share.
- Owner data split per computer, so the team could not see each other's titles.
- Contact research came from many separate chats and was hand-imported.

## Open questions for the owner

1. **Who may mark documents as purchased?** Recommended: anyone on the team; record who and when, and allow undo.
2. **Unit prices for the cost estimate.** Recommended: an editable setting (title price, plan price) shown as "estimate"; no price is fetched from Terrain.
3. **Scanned titles with no text.** Recommended: try built-in OCR on the local computer; if it fails, ask the user to type owner names. No outside OCR service.
4. **Should "Needs attention" Crown section/allotment references go into a separate list file for manual Terrain lookup?** Recommended: yes, include them in the "not included" CSV with their alternative references.
5. **Contact details privacy:** phone numbers and emails visible to everyone with app access, like owner names? Recommended: yes, same rule as owner names.
6. **Slide export format:** HTML only, or also PowerPoint/PDF? Recommended: PDF and PowerPoint, since slides go to managers.
7. **Change-request box:** keep it in the rewrite? Recommended: yes, as a simple shared list reviewed by the owner.
8. **Research status values:** the old app only used "To research". Recommended: To research / Contacted / In discussion / Not interested / Done.
