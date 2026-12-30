"""Tests for scripts/read-raster-statistics.py against a local server in place of the tiler.

Standard library only:
  python -B scripts/tests/read-raster-statistics.test.py
"""

import contextlib
import importlib.util
import io
import json
import runpy
import tempfile
import threading
import unittest
import urllib.error
import urllib.parse
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from unittest import mock

SCRIPT = Path(__file__).resolve().parent.parent / "read-raster-statistics.py"
spec = importlib.util.spec_from_file_location("read_raster_statistics", SCRIPT)
rrs = importlib.util.module_from_spec(spec)
spec.loader.exec_module(rrs)

ANSWER = '{"b1":{"min":0.3419800102710724,"max":116.46040344238281}}'


class Tiler(BaseHTTPRequestHandler):
    requests = []

    def do_GET(self):
        Tiler.requests.append(self.path)
        self.send_response(500 if "broken" in self.path else 200)
        self.end_headers()
        self.wfile.write(ANSWER.encode())

    def log_message(self, *args):
        pass


class ReadRasterStatistics(unittest.TestCase):
    def setUp(self):
        Tiler.requests = []
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.data = Path(folder.name)
        self.server = HTTPServer(("127.0.0.1", 0), Tiler)
        self.addCleanup(self.server.server_close)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.shutdown)
        for name, value in {"DATA": self.data, "TILER": f"http://127.0.0.1:{self.server.server_port}"}.items():
            patch = mock.patch.object(rrs, name, value)
            patch.start()
            self.addCleanup(patch.stop)

    def add(self, *names):
        for name in names:
            path = self.data / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.touch()

    def output(self):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            rrs.main()
        return [json.loads(line) for line in out.getvalue().splitlines()]

    def test_asks_for_every_raster_with_the_request_of_the_app(self):
        self.add("iron/iron 5d.tif", "a.TIFF", "notes.txt", "index/point.tif")
        self.assertEqual(self.output(), [{"raster": "a.TIFF", "answer": ANSWER}, {"raster": "iron/iron 5d.tif", "answer": ANSWER}])
        url = urllib.parse.quote(f"{self.data.as_posix()}/iron/iron 5d.tif", safe="")
        self.assertEqual(Tiler.requests[1], f"/cog/statistics?url={url}&bidx=1&p=2&p=15&p=85&p=95&p=98")

    def test_a_refused_raster_leaves_the_others(self):
        self.add("broken.tif", "iron.tif")
        self.assertEqual(self.output(), [{"raster": "broken.tif", "error": "HTTP 500"}, {"raster": "iron.tif", "answer": ANSWER}])

    def test_a_tiler_that_does_not_answer_ends_the_script(self):
        self.add("iron.tif")
        with mock.patch.object(rrs, "TILER", "http://127.0.0.1:1"), self.assertRaises(urllib.error.URLError):
            self.output()

    def test_runs_as_a_script(self):
        out = io.StringIO()
        with mock.patch.object(Path, "rglob", return_value=iter(())), contextlib.redirect_stdout(out):
            runpy.run_path(str(SCRIPT), run_name="__main__")
        self.assertEqual(out.getvalue(), "")


if __name__ == "__main__":
    unittest.main()
