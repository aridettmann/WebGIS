"""NSW property tiles for AOIs: one feature per property of the land index (land-nsw.sqlite), so the map and the AOI
editor click, hover and highlight exactly what the server will save.

    python tools/build_nsw_property_tiles.py                 # -> <tiles>/nsw/nsw-properties.pmtiles (new file)

Each feature carries `prop_pfi` (nsw-p<propid> or nsw-<lot>, the same id the editor saves), `propnum` (the NSW text),
`tenure` (property type, or Lot), `flag` (tools/nsw_land.py: '' private, reserve, crown, protected, other; a
`reserve` cannot be chosen for an AOI), `area_ha`, `area_band` (Victoria's size bands), `lots` and a whole-number `_id`
(feature id for hover, as Victoria's `properties` layer). Low zooms keep only larger properties, simplified, as
Victoria's and Queensland's layers do.

The index is only read. The tiles are built with tools/build_tiles.py's own steps into a work folder, then copied into
the NSW tiles folder under a NEW name; an existing file is never replaced without --force (the running app's files
are never touched). Afterwards, put the printed `bounds` and `fileBytes` into the `properties` entry of
catalog/nsw/layers.json (docs/dev/nsw-aois.md). Runs under QGIS's Python (GDAL `osgeo` and ogr2ogr). No network.
Preliminary prospecting information only.
"""
import argparse
import json
import shutil
import sqlite3
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from qgis_python import ensure_osgeo  # noqa: E402
import nsw_land  # noqa: E402

DATA = Path(r"C:\Users\ari.dettmann_bec\code\web-gis-data")
QGIS = Path(r"C:\Program Files\QGIS 3.44.10")
LAYER_ID = "nsw-properties"
FIELDS = ["prop_pfi", "propnum", "tenure", "flag", "area_ha", "area_band", "lots"]
BAND_FIELDS = ["prop_pfi", "flag", "area_ha", "area_band"]


def layer_entry(gpkg):
    """The tools/build_tiles.py layer entry (source = the GeoPackage written from the index)."""
    return {
        "id": LAYER_ID,
        # The tile layer is called "properties", like Victoria's and Queensland's, so the editor treats all the same.
        "tile_layer": "properties",
        "source": {"root": "work", "path": gpkg.name, "layer": "properties"},
        "minzoom": 5,
        "maxzoom": 14,
        "bands": [
            {"name": "z5", "minzoom": 5, "maxzoom": 7, "where": "area_ha >= 200", "fields": BAND_FIELDS, "simplify_m": 150},
            {"name": "z8", "minzoom": 8, "maxzoom": 9, "where": "area_ha >= 40", "fields": BAND_FIELDS, "simplify_m": 30},
            {"name": "z10", "minzoom": 10, "maxzoom": 11, "where": "area_ha >= 4", "fields": BAND_FIELDS, "simplify_m": 5},
        ],
        "max_tile_bytes": 1000000,
        "feature_ids": True,
        "catalog": {"name": "Property boundaries (NSW properties, for AOIs)"},
    }


def export_gpkg(index, gpkg):
    """The index's properties as a GeoPackage layer (EPSG:7844) with the tile fields."""
    from osgeo import ogr, osr
    ogr.UseExceptions()
    if gpkg.exists():
        gpkg.unlink()
    drv = ogr.GetDriverByName("GPKG")
    ds = drv.CreateDataSource(str(gpkg))
    srs = osr.SpatialReference()
    srs.ImportFromEPSG(7844)
    lyr = ds.CreateLayer("properties", srs, ogr.wkbMultiPolygon, ["SPATIAL_INDEX=NO"])
    for name, kind in (("prop_pfi", ogr.OFTString), ("propnum", ogr.OFTString), ("tenure", ogr.OFTString),
                       ("flag", ogr.OFTString), ("area_ha", ogr.OFTReal), ("area_band", ogr.OFTInteger),
                       ("lots", ogr.OFTInteger)):
        lyr.CreateField(ogr.FieldDefn(name, kind))
    defn = lyr.GetLayerDefn()
    src = sqlite3.connect(f"file:{index}?mode=ro", uri=True)
    started = time.time()
    n = 0
    ds.StartTransaction()
    for pfi, wkb, area_ha, propnum, tenure, flag, lots in src.execute(
            "SELECT pfi, wkb, area_ha, propnum, tenure, flag, lots FROM properties"):
        f = ogr.Feature(defn)
        g = ogr.CreateGeometryFromWkb(bytes(wkb))
        f.SetGeometry(ogr.ForceToMultiPolygon(g))
        f.SetField("prop_pfi", pfi)
        f.SetField("propnum", propnum)
        f.SetField("tenure", tenure)
        f.SetField("flag", flag or "")
        f.SetField("area_ha", round(area_ha, 2))
        f.SetField("area_band", nsw_land.area_band(area_ha))
        if lots is not None:
            f.SetField("lots", int(lots))
        lyr.CreateFeature(f)
        n += 1
        if n % 250000 == 0:
            ds.CommitTransaction()
            ds.StartTransaction()
            print(f"  exported {n:,} properties, {time.time() - started:.0f} s", flush=True)
    ds.CommitTransaction()
    ds = None
    src.close()
    print(f"  exported {n:,} properties to {gpkg} in {time.time() - started:.0f} s", flush=True)
    return n


def main(argv=None):
    ensure_osgeo()
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--index", default=str(DATA / "index" / "land-nsw.sqlite"))
    p.add_argument("--out", default=str(DATA / "tiles" / "nsw" / f"{LAYER_ID}.pmtiles"))
    p.add_argument("--work", default=str(DATA / "work" / "nsw-property-tiles"))
    p.add_argument("--gdal-bin", default=str(QGIS / "bin"))
    p.add_argument("--force", action="store_true", help="replace an existing output file")
    p.add_argument("--keep-work", action="store_true")
    a = p.parse_args(sys.argv[1:] if argv is None else argv)

    import build_tiles as bt
    out = Path(a.out)
    if out.exists() and not a.force:
        raise SystemExit(f"{out} exists. Use --force to replace it.")
    if not Path(a.index).exists():
        raise SystemExit(f"{a.index} does not exist: build it first with tools/build_nsw_land_index.py")
    work = Path(a.work)
    work.mkdir(parents=True, exist_ok=True)
    gpkg = work / "nsw-properties-source.gpkg"
    count = export_gpkg(Path(a.index), gpkg)
    stage = work / "out"
    stage.mkdir(exist_ok=True)
    gdal_bin = Path(a.gdal_bin)
    cfg = {"settings": {"gdal_bin": str(gdal_bin), "gdal_data": str(gdal_bin.parent / "apps" / "gdal" / "share" / "gdal"),
                        "proj_data": str(gdal_bin.parent / "share" / "proj"), "out_dir": str(stage),
                        "work_dir": str(work / "tiles-work"), "keep_work": a.keep_work, "roots": {"work": str(work)},
                        "default_max_tile_bytes": 500000}}
    layer = layer_entry(gpkg)
    record = bt.build_layer(cfg, layer, force=True)
    if not record or record.get("status") != "ok":
        raise SystemExit(f"tile build failed: {record and record.get('error')}")
    built = stage / f"{LAYER_ID}.pmtiles"
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_name(out.name + ".copying")
    shutil.copyfile(built, tmp)
    tmp.replace(out)
    stamp = json.loads(built.with_suffix(".build.json").read_text(encoding="utf-8"))
    stamp.update(features=count, source=str(a.index), built_by="tools/build_nsw_property_tiles.py")
    out.with_suffix(".build.json").write_text(json.dumps(stamp, indent=1), encoding="utf-8")
    if not a.keep_work:
        gpkg.unlink(missing_ok=True)
        shutil.rmtree(stage, ignore_errors=True)
    bounds = (stamp.get("stats") or {}).get("bounds")
    print(f"Wrote {out} ({out.stat().st_size / 1e6:.1f} MB, {count:,} properties)", flush=True)
    print(f"For catalog/nsw/layers.json `properties`: \"bounds\": {json.dumps(bounds)}, \"fileBytes\": {out.stat().st_size}", flush=True)


if __name__ == "__main__":
    main()
