"""wfs_pages: key paging, resume and stopping on refusal (a fake service; no network)."""
import gzip
import io
import json
import sys
import tempfile
import unittest
import urllib.error
import urllib.parse
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import wfs_pages  # noqa: E402

ROWS = [{"type": "Feature", "properties": {"pfi": str(100 + i)}, "geometry": None} for i in range(7)]


class FakeResponse(io.BytesIO):
    headers = {}

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


def fake_service(calls):
    def urlopen(req, timeout=None):
        q = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(req.full_url).query))
        calls.append((q, req.headers))
        rows = ROWS
        if "pfi>'" in q.get("cql_filter", ""):
            after = q["cql_filter"].split("pfi>'")[1].split("'")[0]
            rows = [r for r in rows if r["properties"]["pfi"] > after]
        return FakeResponse(json.dumps({"type": "FeatureCollection", "features": rows[: int(q["count"])]}).encode())
    return urlopen


class WfsPagesTest(unittest.TestCase):
    def test_pages_by_key_and_resumes(self):
        calls = []
        with tempfile.TemporaryDirectory() as d, mock.patch("urllib.request.urlopen", fake_service(calls)), mock.patch("time.sleep"):
            pages = Path(d) / "pages"
            got, new, received = wfs_pages.download_pages(pages, "t", "open-data-platform:x", "pfi", 7, 3, "EPSG:7855", cql="a = 1")
            self.assertEqual((got, new), (7, 3))
            self.assertGreater(received, 0)
            self.assertEqual(calls[1][0]["cql_filter"], "(a = 1) AND (pfi>'102')")
            self.assertEqual(set(calls[0][0]), {"service", "version", "request", "typeNames", "outputFormat", "srsName", "sortBy", "count", "cql_filter"})
            self.assertEqual(calls[0][1]["User-agent"], wfs_pages.USER_AGENT)
            last = json.loads(gzip.decompress((pages / "t-00002.json.gz").read_bytes()))
            self.assertEqual([f["properties"]["pfi"] for f in last["features"]], ["106"])
            # A second run asks for nothing.
            calls.clear()
            self.assertEqual(wfs_pages.download_pages(pages, "t", "open-data-platform:x", "pfi", 7, 3, "EPSG:7855")[1], 0)
            self.assertEqual(calls, [])

    def test_stops_on_refusal(self):
        def forbidden(req, timeout=None):
            raise urllib.error.HTTPError(req.full_url, 403, "Forbidden", {}, None)

        def captcha(req, timeout=None):
            return FakeResponse(b"<!DOCTYPE html><html>Please complete the CAPTCHA</html>")

        for opener in (forbidden, captcha):
            with mock.patch("urllib.request.urlopen", opener), mock.patch("time.sleep") as slept:
                with self.assertRaises(wfs_pages.Refused):
                    wfs_pages.get({"request": "GetFeature"})
                slept.assert_not_called()


if __name__ == "__main__":
    unittest.main()
