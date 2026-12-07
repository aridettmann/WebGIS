"""Queensland "Rural properties" map layer (named farms and stations): GeoPackage and PMTiles from the download.

    python tools/build_qld_rural_property_tiles.py           # -> <tiles>/qld/qld-rural-properties.pmtiles (new file)
    python tools/build_qld_rural_property_tiles.py --gpkg-only

1. The gzipped GeoJSON pages of tools/download_qld_rural_properties.py (raw/) are joined into one GeoPackage beside
   them, rural-properties.gpkg (layer rural_properties, EPSG:7844, every source field, dates as YYYY-MM-DD, plus
   area_ha). An existing GeoPackage is kept (delete it to redo it).
2. The tiles are built with tools/build_tiles.py's own steps from the "qld-rural-properties" entry of
   tools/tiles.config.json (states.qld), into a work folder, then copied into the Queensland tiles folder under a NEW
   name; an existing file is never replaced without --force (the running app's files are never touched).

Display only: the layer is not used by AOI rules or the land index. Runs under QGIS's Python (GDAL `osgeo` and
ogr2ogr). No network. Preliminary prospecting information only.
"""
import argparse
import datetime as dt
import gzip
import json
import shutil
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from qgis_python import ensure_osgeo  # noqa: E402

HERE = Path(__file__).resolve().parent
DATA = Path(r"C:\Users\ari.dettmann_bec\code\web-gis-data")
QGIS = Path(r"C:\Program Files\QGIS 3.44.10")
LAYER_ID = "qld-rural-properties"
DOWNLOAD = DATA / "downloads" / "qld" / "rural-properties-2026-12-07"

# Source field -> (GeoPackage field, kind). Dates arrive as epoch milliseconds.
FIELDS = [
    ("name", "name", "str"), ("additional_names", "additional_names", "str"),
    ("add_names_source", "add_names_source", "str"), ("feature_type", "feature_type", "str"),
    ("attribute_source", "attribute_source", "str"), ("attribute_date", "attribute_date", "date"),
    ("feature_source", "feature_source", "str"), ("feature_date", "feature_date", "date"),
    ("local_government", "local_government", "str"), ("property_code", "property_code", "int"),
    ("pfi", "pfi", "str"), ("ufi", "ufi", "str"), ("dimension_m2", "dimension_m2", "real"),
    ("upper_scale", "upper_scale", "int"), ("text_note", "text_note", "str"),
    ("add_information", "add_information", "str"), ("objectid", "src_objectid", "int"),
]


def iso_date(ms):
    if ms is None:
        return None
    return (dt.datetime(1970, 1, 1) + dt.timedelta(milliseconds=ms)).date().isoformat()


def clean(v):
    """Blank strings and whitespace become null."""
    if isinstance(v, str):
        v = v.strip()
        return v or None
    return v


def write_gpkg(raw, gpkg):
    """All pages -> one GeoPackage layer. Returns the feature count."""
    from osgeo import ogr, osr
    ogr.UseExceptions()
    kinds = {"str": ogr.OFTString, "date": ogr.OFTString, "int": ogr.OFTInteger64, "real": ogr.OFTReal}
    tmp = gpkg.with_name(gpkg.name + ".tmp")
    if tmp.exists():
        tmp.unlink()
    ds = ogr.GetDriverByName("GPKG").CreateDataSource(str(tmp))
    srs = osr.SpatialReference()
    srs.ImportFromEPSG(7844)
    lyr = ds.CreateLayer("rural_properties", srs, ogr.wkbMultiPolygon, ["GEOMETRY_NAME=geom", "FID=fid"])
    for _, out, kind in FIELDS:
        lyr.CreateField(ogr.FieldDefn(out, kinds[kind]))
    lyr.CreateField(ogr.FieldDefn("area_ha", ogr.OFTReal))
    defn = lyr.GetLayerDefn()
    n = 0
    ds.StartTransaction()
    for page in sorted(raw.glob("page-*.geojson.gz")):
        fc = json.loads(gzip.decompress(page.read_bytes()))
        for feat in fc["features"]:
            p = feat["properties"]
            f = ogr.Feature(defn)
            for src, out, kind in FIELDS:
                v = clean(p.get(src))
                if kind == "date":
                    v = iso_date(v)
                if v is not None:
                    f.SetField(out, v)
            if p.get("dimension_m2") is not None:
                f.SetField("area_ha", round(p["dimension_m2"] / 10000.0, 1))
            if feat.get("geometry"):
                g = ogr.CreateGeometryFromJson(json.dumps(feat["geometry"]))
                f.SetGeometry(ogr.ForceToMultiPolygon(g))
            lyr.CreateFeature(f)
            n += 1
    ds.CommitTransaction()
    ds = None
    tmp.replace(gpkg)
    print(f"  wrote {n:,} rural properties to {gpkg}", flush=True)
    return n


def config_entry():
    cfg = json.loads((HERE / "tiles.config.json").read_text(encoding="utf-8"))
    for layer in cfg["states"]["qld"]["layers"]:
        if layer.get("id") == LAYER_ID:
            return layer
    raise SystemExit(f"no {LAYER_ID} entry in tools/tiles.config.json (states.qld)")


def main(argv=None):
    ensure_osgeo()
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--download", default=str(DOWNLOAD))
    p.add_argument("--out", default=str(DATA / "tiles" / "qld" / f"{LAYER_ID}.pmtiles"))
    p.add_argument("--work", default=str(DATA / "work" / "qld-rural-property-tiles"))
    p.add_argument("--gdal-bin", default=str(QGIS / "bin"))
    p.add_argument("--gpkg-only", action="store_true")
    p.add_argument("--force", action="store_true", help="replace an existing output file")
    p.add_argument("--keep-work", action="store_true")
    a = p.parse_args(sys.argv[1:] if argv is None else argv)

    download = Path(a.download)
    gpkg = download / "rural-properties.gpkg"
    count = None
    if not gpkg.exists():
        count = write_gpkg(download / "raw", gpkg)
    if a.gpkg_only:
        return

    import build_tiles as bt
    out = Path(a.out)
    if out.exists() and not a.force:
        raise SystemExit(f"{out} exists. Use --force to replace it.")
    work = Path(a.work)
    work.mkdir(parents=True, exist_ok=True)
    stage = work / "out"
    stage.mkdir(exist_ok=True)
    gdal_bin = Path(a.gdal_bin)
    cfg = {"settings": {"gdal_bin": str(gdal_bin), "gdal_data": str(gdal_bin.parent / "apps" / "gdal" / "share" / "gdal"),
                        "proj_data": str(gdal_bin.parent / "share" / "proj"), "out_dir": str(stage),
                        "work_dir": str(work / "tiles-work"), "keep_work": a.keep_work,
                        "roots": {"qld_downloads": str(download.parent.parent)},
                        "default_max_tile_bytes": 500000}}
    layer = dict(config_entry())
    layer.pop("file", None)  # the stage file is named after the id; the copy below gets the catalogue's name
    record = bt.build_layer(cfg, layer, force=True)
    if not record or record.get("status") != "ok":
        raise SystemExit(f"tile build failed: {record and record.get('error')}")
    built = stage / f"{LAYER_ID}.pmtiles"
    tmp = out.with_name(out.name + ".copying")
    shutil.copyfile(built, tmp)
    tmp.replace(out)
    stamp = json.loads(built.with_suffix(".build.json").read_text(encoding="utf-8"))
    stamp.update(source=str(gpkg), built_by="tools/build_qld_rural_property_tiles.py")
    if count is not None:
        stamp["features"] = count
    out.with_suffix(".build.json").write_text(json.dumps(stamp, indent=1), encoding="utf-8")
    if not a.keep_work:
        shutil.rmtree(stage, ignore_errors=True)
        shutil.rmtree(work / "tiles-work", ignore_errors=True)
    print(f"Wrote {out} ({out.stat().st_size / 1e6:.1f} MB)", flush=True)


if __name__ == "__main__":
    main()
