# tools/ — offline data preparation (Python + GDAL)

These scripts turn the existing GIS data into the files the web app reads. They
run on a developer's computer, never inside the app. They only **read** the
source data (OneDrive folders); they write to `web-gis-data\` (outside the repo
and outside OneDrive) and to `catalog/` and `docs/data/` in this repo (`docs/data/` is kept on this computer only and not in git: it holds AOI details).

Requirements: Python 3 (standard library only) and the GDAL command-line tools
shipped with QGIS (`C:\Program Files\QGIS 3.44.10\bin`). Paths are settings in
`tiles.config.json`, not code. No network access, nothing to install.

| Script | What it does |
|---|---|
| `build_tiles.py` | Builds one `.pmtiles` vector-tile file per layer into `web-gis-data\tiles\`, logs to `build-log.json`, then rewrites `catalog/layers.json`. |
| `tiles.config.json` | The layer list: source file, SQL that picks/renames fields, zoom range, low-zoom "bands", and the catalogue entry (name, group, colours, identify fields). |
| `_old_tree_and_colours_once.py` | One-off: put layers into the old v6.12 tree and copy the old colours (kept for the record). |
| `download_vicmap_property.py` | Downloads the full Vicmap Property layer (owner approval needed; see below). |
| `_add_layers_once.py` | One-off helper that added the second batch of layers to the config (kept for the record). |
| `inventory_sources.py` | Opens every source layer the old app used and writes `docs/data/layer-inventory.json` and `layer-inventory-table.md`. |
| `build_land_index.py` | Builds the land index `web-gis-data\index\land.sqlite` (property PFI → geometry) the server and the AOI migration read. |
| `migrate_aois.py` | Copies the old v6.12 saved AOIs into the new AOI store (`<sharedDataDir>\aois`) and writes `docs/data/aoi-migration-report.md`. Helpers: `aoi_migration_core.py` (no GDAL), `aoi_migration_geom.py` (GDAL). |
| `build_land_rules_index.py` | Builds `web-gis-data\index\land-rules.sqlite`: the source shapes of the land rules (wetlands, watercourses, transmission lines, roads, airport centres, published Brolga areas), cut at 0.05° cells, served by `GET /api/land-rules/:key`. About 90 s; `--force` to replace. |
| `build_telecom_buffer.py` | Turns the ACMA distance-to-telecom-line raster (389) into polygons of the cells closer than 200 m (as the old map showed it): `web-gis-data\derived\telecom-buffer-200m.gpkg` (layers `features` for the tiles, `pieces` for reading by box). About 15 s; never replaces a file. Then `python tools/build_tiles.py telecom-buffer`. |
| `aoi_migration_turbines.py` | Used by `migrate_aois.py`: old turbines, no-go shapes, turbine settings and constraints -> `turbines`, `keepOuts`, `settings.turbine / wind / rules`. |
| `qgis_python.py` | Runs a script or command under QGIS's bundled Python, which has GDAL's `osgeo` bindings. |

## Land index and AOI migration

Contract: `docs/aoi-model.md`. Both tools need GDAL's Python bindings (`osgeo`), which only
QGIS's own Python has; start them with the normal `python` and they re-start themselves
under `C:\Program Files\QGIS 3.44.10\bin\python.exe` (folder from `settings.gdal_bin`).
Default paths come from `webgis.config.json`. No network access; sources are only read.

**1. Land index first** (the migration checks PFIs against it). Interim build from the
≥10 ha property file (the `properties` entry of `tiles.config.json`), ~2 minutes:

```
python tools/build_land_index.py --version interim-10ha-2026-11-19
```

Rebuild later from the full Vicmap Property download (replaces the file only with `--force`;
it is written to `land.sqlite.building` and renamed when complete):

```
python tools/build_land_index.py --force --version vicmap-property-<date> ^
    --source C:\Users\ari.dettmann_bec\code\web-gis-data\downloads\vicmap-property\vicmap-property.gpkg ^
    --layer properties --pfi-field prop_pfi --propnum-field prop_propnum --lga-field prop_lga_code
```

Table `properties(pfi, wkb, area_ha, propnum, lga, minx, miny, maxx, maxy)`: ISO WKB in
lon/lat (EPSG:7844), area in EPSG:7855, bbox in lon/lat. Rows sharing a PFI are merged.
`meta` holds `properties_version`, source, field and counts.

**2. Copy the old store** (never open the live file; the old app may be running):

```
copy "...\Local_GIS_Workspace_2026-11-04_v6_12\User projects\projects.sqlite*"  web-gis-data\work\migration\
copy "...\User projects\AOI archive\archive.sqlite*"                          web-gis-data\work\migration\archive\
```

**3. Migrate:**

```
python tools/migrate_aois.py --dry-run --report <scratch>.md   # convert and report only
python tools/migrate_aois.py                                   # refuses if the store already has AOIs
python tools/migrate_aois.py --force                           # re-run: replaces only migrated AOIs untouched by the new app
```

What it does (details and per-AOI results in the migration report, kept locally and not in git):
- groups old projects as the v6.12 overview did (`source.family`, then the exact AOI number in
  the name, so AOI 7 never joins AOI 70); every old layout becomes a variation;
- one version per change of a layout's land or gap/setback settings (old history revisions),
  the latest equal to the latest saved state; the raw old payloads go to `<aoi>\legacy\`;
- pieces: `property` (PFI in the index and same shape), else `shape`/`legacy-property`;
  drawn inputs `shape`/`drawn`; old "Other AOI land" inputs and any boundary land not
  explained by pieces or recorded gap bridges `shape`/`legacy-residual`;
- `derived.boundary` is the old saved boundary (made valid only if invalid), `by: migrated-legacy`;
- colour = the colour v6.12 computed for the AOI; old archived AOIs and empty ones → abandoned
  (whole AOI) or binned (one variation);
- `--force` never touches an AOI that has no `legacy` marker or has a version not written by
  the migration; folders are written to a staging folder and swapped in when complete;
- after writing it re-reads the store and checks every file parses, boundaries and shapes are
  valid, ids unique, and each latest version's area equals the old saved area.

Personal data (owner names, titles) is only in the store's `legacy\` payloads, outside git;
the report and console output hold names of AOIs, ids, areas and PFIs only.

**Tests** (made-up payloads):

```
python -m unittest discover -s tools/tests                      # pure logic (geometry tests skipped)
python tools/qgis_python.py -m unittest discover -s tools/tests # everything, incl. geometry
```

## Building tiles

```
python tools/build_tiles.py --list                    # status of every layer
python tools/build_tiles.py                           # build everything that is out of date
python tools/build_tiles.py properties rez-2026       # just these
python tools/build_tiles.py --force parcels           # rebuild even if up to date
python tools/build_tiles.py --bbox=142.0,-38.3,142.4,-38.0 --suffix=-test parcels   # quick test window
python tools/build_tiles.py --catalog                 # only rewrite catalog/layers.json
```

Note: write `--suffix=-test` with the `=` (a value starting with `-` is otherwise read as an option).

A layer is **skipped** when its `.pmtiles` exists, is newer than its source file
and was built from the same config entry (hash kept in `<id>.build.json`).
Several `build_tiles.py` processes may run at once (e.g. a slow layer in its own
window); the log file is protected by a lock file.

### How one layer is built

1. **prep** — `ogr2ogr` copies the source into `web-gis-data\work\<id>\work.gpkg`,
   reprojected to EPSG:3857, using the layer's `sql` (only the fields the app
   needs; computed fields such as `area_ha`, `area_band` or a planning `family`).
   `{table}` in the SQL is replaced by the source layer name. GeoPackage sources
   use their own SQL (fast, with SpatiaLite functions such as `ST_Area`);
   shapefiles / KML / GeoJSON use GDAL's SQLite dialect.
2. **bands** (optional) — lighter copies for state-wide zooms, e.g.
   `{"name": "z5", "minzoom": 5, "maxzoom": 7, "where": "area_ha >= 200", "fields": [...], "simplify_m": 150}`.
   The full-detail data is used from the zoom after the last band. A band `"sql"` (reading the
   work table `{table}`, EPSG:3857 metres) replaces `where` / `fields`, e.g. native vegetation's
   z10 band thickens patches under about 0.12 ha by 8 m so they keep a shape in the tile grid
   instead of vanishing (`simplify_m` still applies).
3. **tiles** — one `ogr2ogr -f PMTiles` call writes all bands into **one tile
   layer named after the layer id** (that is the `sourceLayer` in the catalogue),
   each band on its own zoom range. `max_tile_bytes` (default 500 KB) makes GDAL
   drop/simplify features in any tile that is still too big.
4. **check** — the script reads the PMTiles header and tile directories and logs
   zoom range, tile count and the largest tile per zoom.

### Rebuilding to a new file name

`"file": "native-vegetation-all"` in a layer entry names its tile file (default: the layer id), so a
rebuild lands next to the old file instead of replacing it; the catalogue points at the new file
and the old one stays as a backup. A `"reader": {"sql": ...}` keeps the server's reference copies
(AOI area sums, `tools/build_reference_copies.py`) on the plain shapes when the tile SQL alters them.

### Merging several files into one layer

`"extra_sources": [{"root": "local", "path": "layer-0404.gpkg", "layer": "features", "tag": "25 m"}]`
appends more files into the same tile layer, using the same `sql`. `{tag}` in the SQL is
replaced by each source's `tag`, so a field can record where each row came from. Used for
the VBA 25 m / 100 m record pairs.

### The catalogue

`catalog/layers.json` is generated (do not edit by hand): one entry per config layer that
has a `catalog` block, plus the `planned` list (rasters and layers with no source yet),
with `"built": false` until the `.pmtiles` exists. Zoom range and bounds of built layers
are read from the file; every other key of the `catalog` block is copied through.
Groups (`groups` in the config) form a tree with `parent`; each layer's `catalog.group` and
`catalog.order` place it, and child groups and layers share one `order` within a parent.
The tree and colours copy the old web GIS v6.12 (see `_old_tree_and_colours_once.py` for
the exact sources); `colorSource` says whether a colour is old (`old-v6.12`) or `new`.
`sourceLayer` is the layer id (or `tile_layer` when set). The contract is in
`docs/architecture.md`.

Note: a build process keeps the code and config it started with. If the catalogue format
changes while an old build is running, start new builds with `--no-catalog` and run
`--catalog` once the old process has ended.

### Full all-sizes property layer (not on disk yet — needs owner approval to download)

`properties.pmtiles` is currently built from the owner's subset (private, >= 10 ha, inside a
REZ or within 50 km of transmission; 141,859 properties), shown as "Property boundaries
(10 ha and larger, interim)". To build the full layer keep the id `properties` (the app does
not change) and either:

1. **Vicmap Property — property polygons** (preferred). DataVic dataset "Vicmap Property"
   (https://discover.data.vic.gov.au/dataset/vicmap-property, or order through
   https://datashare.maps.vic.gov.au — "Vicmap Property", layer `V_PROPERTY_MP` /
   `PROPERTY_VIEW`). Ask for GeoPackage (or File Geodatabase / Shapefile), GDA2020
   (EPSG:7844 or MGA zone 55 EPSG:7855), whole of state. Expect ~3.5 M polygons, a few GB.
   Fields needed: `prop_pfi` (property PFI), `prop_propnum`, `prop_lga_code`,
   `prop_property_type`, `prop_status`, `prop_multi_assessment`; address fields if
   offered (`ezi_address` / locality). Area is computed in the build (`ST_Area` in MGA55).
2. **Parcel–property join table** (aspatial) — "Vicmap Property – parcel and property join
   table" (https://discover.data.vic.gov.au/dataset/vicmap-property-parcel-and-property-join-table,
   WFS type `open-data-platform:parcel_property`), CSV or GeoPackage, fields `parcel_pfi`,
   `property_pfi` (+ `parcel_spi` if present). The build would join it to the local parcels
   (`layer-0465.gpkg`, already here) and dissolve by `property_pfi`, which also gives each
   property its list of SPIs. Dissolving 4.3 M parcels takes much longer than option 1.

Then: save the file outside OneDrive or in a new folder, add a root for it in
`settings.roots`, point `properties.source` at it, replace `sql` with the same field list
(`prop_pfi … ROUND(ST_Area(geom)/10000.0, 2) AS area_ha, CASE … END AS area_band`), add a
band `{"name": "z11", "minzoom": 11, "maxzoom": 11, "where": "area_ha >= 4", ...}` so
properties under 4 ha only appear from zoom 12, rename the catalogue entry to
"Property boundaries", and run `python tools/build_tiles.py --force properties`
(expect 1.5–2 hours, like parcels).

### Adding a layer

Copy an entry in `tiles.config.json`, change `id` (kebab-case, stable — the app
uses it), `source` (`root` is one of `settings.roots`), `sql`, zooms and the
`catalog` block, then run `python tools/build_tiles.py <id>`. Check the result
with `ogrinfo -so <file>.pmtiles` and look at `max_tile_bytes` in the log.

Tips for choosing zooms (Victoria is about z5–6 for the whole state):
- small reference layers (REZ, stations, projects): z4–13;
- state-wide polygons with many features: add bands that keep only big features
  and simplify (`simplify_m` is in web-mercator metres, about 1.27 × ground metres here);
- dense cadastral data (parcels): start at z11, full detail from z13;
- maxzoom 13–14 is enough: MapLibre over-zooms the last level, and at z14 the
  tile grid is about 0.5 m.

## Environment notes

- GDAL needs `GDAL_DATA` and `PROJ_DATA`; the script sets them from the config.
  Do not put QGIS's `bin` folder first on `PATH` in a shell where you then run
  `python` — QGIS ships its own `python.exe` which will shadow yours.
- The PMTiles writer stages tiles in a temporary MBTiles/SQLite file next to the
  output (`<id>.pmtiles.tmp.tmp.mbtiles*`) and in `CPL_TMPDIR` (= `work_dir`).
  These can be large for parcels (several GB) and are removed when finished.
- GDAL cannot write raster PMTiles; the wind rasters need a separate step
  (see `docs/data/layer-inventory.md`).

## Build times measured (19 Nov 2026, 12-core laptop)

| Layer | Features | Time | Output |
|---|---|---|---|
| parcels (z11-14) | 4.31 M | 104 min (prep ~1 min, tiles ~103 min) | 445 MB, largest tile 507 KB |
| planning-scheme-boundaries | 83 | 66 s | 4.4 MB |
| transmission-lines, energy-projects, wind-turbines, REZ, stations | < 6 k | 3-40 s each | < 5 MB each |

The slow part is GDAL's PMTiles/MVT writer, which is single-threaded while it cuts
features into tiles. Run very large layers in their own process (at most two ogr2ogr
at once on a 16 GB laptop), cap maxzoom at 13 where 1 m precision is enough, and use
low-zoom bands with `where` + `simplify_m`. tippecanoe would be roughly 10x faster
but is not installed.
