"""NSW dwelling index (tools/build_nsw_dwelling_index.py) from tiny hand-made GeoPackages: the map's candidates keep
their ids, NSW mapped dwellings near them are counted, and those far from every candidate are added. Needs GDAL's
osgeo (python tools/qgis_python.py -m unittest tools.tests.test_nsw_dwelling_index). Made-up points only."""
import importlib.util
import json
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path

TOOLS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(TOOLS))

HAVE_OSGEO = importlib.util.find_spec("osgeo") is not None


def points_gpkg(path, epsg, fields, rows):
    from osgeo import ogr, osr
    ogr.UseExceptions()
    ds = ogr.GetDriverByName("GPKG").CreateDataSource(str(path))
    srs = osr.SpatialReference()
    srs.ImportFromEPSG(epsg)
    lyr = ds.CreateLayer("points", srs, ogr.wkbPoint)
    for name, kind in fields:
        lyr.CreateField(ogr.FieldDefn(name, kind))
    for (x, y), values in rows:
        f = ogr.Feature(lyr.GetLayerDefn())
        g = ogr.Geometry(ogr.wkbPoint)
        g.AddPoint_2D(x, y)
        f.SetGeometry(g)
        for k, v in values.items():
            f.SetField(k, v)
        lyr.CreateFeature(f)
    ds = None


@unittest.skipUnless(HAVE_OSGEO, "needs GDAL osgeo")
class BuildTest(unittest.TestCase):
    def test_candidates_and_mapped_dwellings(self):
        from osgeo import ogr
        import build_nsw_dwelling_index as b
        with tempfile.TemporaryDirectory() as tmp:
            cands = Path(tmp) / "cands.gpkg"
            foi = Path(tmp) / "foi.gpkg"
            # Near Yass: two candidates (one repeated, as in two tiles) and three mapped points: one 60 m from NSWB1,
            # one 2 km from everything (added), one typed Undefined (ignored).
            points_gpkg(cands, 4326, [("cluster_id", ogr.OFTString), ("source", ogr.OFTString), ("count_150m", ogr.OFTInteger), ("max_span_m", ogr.OFTReal)], [
                ((149.0, -34.8), {"cluster_id": "NSWB1", "source": "building outline", "count_150m": 3, "max_span_m": 80.0}),
                ((149.0, -34.8), {"cluster_id": "NSWB1", "source": "building outline", "count_150m": 3, "max_span_m": 80.0}),
                ((149.1, -34.8), {"cluster_id": "NSWA2", "source": "address only", "count_150m": 1, "max_span_m": 0.0}),
            ])
            points_gpkg(foi, 4326, [("topoid", ogr.OFTInteger), ("generalculturaltype", ogr.OFTInteger)], [
                ((149.0006, -34.8), {"topoid": 501, "generalculturaltype": 1}),
                ((149.05, -34.8), {"topoid": 502, "generalculturaltype": 1}),
                ((149.2, -34.8), {"topoid": 503, "generalculturaltype": 0}),
            ])
            out = Path(tmp) / "dwellings-nsw.sqlite"
            meta = b.build(b.parse_args(["--candidates", str(cands), "--foi", str(foi), "--out", str(out)]))
            self.assertEqual((meta["map_candidates"], meta["mapped_dwellings"], meta["mapped_dwellings_added"], meta["candidates_count"]), ("2", "2", "1", "3"))
            self.assertEqual(meta["state"], "nsw")
            db = sqlite3.connect(out)
            rows = {r[0]: r[1:] for r in db.execute("SELECT id, dwelling, class, count_150m, other_n, max_span_m FROM candidates")}
            idx = [r[1] for r in db.execute("PRAGMA index_list(candidates)")]
            db.close()
            self.assertEqual(rows, {
                "NSWB1": (1, "building outline + NSW mapped dwelling", 3, 1, 80.0),
                "NSWA2": (1, "address only", 1, 0, 0.0),
                "NSWD502": (1, "NSW mapped dwelling", 1, 1, 0.0),
            })
            self.assertIn("candidates_lat_lon", idx)
            self.assertEqual(json.loads(meta["count_by_class"])["NSW mapped dwelling"], 1)
            with self.assertRaises(SystemExit):
                b.build(b.parse_args(["--candidates", str(cands), "--foi", str(foi), "--out", str(out)]))
            # Without the mapped dwellings: the map's candidates only.
            meta2 = b.build(b.parse_args(["--candidates", str(cands), "--no-foi", "--out", str(Path(tmp) / "only.sqlite")]))
            self.assertEqual(meta2["candidates_count"], "2")


if __name__ == "__main__":
    unittest.main()
