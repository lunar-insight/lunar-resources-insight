"""Rename the CRS names that make GDAL slow to open the map rasters.

A GeoTIFF with a Moon CRS holds no authority code, only names. On every open, GDAL looks
those names up in the PROJ database: a name the database holds costs 10 to 50 ms, one it
does not hold about 3 ms. Each name below is replaced by one of the same length that the
database does not hold. The CRS definition is unchanged, so it still compares equal to
IAU_2015:30100 (or the polar and Moon 2000 CRSs), and tiles, points and statistics are
identical.

Only bytes inside the GeoAsciiParams tag of the first IFD are written. The file keeps its
size, its COG layout and every other byte. --reverse restores the original names.

--check writes nothing: it lists the files that still hold an original name, and takes
folders (every .tif and .tiff under them). It exits with 1 if any file is listed or
cannot be read.

Usage: python scripts/patch-crs-names.py [--reverse] [--dry-run] FILE...
       python scripts/patch-crs-names.py --check PATH...
"""

import argparse
import os
import struct
import sys

# (name as written by GDAL, same-length name absent from the PROJ database)
RENAMES = (
    # GCS name of the Moon 2015 sphere; also part of the polar projected names.
    (b"Moon (2015) - Sphere / Ocentric", b"Moon (2015) - Sphere - Ocentric"),
    # Projected name of the geology raster (Moon 2000, equidistant cylindrical).
    (b"Moon_2000_Equidistant_Cylindrical", b"Moon-2000-Equidistant-Cylindrical"),
)

GEO_ASCII_PARAMS = 34737
ASCII = 2

# States reported by --check, in the order of its summary.
RENAMED = "renamed"
NOT_RENAMED = "not renamed"
NO_KNOWN_NAME = "without a known name"


class PatchError(Exception):
    """A file that cannot be patched; it is left unchanged."""


def find_geo_ascii(f):
    """Return (offset, length) of the first IFD's GeoAsciiParams value."""
    f.seek(0)
    header = f.read(16)
    order = {b"II": "<", b"MM": ">"}.get(header[:2])
    if order is None or len(header) < 8:
        raise PatchError("not a TIFF file")
    magic = struct.unpack(order + "H", header[2:4])[0]
    if magic == 42:
        ifd = struct.unpack(order + "I", header[4:8])[0]
        count_fmt, entry_fmt, value_fmt = "H", "HHI", "I"
    elif magic == 43 and len(header) == 16 and header[4:6] == struct.pack(order + "H", 8):
        ifd = struct.unpack(order + "Q", header[8:16])[0]
        count_fmt, entry_fmt, value_fmt = "Q", "HHQ", "Q"
    else:
        raise PatchError("not a TIFF file")

    count_size = struct.calcsize(order + count_fmt)
    head_size = struct.calcsize(order + entry_fmt)
    value_size = struct.calcsize(order + value_fmt)
    entry_size = head_size + value_size

    f.seek(ifd)
    raw_count = f.read(count_size)
    if len(raw_count) != count_size:
        raise PatchError("truncated IFD")
    n = struct.unpack(order + count_fmt, raw_count)[0]
    entries = f.read(n * entry_size)
    if len(entries) != n * entry_size:
        raise PatchError("truncated IFD")

    for i in range(n):
        entry = entries[i * entry_size:(i + 1) * entry_size]
        tag, typ, count = struct.unpack(order + entry_fmt, entry[:head_size])
        if tag != GEO_ASCII_PARAMS:
            continue
        if typ != ASCII:
            raise PatchError("GeoAsciiParams is not ASCII")
        if count <= value_size:
            return ifd + count_size + i * entry_size + head_size, count
        return struct.unpack(order + value_fmt, entry[head_size:])[0], count
    raise PatchError("no GeoAsciiParams tag")


def _read_range(path, offset, length):
    with open(path, "rb") as f:
        f.seek(offset)
        return f.read(length)


def read_geo_ascii(path):
    """Return (offset, bytes) of the first IFD's GeoAsciiParams value."""
    with open(path, "rb") as f:
        offset, length = find_geo_ascii(f)
        f.seek(offset)
        text = f.read(length)
    if len(text) != length:
        raise PatchError("GeoAsciiParams runs past the end of the file")
    return offset, text


def check_file(path):
    """Return RENAMED, NOT_RENAMED or NO_KNOWN_NAME for one file."""
    _, text = read_geo_ascii(path)
    if any(name in text for name, _ in RENAMES):
        return NOT_RENAMED
    if any(renamed in text for _, renamed in RENAMES):
        return RENAMED
    return NO_KNOWN_NAME


def tiff_files(paths):
    """Yield the given paths, each folder replaced by the .tif and .tiff files under it."""
    for path in paths:
        if not os.path.isdir(path):
            yield path
            continue
        found = []
        for root, _, names in os.walk(path):
            found += [os.path.join(root, n) for n in names if n.lower().endswith((".tif", ".tiff"))]
        yield from sorted(found)


def check(paths):
    """List the files not renamed and those that cannot be read. Return the exit code."""
    counts = dict.fromkeys((RENAMED, NOT_RENAMED, NO_KNOWN_NAME), 0)
    errors = 0
    for path in tiff_files(paths):
        try:
            state = check_file(path)
        except (OSError, PatchError) as err:
            print(f"{path}: error: {err}", file=sys.stderr)
            errors += 1
            continue
        counts[state] += 1
        if state == NOT_RENAMED:
            print(f"{path}: {NOT_RENAMED}")
    total = sum(counts.values()) + errors
    states = ", ".join(f"{n} {state}" for state, n in counts.items())
    print(f"{total} file(s): {states}, {errors} unreadable")
    return 1 if counts[NOT_RENAMED] or errors else 0


def patch_file(path, reverse=False, dry_run=False):
    """Replace the names in one file. Return how many were replaced (0: nothing to do)."""
    pairs = [(new, old) for old, new in RENAMES] if reverse else RENAMES
    offset, old = read_geo_ascii(path)
    length = len(old)

    new = old
    replaced = 0
    for name, renamed in pairs:
        replaced += new.count(name)
        new = new.replace(name, renamed)
    if replaced == 0:
        if any(renamed in old for _, renamed in pairs):
            return 0
        raise PatchError("no known CRS name in GeoAsciiParams")
    if dry_run:
        return replaced

    size = os.path.getsize(path)
    with open(path, "r+b") as f:
        f.seek(offset)
        f.write(new)
        f.flush()
        os.fsync(f.fileno())
    if _read_range(path, offset, length) != new or os.path.getsize(path) != size:
        raise PatchError("the written bytes do not read back")
    return replaced


def main(argv=None):
    parser = argparse.ArgumentParser(
        description="Rename the slow CRS names in GeoTIFF files, in place.")
    parser.add_argument("files", nargs="+", metavar="PATH")
    parser.add_argument("--reverse", action="store_true", help="restore the original names")
    parser.add_argument("--dry-run", action="store_true", help="report without writing")
    parser.add_argument("--check", action="store_true",
                        help="list the files not renamed; takes folders; writes nothing")
    args = parser.parse_args(argv)
    if args.check:
        if args.reverse or args.dry_run:
            parser.error("--check takes no other option")
        return check(args.files)

    failed = 0
    for path in args.files:
        try:
            replaced = patch_file(path, reverse=args.reverse, dry_run=args.dry_run)
        except (OSError, PatchError) as err:
            print(f"{path}: error: {err}", file=sys.stderr)
            failed += 1
            continue
        if replaced == 0:
            print(f"{path}: nothing to replace")
        else:
            verb = "would replace" if args.dry_run else "replaced"
            print(f"{path}: {verb} {replaced} name(s)")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
