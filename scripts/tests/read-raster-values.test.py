"""Tests for scripts/read-raster-values.py on real rasters held in memory.

Needs rasterio, as in the tiler's image:
  docker run --rm --network none --read-only -v "<repository>/scripts:/scripts:ro" \
    --entrypoint python planetcantile-test:latest -B /scripts/tests/read-raster-values.test.py
"""

import base64
import contextlib
import gzip
import importlib.util
import io
import json
import runpy
import sys
import unittest
import warnings
from pathlib import Path
from unittest import mock

import numpy as np
import rasterio
from rasterio.io import MemoryFile
from rasterio.transform import Affine

SCRIPT = Path(__file__).resolve().parent.parent / "read-raster-values.py"
spec = importlib.util.spec_from_file_location("read_raster_values", SCRIPT)
rrv = importlib.util.module_from_spec(spec)
spec.loader.exec_module(rrv)
warnings.filterwarnings("ignore", category=rasterio.errors.NotGeoreferencedWarning)

VALUES = np.array([[1.5, -9999, 3], [4, 5, 0.1]], dtype="float32")


class ReadRasterValues(unittest.TestCase):
    def raster(self, data=VALUES, mask=None, scale=None, offset=None, **profile):
        """The name of an in-memory GeoTIFF of 3 x 2 cells of 10 x 5 degrees from 20 W, 30 N."""
        data = data if data.ndim == 3 else data[None]
        options = {"driver": "GTiff", "count": data.shape[0], "height": data.shape[1], "width": data.shape[2],
                   "dtype": data.dtype, "crs": rrv.APP_CRS, "transform": Affine(10, 0, -20, 0, -5, 30), "nodata": -9999, **profile}
        file = MemoryFile()
        self.addCleanup(file.close)
        with rasterio.Env(GDAL_TIFF_INTERNAL_MASK=True), file.open(**options) as dataset:
            dataset.write(data)
            if mask is not None:
                dataset.write_mask(mask)
            if scale is not None:
                dataset.scales = [scale]
            if offset is not None:
                dataset.offsets = [offset]
        return file.name

    def output(self, *paths):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            rrv.main(paths)
        return [json.loads(line) for line in out.getvalue().splitlines()]

    def test_grid_and_values(self):
        [result] = self.output(self.raster())
        self.assertEqual(result["grid"], {"width": 3, "height": 2, "west": -20, "north": 30,
                                          "cellWidth": 10, "cellHeight": 5, "nodata": -9999})
        raw = gzip.decompress(base64.b64decode(result["values"]))
        np.testing.assert_array_equal(np.frombuffer(raw, "<f4").reshape(2, 3), VALUES)

    def test_same_values_give_the_same_output(self):
        path = self.raster()
        self.assertEqual(self.output(path), self.output(path))

    def test_nodata(self):
        for nodata, expected in ((None, None), (float("nan"), None), (0.1, float(np.float32(0.1)))):
            with self.subTest(nodata=nodata):
                self.assertEqual(self.output(self.raster(nodata=nodata))[0]["grid"]["nodata"], expected)

    def test_infinite_nodata(self):
        for nodata in (float("inf"), float("-inf")):
            with self.subTest(nodata=nodata):
                self.assertEqual(self.output(self.raster(nodata=nodata)), [{"skipped": "infinite nodata"}])

    def test_unsuitable_rasters(self):
        cases = {
            "2 bands": {"data": np.stack([VALUES, VALUES])},
            "int16 values": {"data": VALUES.astype("int16")},
            "not in the app's CRS": {"crs": "+proj=longlat +R=1737400 +pm=180 +no_defs"},
            "grid not north-up": {"transform": Affine(10, 1, -20, 0, -5, 30)},
            "scaled values": {"scale": 2},
            "mask other than nodata": {"nodata": None, "mask": np.array([[255, 0, 255], [255, 255, 255]], "uint8")},
        }
        for reason, options in cases.items():
            with self.subTest(reason=reason):
                self.assertEqual(self.output(self.raster(**options)), [{"skipped": reason}])
        for options in ({"crs": None}, {"crs": "+proj=eqc +R=1737400 +units=m"}, {"crs": "EPSG:4326"}, {"offset": 1}, {"transform": Affine(10, 0, -20, 0, 5, 30)},
                        {"transform": Affine(10, 0, -20, 1, -5, 30)}, {"transform": Affine(-10, 0, -20, 0, -5, 30)}):
            with self.subTest(options=options):
                self.assertIn("skipped", self.output(self.raster(**options))[0])

    def test_size_limit(self):
        path = self.raster()
        with mock.patch.object(rrv, "MAX_CELLS", 6):
            self.assertIn("grid", self.output(path)[0])
        with mock.patch.object(rrv, "MAX_CELLS", 5):
            self.assertEqual(self.output(path), [{"skipped": "3 x 2 cells"}])

    def test_an_unreadable_raster_leaves_the_others(self):
        results = self.output("/nowhere.tif", self.raster())
        self.assertIn("nowhere.tif", results[0]["error"])
        self.assertIn("grid", results[1])

    def test_paths_come_from_the_command_line(self):
        out = io.StringIO()
        with mock.patch.object(sys, "argv", ["-", self.raster()]), contextlib.redirect_stdout(out):
            runpy.run_path(str(SCRIPT), run_name="__main__")
        self.assertIn("grid", json.loads(out.getvalue()))


if __name__ == "__main__":
    unittest.main()
