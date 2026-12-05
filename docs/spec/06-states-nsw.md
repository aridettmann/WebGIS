# New South Wales: home map (3 Dec 2026)

Owner approval: NSW added as a state in the states framework (`docs/spec/06-states.md`), built on the home PC from
the local downloads in `E:\WebGIS-data\downloads` (no new downloads). Preliminary prospecting information only.

## What it is

- `catalog/states.json`, block `nsw`: home map only, like Queensland (no AOIs, no sections, no address search).
  Box 140.95-153.7 E, 37.55-28.1 S; clip box 140.9-153.7 E, 37.6-28.0 S (Lord Howe Island left out).
  `defaultCrs` EPSG:7855 is a placeholder: NSW spans MGA zones 54, 55 and 56, and AOIs will take the zone of their
  own centre (per-AOI MGA work, branch `states-mga`).
- Catalogue `catalog/nsw/layers.json`, glossary `catalog/nsw/glossary.json`, tiles in `<tilesDir>/nsw/`.
- Layers are the `states.nsw` block of `tools/tiles.config.json`. Most are state-only entries (their own source,
  root `downloads` = the downloads folder, or `derived` = GeoPackages made by `tools/nsw/prepare_nsw_sources.py`);
  a few reuse a Victorian entry's style (`"from"`) with an NSW source (transmission lines, substations, Ramsar,
  dwelling candidates and their buffers, easements' colours). Victoria's own entries are untouched.

## Building it (home PC)

```bash
# once: GDAL command shims (QGIS 3.32's GDAL 3.7 cannot write PMTiles; pyogrio's GDAL 3.12 can)
python tools/gdal_cli.py --make-launchers E:/WebGIS-data/webgis-local-nsw/gdal-bin
# this computer's paths: tools/tiles.settings.local.json (not in git), laid over "settings" of tiles.config.json:
#   gdal_bin (the launchers), gdal_data / proj_data (pyogrio's), out_dir E:/WebGIS-data/tiles,
#   work_dir, roots.downloads E:/WebGIS-data/downloads, roots.derived E:/WebGIS-data/webgis-local-nsw/derived
python tools/nsw/prepare_nsw_sources.py          # zipped / multi-file downloads -> one GeoPackage per layer
python tools/nsw/build_nsw_dwellings.py          # Microsoft footprints + G-NAF -> dwelling candidates
python tools/build_tiles.py --state nsw          # tiles + catalog/nsw/layers.json
python tools/nsw/make_glossary_records.py        # NSW glossary records from each download's source.json
WEBGIS_QGIS_BIN="C:\Program Files\QGIS 3.32.3\bin" python tools/build_glossary.py --state nsw
```

Python: `E:\WebGIS-data\.venv` (geopandas, pyogrio, shapely, pyproj). `build_glossary.py` needs GDAL's `osgeo`
bindings and re-starts itself under QGIS's Python (`WEBGIS_QGIS_BIN` names the QGIS 3.32 folder on the home PC).
Every output is written beside the old one first and never replaces it silently (`--replace` keeps
`<name>.previous.gpkg`).

## Dwelling candidates

As the earlier NSW build (branch `nsw-fork`), with G-NAF instead of NSW AddressPoint: Microsoft Global ML Building
Footprints (ODbL 1.0) >= 50 m2 inside NSW (the union of the LALC areas), grouped where within 150 m; plus G-NAF
current NSW places (default geocodes, one point per place) with no footprint within 250 m ("address only"). Maths in
EPSG:8058 (GDA2020 NSW Lambert). No street address text is written. Candidates, not checked dwellings: the address-only
ones are often empty lots.

## Not built, and why

- Property boundaries / cadastre lots: not downloaded (only easements and road corridors are). Needs approval.
- Airports and runways: the earlier build's source (NSW FOI Transport Facilities) is not in the downloads.
- Native Vegetation Regulatory Map: downloaded, but a 5 m raster; the raster tile step is not written yet.
- SVTM plant community types (extant and pre-clearing): 5 m rasters of 4-5 GB; not built.
- LEP zoning, heritage, NPWS estate, state forests, BioNet birds and bats, BSAL service layer, mining titles,
  bushfire and flood overlays, crown land, TSRs, LGAs, watercourses, DEM / ground slope: in the earlier NSW build but
  not in the home PC's downloads (downloads need the owner's approval). The DEM-H tiles are downloaded
  (`nsw/ga-dem-h-1sec`) but `build_terrain.py` has not been run for NSW.
- Global Wind Atlas: never (its terms forbid automatic access).

## Cut at the state border, and the State border line (3 Dec 2026, owner's request)

- Every NSW layer is cut at the real NSW border, not just the box: the `nsw` block's `clip_polygon` names the ABS
  ASGS 2021 States and Territories file (`national/abs-state-boundaries-2021-2026-12-03/0-ste.gpkg`, CC BY 4.0) and
  NSW's code (1). `tools/state_clip.py` makes the mask once (the NSW box minus Victoria, Queensland, South Australia,
  the ACT and Jervis Bay; the coast and sea are kept so estuaries and sea claims stay) and `build_tiles.py` passes
  it to ogr2ogr `-clipdst` after the box prefilter. Points outside are dropped; lines and polygons are cut. No buffer.
  Along the Murray the ABS border follows the river's south bank, so the river is on the NSW side.
- The rebuild went to new tile names (`file_suffix` "-clip"); the earlier box-clipped tiles are still in the tiles
  folder as they were.
- "State border" (top of the layer list, on at the start). Changed on 5 Dec 2026 (owner): it is now New South Wales's
  own outline only, coast and land borders (it used to carry every land border in Australia, so it ran on between
  Queensland and SA and between Victoria and SA), made the same way and drawn the same way in all three states; see
  "State border: each state's own outline" in `06-states.md`.
- No NSW rasters are built yet, so none needed masking (NVR and SVTM remain planned).
