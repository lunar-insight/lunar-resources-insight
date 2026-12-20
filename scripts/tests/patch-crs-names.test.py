"""Tests for scripts/patch-crs-names.py. Run: python scripts/tests/patch-crs-names.test.py"""

import contextlib
import importlib.util
import io
import os
import runpy
import struct
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

SCRIPT = Path(__file__).resolve().parent.parent / "patch-crs-names.py"
spec = importlib.util.spec_from_file_location("patch_crs_names", SCRIPT)
pcn = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pcn)

GLOBAL = (b"GCS Name = Moon (2015) - Sphere / Ocentric|Datum = Moon (2015) - Sphere|"
          b"Ellipsoid = Moon (2015) - Sphere|Primem = Reference Meridian||\0")
POLAR = (b"Moon (2015) - Sphere / Ocentric / North Polar|"
         b"GCS Name = Moon (2015) - Sphere / Ocentric|Datum = Moon (2015) - Sphere|"
         b"Ellipsoid = Moon (2015) - Sphere|Primem = Reference Meridian||\0")
GEOLOGY = (b"Moon_2000_Equidistant_Cylindrical|GCS Name = GCS_Moon_2000|Datum = D_Moon_2000|"
           b"Ellipsoid = Moon_2000_IAU_IAG|Primem = Reference_Meridian||\0")
PIXELS = bytes(range(256)) * 4


def build_tiff(ifds, big=False, order="<"):
    """A TIFF whose IFDs hold the given (tag, type, count, payload) entries, then PIXELS."""
    def p(fmt, *values):
        return struct.pack(order + fmt, *values)
    count_fmt, entry_fmt, value_fmt, value_size = ("Q", "HHQ", "Q", 8) if big else ("H", "HHI", "I", 4)
    data = bytearray(b"II" if order == "<" else b"MM")
    data += p("H", 43) + p("H", 8) + p("H", 0) + p("Q", 0) if big else p("H", 42) + p("I", 0)
    pointer = 8 if big else 4
    for entries in ifds:
        ifd = len(data)
        data[pointer:pointer + value_size] = p(value_fmt, ifd)
        entry_size = struct.calcsize(order + entry_fmt) + value_size
        table_end = ifd + struct.calcsize(order + count_fmt) + len(entries) * entry_size + value_size
        table = bytearray(p(count_fmt, len(entries)))
        extra = bytearray()
        for tag, typ, count, payload in entries:
            if len(payload) <= value_size:
                value = payload.ljust(value_size, b"\0")
            else:
                value = p(value_fmt, table_end + len(extra))
                extra += payload
            table += p(entry_fmt, tag, typ, count) + value
        pointer = ifd + len(table)
        table += bytes(value_size)
        data += table + extra
    return bytes(data + PIXELS)


def geotiff(text, big=False, order="<", typ=pcn.ASCII):
    width = (256, 3, 1, struct.pack(order + "H", 1))
    return build_tiff([[width, (pcn.GEO_ASCII_PARAMS, typ, len(text), text)]], big, order)


class PatchTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)

    def write(self, data, name="a.tif"):
        path = os.path.join(self.dir.name, name)
        with open(path, "wb") as f:
            f.write(data)
        return path

    def read(self, path):
        with open(path, "rb") as f:
            return f.read()

    def changed(self, before, after):
        self.assertEqual(len(before), len(after))
        return [i for i, (a, b) in enumerate(zip(before, after)) if a != b]

    def assert_patched(self, data, replaced, bytes_changed, text_after):
        path = self.write(data)
        self.assertEqual(pcn.patch_file(path), replaced)
        after = self.read(path)
        diff = self.changed(data, after)
        self.assertEqual(len(diff), bytes_changed)
        with open(path, "rb") as f:
            offset, length = pcn.find_geo_ascii(f)
        self.assertTrue(all(offset <= i < offset + length for i in diff))
        self.assertEqual(after[offset:offset + length], text_after)
        self.assertTrue(after.endswith(PIXELS))
        return path

    def test_renames_keep_the_length_and_change_the_name(self):
        for name, renamed in pcn.RENAMES:
            self.assertEqual(len(name), len(renamed))
            self.assertNotEqual(name, renamed)

    def test_global_file_changes_one_byte(self):
        self.assert_patched(geotiff(GLOBAL), 1, 1, GLOBAL.replace(b"Sphere / Ocentric", b"Sphere - Ocentric"))

    def test_polar_file_changes_both_names(self):
        self.assert_patched(geotiff(POLAR), 2, 2, POLAR.replace(b"Sphere / Ocentric", b"Sphere - Ocentric"))

    def test_geology_file_changes_the_projected_name_only(self):
        expected = GEOLOGY.replace(b"Moon_2000_Equidistant_Cylindrical", b"Moon-2000-Equidistant-Cylindrical")
        self.assert_patched(geotiff(GEOLOGY), 1, 3, expected)
        self.assertIn(b"D_Moon_2000", expected)

    def test_bigtiff_big_endian(self):
        self.assert_patched(geotiff(POLAR, big=True, order=">"), 2, 2,
                            POLAR.replace(b"Sphere / Ocentric", b"Sphere - Ocentric"))

    def test_only_the_first_ifd_is_patched(self):
        width = (256, 3, 1, struct.pack("<H", 1))
        tag = (pcn.GEO_ASCII_PARAMS, pcn.ASCII, len(GLOBAL), GLOBAL)
        path = self.write(build_tiff([[width, tag], [width, tag]]))
        self.assertEqual(pcn.patch_file(path), 1)
        self.assertEqual(self.read(path).count(b"Sphere / Ocentric"), 1)

    def test_reverse_restores_the_original_bytes(self):
        for text in (GLOBAL, POLAR, GEOLOGY):
            data = geotiff(text)
            path = self.write(data)
            replaced = pcn.patch_file(path)
            self.assertNotEqual(self.read(path), data)
            self.assertEqual(pcn.patch_file(path, reverse=True), replaced)
            self.assertEqual(self.read(path), data)

    def test_a_patched_file_is_left_as_it_is(self):
        path = self.write(geotiff(GLOBAL))
        pcn.patch_file(path)
        patched = self.read(path)
        self.assertEqual(pcn.patch_file(path), 0)
        self.assertEqual(self.read(path), patched)

    def test_dry_run_counts_without_writing(self):
        data = geotiff(POLAR)
        path = self.write(data)
        self.assertEqual(pcn.patch_file(path, dry_run=True), 2)
        self.assertEqual(self.read(path), data)

    def assert_refused(self, data, message):
        path = self.write(data)
        with self.assertRaisesRegex(pcn.PatchError, message):
            pcn.patch_file(path)
        self.assertEqual(self.read(path), data)

    def test_refuses_a_file_without_a_known_name(self):
        self.assert_refused(geotiff(b"GCS Name = WGS 84|\0"), "no known CRS name")

    def test_reads_an_inline_tag(self):
        data = geotiff(b"ab|\0")
        path = self.write(data)
        with open(path, "rb") as f:
            offset, length = pcn.find_geo_ascii(f)
        self.assertEqual(data[offset:offset + length], b"ab|\0")
        self.assert_refused(data, "no known CRS name")

    def test_refuses_a_file_without_the_tag(self):
        self.assert_refused(build_tiff([[(256, 3, 1, struct.pack("<H", 1))]]), "no GeoAsciiParams tag")

    def test_refuses_a_tag_that_is_not_ascii(self):
        self.assert_refused(geotiff(GLOBAL, typ=1), "not ASCII")

    def test_refuses_what_is_not_a_tiff(self):
        for data in (b"", b"II*", b"XX*\0\x08\0\0\0", b"II\x2b\0\x04\0\0\0" + bytes(8),
                     b"II\x2c\0\x08\0\0\0", b"II\x2b\0\x08\0\0\0\0\0"):
            self.assert_refused(data, "not a TIFF file")

    def test_refuses_a_truncated_ifd(self):
        self.assert_refused(b"II*\0\x08\0\0\0\x05", "truncated IFD")
        self.assert_refused(b"II*\0\x08\0\0\0\x05\0" + bytes(12), "truncated IFD")

    def test_refuses_a_tag_past_the_end_of_the_file(self):
        data = geotiff(GLOBAL)
        self.assert_refused(data[:len(data) - len(PIXELS) - 10], "past the end")

    def test_fails_when_the_write_does_not_read_back(self):
        path = self.write(geotiff(GLOBAL))
        with mock.patch.object(pcn, "_read_range", return_value=b"x"):
            with self.assertRaisesRegex(pcn.PatchError, "do not read back"):
                pcn.patch_file(path)


class CheckTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)

    def write(self, data, *parts):
        path = os.path.join(self.dir.name, *parts)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "wb") as f:
            f.write(data)
        return path

    def run_main(self, *args):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = pcn.main(["--check", *args])
        return code, out.getvalue(), err.getvalue()

    def test_states(self):
        for text in (GLOBAL, POLAR, GEOLOGY):
            path = self.write(geotiff(text), "a.tif")
            self.assertEqual(pcn.check_file(path), pcn.NOT_RENAMED)
            pcn.patch_file(path)
            self.assertEqual(pcn.check_file(path), pcn.RENAMED)
        path = self.write(geotiff(b"WGS 84|\0"), "b.tif")
        self.assertEqual(pcn.check_file(path), pcn.NO_KNOWN_NAME)

    def test_a_partly_renamed_file_is_not_renamed(self):
        text = POLAR.replace(b"GCS Name = Moon (2015) - Sphere / Ocentric", b"GCS Name = Moon (2015) - Sphere - Ocentric")
        self.assertEqual(pcn.check_file(self.write(geotiff(text), "a.tif")), pcn.NOT_RENAMED)

    def test_a_folder_gives_its_tiffs_sorted_and_a_file_is_kept(self):
        b = self.write(b"", "sub", "b.TIF")
        a = self.write(b"", "sub", "deep", "a.tiff")
        c = self.write(b"", "c.tif")
        self.write(b"", "c.tif.aux.xml")
        self.write(b"", "sub", "notes.txt")
        missing = os.path.join(self.dir.name, "missing.tif")
        found = list(pcn.tiff_files([os.path.join(self.dir.name, "sub"), c, missing]))
        self.assertEqual(found, sorted([a, b]) + [c, missing])

    def test_lists_the_files_not_renamed(self):
        old = self.write(geotiff(GLOBAL), "old.tif")
        new = self.write(geotiff(GLOBAL), "sub", "new.tif")
        pcn.patch_file(new)
        self.write(geotiff(b"WGS 84|\0"), "wgs84.tif")
        code, out, err = self.run_main(self.dir.name)
        self.assertEqual(code, 1)
        self.assertEqual(out, f"{old}: not renamed\n"
                              "3 file(s): 1 renamed, 1 not renamed, 1 without a known name, 0 unreadable\n")
        self.assertEqual(err, "")

    def test_passes_when_every_file_is_renamed(self):
        path = self.write(geotiff(POLAR), "a.tif")
        pcn.patch_file(path)
        self.write(geotiff(b"WGS 84|\0"), "b.tif")
        self.assertEqual(self.run_main(self.dir.name), (
            0, "2 file(s): 1 renamed, 0 not renamed, 1 without a known name, 0 unreadable\n", ""))

    def test_an_unreadable_file_fails_the_check(self):
        path = self.write(geotiff(POLAR), "a.tif")
        pcn.patch_file(path)
        bad = self.write(b"not a tiff", "bad.tif")
        code, out, err = self.run_main(self.dir.name)
        self.assertEqual(code, 1)
        self.assertEqual(out, "2 file(s): 1 renamed, 0 not renamed, 0 without a known name, 1 unreadable\n")
        self.assertEqual(err, f"{bad}: error: not a TIFF file\n")

    def test_writes_nothing(self):
        data = geotiff(POLAR)
        path = self.write(data, "a.tif")
        self.run_main(path)
        with open(path, "rb") as f:
            self.assertEqual(f.read(), data)


class CatalogTest(unittest.TestCase):
    def test_the_catalog_rasters_are_renamed(self):
        # gdal_translate -a_srs writes the original names: the patch runs after it.
        out = io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
            code = pcn.check([str(SCRIPT.parent.parent / "public" / "stac")])
        self.assertEqual(code, 0, out.getvalue())


class MainTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.good = os.path.join(self.dir.name, "good.tif")
        self.bad = os.path.join(self.dir.name, "bad.tif")
        with open(self.good, "wb") as f:
            f.write(geotiff(POLAR))
        with open(self.bad, "wb") as f:
            f.write(b"not a tiff")

    def run_main(self, *args):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = pcn.main(list(args))
        return code, out.getvalue(), err.getvalue()

    def test_reports_each_file(self):
        self.assertEqual(self.run_main("--dry-run", self.good),
                         (0, f"{self.good}: would replace 2 name(s)\n", ""))
        self.assertEqual(self.run_main(self.good), (0, f"{self.good}: replaced 2 name(s)\n", ""))
        self.assertEqual(self.run_main(self.good), (0, f"{self.good}: nothing to replace\n", ""))
        self.assertEqual(self.run_main("--reverse", self.good), (0, f"{self.good}: replaced 2 name(s)\n", ""))

    def test_an_error_fails_the_run_but_not_the_other_files(self):
        missing = os.path.join(self.dir.name, "missing.tif")
        code, out, err = self.run_main(self.bad, missing, self.good)
        self.assertEqual(code, 1)
        self.assertEqual(out, f"{self.good}: replaced 2 name(s)\n")
        self.assertIn(f"{self.bad}: error: not a TIFF file", err)
        self.assertIn(f"{missing}: error:", err)

    def test_check_takes_no_other_option(self):
        for option in ("--reverse", "--dry-run"):
            with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit) as exit_:
                pcn.main(["--check", option, self.good])
            self.assertEqual(exit_.exception.code, 2)

    def test_runs_as_a_script(self):
        with mock.patch.object(sys, "argv", [str(SCRIPT), "--dry-run", self.good]), \
                contextlib.redirect_stdout(io.StringIO()):
            with self.assertRaises(SystemExit) as exit_:
                runpy.run_path(str(SCRIPT), run_name="__main__")
        self.assertEqual(exit_.exception.code, 0)


if __name__ == "__main__":
    unittest.main()
