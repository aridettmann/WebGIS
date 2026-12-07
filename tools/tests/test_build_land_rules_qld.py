"""The Queensland land rules build (build_land_rules_index.py --state qld) on a small made-up downloads folder: which
source features become rows, under which key, with which ids and attributes. Needs GDAL, so it runs under QGIS's
Python and is skipped elsewhere:

    python tools/qgis_python.py -m unittest discover -s tools/tests
"""
import gzip
import json
import shutil
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import build_land_rules_index as lr  # noqa: E402

try:
    from osgeo import ogr, osr
except ImportError:  # ordinary Python: no GDAL
    ogr = None

KINGAROY = (151.83, -26.54)


def line(x, y, dx=0.02):
    return f"LINESTRING({x} {y},{x + dx} {y})"


def square(x, y, d=0.01):
    return f"POLYGON(({x} {y},{x + d} {y},{x + d} {y + d},{x} {y + d},{x} {y}))"


def gpkg(path, layers):
    """layers: {name: (ogr geometry type, [field names], [(wkt, {field: value})])}, lon/lat GDA2020."""
    path.parent.mkdir(parents=True, exist_ok=True)
    srs = osr.SpatialReference()
    srs.ImportFromEPSG(7844)
    ds = ogr.GetDriverByName("GPKG").CreateDataSource(str(path))
    for name, (gtype, fields, feats) in layers.items():
        layer = ds.CreateLayer(name, srs, gtype)
        for f in fields:
            layer.CreateField(ogr.FieldDefn(f, ogr.OFTString if f != "Capacity_kV" else ogr.OFTReal))
        for wkt, values in feats:
            feat = ogr.Feature(layer.GetLayerDefn())
            feat.SetGeometry(ogr.CreateGeometryFromWkt(wkt))
            for k, v in values.items():
                feat.SetField(k, v)
            layer.CreateFeature(feat)
    ds = None


def page(folder, features):
    """A gzip GeoJSON page like the ArcGIS downloads (raw/page-00001.geojson.gz)."""
    (folder / "raw").mkdir(parents=True, exist_ok=True)
    fc = {"type": "FeatureCollection", "features": [
        {"type": "Feature", "properties": props, "geometry": json.loads(ogr.CreateGeometryFromWkt(wkt).ExportToJson())}
        for wkt, props in features]}
    with gzip.open(folder / "raw" / "page-00001.geojson.gz", "wt", encoding="utf-8") as f:
        json.dump(fc, f)


@unittest.skipIf(ogr is None, "needs GDAL (run under QGIS's Python)")
class QueenslandBuildTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        ogr.UseExceptions()
        cls.tmp = Path(tempfile.mkdtemp(prefix="land-rules-qld-test-"))
        d = cls.tmp / "downloads"
        q, a = d / "qld", d / "au"
        x, y = KINGAROY
        L, P = ogr.wkbLineString, ogr.wkbPolygon
        gpkg(q / "watercourse-identification-map-2026-12-03" / "watercourse-identification-map.gpkg", {
            "watercourse": (L, ["name"], [(line(x, y), {"name": "Stuart River"})]),
            "drainage_feature": (L, ["name"], [(line(x, y + 0.01), {})]),
        })
        gpkg(q / "state-controlled-roads-2026-12-03" / "state-controlled-roads.gpkg", {
            "state_controlled_roads": (L, ["road_name"], [(line(x - 0.2, y, 0.4), {"road_name": "Bunya Highway"})]),
        })
        gpkg(q / "heavy-vehicle-routes-2026-12-03" / "heavy-vehicle-routes.gpkg", {
            "critical_roads": (L, ["street"], [(line(x, y + 0.02), {})]),
            "major_roads": (L, ["street"], [(line(x, y + 0.03), {})]),
        })
        gpkg(a / "ga-electricity-infrastructure-2026-12-03" / "ga-electricity.gpkg", {
            "transmission_lines": (L, ["Feature_Name", "Capacity_kV"], [
                (line(x, y - 0.05), {"Feature_Name": "Tarong - Chinchilla", "Capacity_kV": 132}),
                (line(145.0, -37.5), {"Feature_Name": "A Victorian line", "Capacity_kV": 220}),  # outside Queensland
            ]),
        })
        gpkg(q / "airports-qld-2026-12-03" / "airports-qld.gpkg", {
            "airport_areas": (P, ["name", "operational_status"], [
                (square(x + 0.1, y), {"name": "Kingaroy Airport", "operational_status": "Operational"}),
                (square(x + 0.3, y), {"name": "Old strip", "operational_status": "Abandoned"}),
            ]),
            "runways": (P, ["feature_type", "operational_status"], [
                (square(x + 0.1, y, 0.002), {"feature_type": "Runway", "operational_status": "Operational"}),
                (square(x + 0.1, y + 0.003, 0.002), {"feature_type": "Taxiway", "operational_status": "Operational"}),
            ]),
            "landing_grounds": (P, ["name", "operational_status"], [
                (square(x - 0.1, y, 0.002), {"name": "Station strip", "operational_status": "Non Operational"}),
                (square(x - 0.2, y, 0.002), {"name": "Gone", "operational_status": "Abandoned"}),
            ]),
        })
        gpkg(a / "ramsar-wetlands-2026-12-03" / "ramsar-wetlands.gpkg", {
            "ramsar_wetlands": (P, ["name"], [(square(153.2, -27.4), {}), (square(145.0, -38.3), {})]),
        })
        gpkg(q / "diwa-qld-2026-12-03" / "diwa-qld.gpkg", {"diwa_qld": (P, ["wname"], [(square(x, y - 0.2, 0.3), {})])})
        gpkg(q / "wetland-protection-areas-2026-12-03" / "wetland-protection-areas.gpkg", {
            "wetland_protection_areas": (P, ["as_score"], [(square(x, y - 0.1), {})])})
        page(q / "wetlands-qld-2026-12-03" / "wetland-areas", [
            (square(x, y + 0.1), {"eco_wsys_h": "PAL", "hyd_mod_h": "H1"}),
            (square(x, y + 0.12), {"eco_wsys_h": "RIV", "hyd_mod_h": "H1"}),
            (square(x, y + 0.14), {"eco_wsys_h": "LAC", "hyd_mod_h": "H3"}),
        ])
        page(q / "regional-ecosystems-remnant-2026-12-03", [
            (square(x, y + 0.2), {"bd_status": "NC/E", "vm_poly": "LeastC", "re1": "11.3.2"}),
            (square(x, y + 0.22), {"bd_status": "-", "vm_poly": "non-remnant", "re1": "non-rem"}),
        ])
        gpkg(q / "heritage-register-2026-12-03" / "heritage-register.gpkg", {
            "heritage_register": (P, ["placename"], [(square(x, y + 0.3), {"placename": "Kingaroy Peanut Silos"})])})
        cls.out = cls.tmp / "land-rules-qld.sqlite"
        lr.build(lr.parse_args(["--state", "qld", "--downloads", str(d), "--out", str(cls.out)]))
        cls.db = sqlite3.connect(cls.out)

    @classmethod
    def tearDownClass(cls):
        cls.db.close()
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def ids(self, key):
        return sorted({r[0].split(":")[0] + ":" + r[0].split(":")[1] for r in self.db.execute("SELECT id FROM features WHERE key = ?", (key,))})

    def test_watercourses_leave_drainage_features_out(self):
        self.assertEqual(self.ids("watercourses"), ["qld-wim:1"])

    def test_roads_join_state_and_critical_roads_and_large_ones_are_cut(self):
        self.assertEqual([i.split(":")[0] for i in self.ids("roads")], ["qld-cra", "qld-crb", "qld-scr"])
        pieces = self.db.execute("SELECT count(*), max(maxx - minx) FROM features WHERE id LIKE 'qld-scr:%'").fetchone()
        self.assertGreater(pieces[0], 1)  # 0.4 degrees long: cut at the cell lines
        self.assertLessEqual(pieces[1], lr.CELL + 1e-9)

    def test_transmission_is_cut_to_queensland_and_keeps_name_and_voltage(self):
        rows = self.db.execute("SELECT a FROM features WHERE key = 'transmission'").fetchall()
        self.assertEqual({json.loads(r[0])["name"] for r in rows}, {"Tarong - Chinchilla"})
        self.assertEqual(json.loads(rows[0][0])["kv"], 132)

    def test_airports_are_points_in_operational_areas_and_runways(self):
        rows = self.db.execute("SELECT id, kind FROM features WHERE key = 'airports' ORDER BY id").fetchall()
        self.assertEqual([r[0].split(":")[0] for r in rows], ["qld-apt", "qld-lg", "qld-rwy"])
        self.assertTrue(all(r[1] == "point" for r in rows))

    def test_wetlands_by_family_without_rivers_dams_or_victoria(self):
        self.assertEqual([i.split(":")[0] for i in self.ids("wetlands")], ["qld-diwa", "qld-hes", "qld-ramsar", "qld-wet"])
        self.assertEqual(len([i for i in self.ids("wetlands") if i.startswith("qld-wet")]), 1)

    def test_vegetation_is_remnant_with_its_most_threatened_status(self):
        rows = self.db.execute("SELECT a FROM features WHERE key = 'vegetation'").fetchall()
        self.assertEqual([json.loads(r[0]) for r in rows], [{"layer": "qld-regional-ecosystems", "status": "Endangered", "re": "11.3.2"}])

    def test_heritage_names_its_layer(self):
        rows = self.db.execute("SELECT a FROM features WHERE key = 'heritage'").fetchall()
        self.assertEqual(json.loads(rows[0][0]), {"layer": "qld-heritage-register", "name": "Kingaroy Peanut Silos"})

    def test_update_replaces_only_the_keys_asked_for(self):
        copy = self.tmp / "updated.sqlite"
        shutil.copy(self.out, copy)
        with sqlite3.connect(copy) as db:
            db.execute("DELETE FROM features WHERE key = 'airports'")
            db.execute("INSERT INTO features VALUES('airports','stale:1','point',0,0,0,0,0,0,'{}',NULL)")
        before = sqlite3.connect(copy).execute("SELECT count(*) FROM features WHERE key <> 'airports'").fetchone()[0]
        lr.update(lr.parse_args(["--state", "qld", "--downloads", str(self.tmp / "downloads"), "--out", str(copy),
                                 "--only", "airports", "--update"]))
        db = sqlite3.connect(copy)
        ids = sorted(r[0].split(":")[0] for r in db.execute("SELECT id FROM features WHERE key = 'airports'"))
        self.assertEqual(ids, ["qld-apt", "qld-lg", "qld-rwy"])
        self.assertEqual(db.execute("SELECT count(*) FROM features WHERE key <> 'airports'").fetchone()[0], before)
        self.assertEqual(json.loads(dict(db.execute("SELECT key, value FROM meta"))["counts"])["airports"], 3)
        db.close()

    def test_meta_has_queensland_bounds_and_version(self):
        meta = dict(self.db.execute("SELECT key, value FROM meta"))
        self.assertEqual(meta["state"], "qld")
        self.assertEqual(tuple(float(v) for v in meta["bounds"].split(",")), lr.QLD_BOX)
        self.assertTrue(meta["land_rules_version"].startswith("land-rules-qld-"))


if __name__ == "__main__":
    unittest.main()
