# NSW AOIs: data, build commands and switching on (7 Dec 2026, branch `nsw-aois`)

Preliminary prospecting information only. NSW AOIs copy the Queensland AOI work (commits 2e9af6c..652b02a): the
server, editor, sections and rules are the same code, driven by `catalog/states.json`. New South Wales keeps
`"aois": false` until the owner switches it on.

## The NSW property model (recommended and used)

NSW publishes both a **Lot** layer (one polygon per lot, `lotidstring` such as `1//DP123456`) and a **Property** layer
(one polygon per Valuer General property: the lots of one valuation property dissolved together, `propid`). The Property
layer is the NSW equivalent of Vicmap Property, so an NSW AOI is built from whole properties, as in Victoria:

| | Property (used) | Lot (fallback, `--source lot`) |
|---|---|---|
| App id | `nsw-p<propid>` | `nsw-<lot>_<section>_<plan>` |
| Shown as property number | propid | 1//DP123456 |
| Groups lots | yes (`valnetlotcount` lots) | no |

The ids never clash with Victoria's (digits only) or Queensland's (lot on plan, no hyphen) and pass the server's id
pattern. Rules and flags: `tools/nsw_land.py`.

What is left out or not selectable:

- Roads, water features, easements and unidentified parcels are separate NSW layers, so they are never properties.
- National parks, state forests and unvalued Crown land (most Crown reserves) are **not in the Property layer** at all
  (the 3 Dec 2026 copy has no Crown, National Park or State Forest property types: 4,229,341 rows of type Property,
  5,727 Incomplete, 4 Other), so they cannot be chosen.
- A property flagged `reserve` cannot be chosen (as Queensland's reserves, owner 7 Dec 2026). With the Crown Reserves
  layer given (`--reserves`), a property at least half inside a Crown reserve is a reserve; without it, every Crown-type
  property is (none in this copy). **Gap:** a *valued* property that is a Crown reserve (for example a leased
  showground or a travelling stock reserve under a permit) is only caught with the Crown Reserves file, which is not on
  the laptop yet (see below).
- The editor's grey reserve look and the server's refusal of reserves come from branch `qld-aois-2`
  (`app/web/src/editor/reserves.ts`, server `layoutPieces.ts`); they key on `flag = 'reserve'` in any state, so they
  cover NSW once both branches are merged. `"reservesNotSelectable": true` is already set for NSW in states.json.
- Street addresses were removed from the Property download and are never read by the tools.

The 7 Dec build: 4,235,072 rows read; 1,436,982 were exact repeats of a superlot property's shape (NSW repeats a
superlot's whole outline once per lot) and were kept once; no property needed parts joined; 2,798,090 properties
(one per propid), 3,222 flagged `other` (Other/Incomplete types), none `reserve`, 77.2 million ha in all (NSW is
80.1 million ha; national parks, state forests and unvalued Crown land are the difference). By zone: 54: 21,505
properties, 55: 448,667, 56: 2,327,918 (Sydney and the coast).

Some NSW properties gather parcels far apart (one propid has 76 lots from 141.8 E to 153.1 E). A property wider or
taller than 0.25 degrees is split into local groups of parcels (parts within about 2 km of each other stay together),
each its own property `nsw-p<propid>-<n>` (shown as "propid (part n of m)"), so a click never pulls land from across the
state into an AOI: 904 properties became 3,602, giving **2,800,788 properties** in the index. Large single stations in
the west (up to about 270,000 ha) are unchanged. `--split-existing <index>` applies this to an index built before it.

**Overlapping properties (known limitation).** The NSW Property layer is not a clean partition: a lot can belong to more
than one valuation property, so properties overlap. In a small sample (8 Dec) 6 of 76 properties of 20 ha or more
overlapped another by more than 10%; near Birriwa (149.69 E, 32.23 S) one point lies in three: nsw-p3681978 (5,394 ha,
15 lots), nsw-p4605495 (4,064 ha, 1 lot) and nsw-p3334587 (9,001 ha, 69 lots, type Incomplete). A click picks the
property drawn on top, which may be the larger one; check the outline before adding, and click again to remove. The
saved AOI area is recalculated from the joined shape, so overlaps are not counted twice there. A later build could
prefer the smallest property, or leave out Incomplete properties that lie over others; owner to decide.

Each property is measured in the GDA2020 MGA zone of its middle (54 west of 144 E, 55 to 150 E, 56 east of that), and
each NSW AOI takes the zone of its own centre, stored as `crs` (as Queensland).

## Files on this laptop (all present 7 Dec 2026; nothing more is needed to switch on)

Inputs (copied from the home PC's T7 SSD, `web-gis-data/downloads/nsw/`):

| File | Size | From |
|---|---|---|
| `cadastre-properties-2026-12-03/12-property.gpkg` | 2.78 GB, 4,235,072 rows | NSW Land Parcel and Property Theme, Property: https://portal.spatial.nsw.gov.au/server/rest/services/NSW_Land_Parcel_Property_Theme/FeatureServer/12 (CC BY 4.0) |
| `cadastre-lots-2026-12-03/8-lot.gpkg` (fallback only) | 1.91 GB, 3,358,851 rows | same theme, Lot: .../FeatureServer/8 |
| `foi-building-points-2026-12-07/building-points-classsubtype5.gpkg` | 183 MB, 874,288 points (210,311 typed Dwelling) | NSW Features of Interest, GeneralCulturalPoint (classsubtype 5 = Building) |
| `tiles/nsw/building-cluster-centres-clip.pmtiles` (already in the NSW map) | 58 MB | Microsoft footprints + G-NAF candidates (tools/nsw/build_nsw_dwellings.py) |

Built from them (`web-gis-data/`):

| File | Size | Built by |
|---|---|---|
| `index/land-nsw.sqlite` | 1.40 GB, 2,800,788 properties (77.2 million ha), with the box index `properties_box` | `python tools/build_nsw_land_index.py` (about 21 min) |
| `index/dwellings-nsw.sqlite` | 44 MB, 374,944 candidates (311,480 from the map, 63,464 NSW mapped dwellings with no candidate within 150 m) | `python tools/build_nsw_dwelling_index.py` (about 15 min) |
| `tiles/nsw/nsw-properties.pmtiles` | 580 MB (580,116,315 bytes; 245,917 tiles, z5-14) | `python tools/build_nsw_property_tiles.py` (about 2 h 15 min on the laptop: 12 min export, the rest GDAL's PMTiles writer; needs ~5 GB free work space) |

Optional, to download later (not needed to switch on): the **Crown Reserves** layer, NSW Planning Portal
`https://mapprod3.environment.nsw.gov.au/arcgis/rest/services/ePlanning/Planning_Portal_Crown_Land/MapServer/312`
(polygons, GDA94 lon/lat; fields reserve_no, reserve_type, purpose, manager…; its size is not given by the metadata).
Save it as a GeoPackage under `downloads/nsw/crown-reserves-<date>/` and rebuild with `--reserves`.

## Commands (QGIS Python is picked up automatically; no network)

From the repository root:

```
python tools/build_nsw_land_index.py                     # -> index/land-nsw.sqlite (never replaced without --force)
python tools/build_nsw_land_index.py --reserves <downloads/nsw/crown-reserves-.../crown-reserves.gpkg> --force
python tools/build_nsw_land_index.py --source lot --input <downloads/nsw/cadastre-lots-2026-12-03/8-lot.gpkg> --out <scratch>/land-nsw-lots.sqlite
python tools/build_nsw_dwelling_index.py                 # -> index/dwellings-nsw.sqlite
python tools/build_nsw_property_tiles.py                 # -> tiles/nsw/nsw-properties.pmtiles; prints bounds and fileBytes
```

After the tiles: put the printed `bounds` and `fileBytes` into the `properties` entry of `catalog/nsw/layers.json`
(done for the 7 Dec build).

Tests: `python tools/qgis_python.py -m unittest tools.tests.test_nsw_land_index tools.tests.test_nsw_dwelling_index`,
`npx vitest run app/server/test/nswAois.test.ts app/web/src/test/nswAois.test.ts app/web/src/test/statesNsw.test.ts`.

## Switching NSW AOIs on

1. The three built files above are in `web-gis-data/index/` and `web-gis-data/tiles/nsw/` (the server finds
   `land-nsw.sqlite` and `dwellings-nsw.sqlite` beside Victoria's indexes; no config change).
2. In `catalog/states.json`, New South Wales: `"aois": false` -> `"aois": true` (and drop `aoisReady`; update the
   `blurb`, which still says AOIs are coming). The web app reads states.json when it is built, so rebuild
   (`npm run build`) and restart the server. The server reads states.json on every request.
3. The test `app/web/src/test/nswAois.test.ts` expects `aois` false; change that line when switching on.

What NSW AOIs offer then (as Queensland): Layout, Dwellings, Wind (manual direction or a CSV rose), Turbines, Available
land and Next steps; the rest greyed "Not available for New South Wales yet". The land rules that need Victorian data
start and stay off; houses use Victoria's setbacks (provisional, owner to confirm).

## Browser check (8 Dec 2026, scratch store, port 8875)

With NSW switched on in a scratch catalogue copy (the committed catalogue keeps `"aois": false`): the NSW property
layer draws statewide; "Create AOI" opens the editor with "Grey dashed lots are reserves: they cannot be part of an AOI";
three farms between Birriwa and Merotherie (Central-West Orana) were clicked in, 2,871 ha, 14 houses inside and 96
nearby, and saved as an NSW AOI in EPSG:7855. The Dwellings section counts them and says "Victorian setbacks used for
New South Wales for now (owner to confirm)"; the Victoria-only sections are greyed. Screenshots in
`docs/dev/nsw-aois-2026-12-08/`.

## Shared files this branch touches

`catalog/states.json` (NSW entry only), `catalog/nsw/layers.json` (`properties` entry only),
`app/web/src/test/statesNsw.test.ts` (one expectation), `app/web/src/state/states.ts` (optional `victorianValuesOk`), `app/web/src/dwellings/DwellingsSection.tsx` (the setbacks note says "owner OK" only where the owner has OK'd it; Queensland's entry in `catalog/states.json` gets `"victorianValuesOk": "7 Dec 2026"`). Everything else is new: `tools/nsw_land.py`,
`tools/build_nsw_land_index.py`, `tools/build_nsw_property_tiles.py`, `tools/build_nsw_dwelling_index.py`, their tests,
`app/server/test/nswAois.test.ts`, `app/web/src/test/nswAois.test.ts` and this note.
