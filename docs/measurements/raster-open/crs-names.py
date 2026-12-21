# Cost of the GCS name on open: the stored name "Moon (2015) - Sphere - Ocentric"
# against the former "Moon (2015) - Sphere / Ocentric", which GDAL finds in the
# PROJ database on every open. Each file is copied to /tmp twice; one copy gets
# the former name back (same length, inside GeoAsciiParams only). Open, point and
# tile are timed in-process, alternating the two copies, and their values are
# compared. Also times the open of the file on the mount. Copies are removed at
# the end.
#
# Run in the main tiler, from the repository root:
#   docker exec -i planetcantile-planetcantile-1 python - < docs/measurements/raster-open/crs-names.py
import json, os, random, shutil, statistics as st, struct, time, urllib.parse, urllib.request

import morecantile
import numpy as np
import rasterio
from rasterio.crs import CRS
from rio_tiler.errors import PointOutsideBounds, TileOutsideBounds
from rio_tiler.io import Reader

KEYS = ["iron5d", "thorium5d", "magnesium_ch2_class", "clinopyroxene_kaguya_sp_lemelin2022_north_pole"]
NEW, OLD = b"Sphere - Ocentric", b"Sphere / Ocentric"
TMP = "/tmp/raster-open"
H = "http://localhost:8000"
RUNS = 40
# The app's coord_crs (MOON_GEOGRAPHIC_CRS in src/geoConfigExporter.ts).
MOON_GEOGRAPHIC_CRS = (
    'GEOGCS["Moon (2015) - Sphere - Ocentric",'
    'DATUM["Moon (2015) - Sphere",SPHEROID["Moon (2015) - Sphere",1737400,0]],'
    'PRIMEM["Reference Meridian",0],'
    'UNIT["degree",0.0174532925199433,AUTHORITY["EPSG","9122"]],'
    'AXIS["Latitude",NORTH],AXIS["Longitude",EAST]]'
)


def get(path):
    with urllib.request.urlopen(H + path, timeout=120) as r:
        return json.loads(r.read())


def ascii_params(path):
    """Offset and length of the GeoAsciiParams tag (34737), classic TIFF or BigTIFF."""
    with open(path, "rb") as f:
        e = "<" if f.read(2) == b"II" else ">"
        big = struct.unpack(e + "H", f.read(2))[0] == 43
        if big:
            f.read(4)
            ifd = struct.unpack(e + "Q", f.read(8))[0]
        else:
            ifd = struct.unpack(e + "I", f.read(4))[0]
        f.seek(ifd)
        count = struct.unpack(e + ("Q" if big else "H"), f.read(8 if big else 2))[0]
        for _ in range(count):
            if big:
                tag, _, n = struct.unpack(e + "HHQ", f.read(12)); value = f.read(8)
            else:
                tag, _, n = struct.unpack(e + "HHI", f.read(8)); value = f.read(4)
            if tag == 34737:
                return struct.unpack(e + ("Q" if big else "I"), value)[0], n
    raise SystemExit(f"{path}: no GeoAsciiParams")


def copies(key, href):
    new, old = f"{TMP}/{key}_new.tif", f"{TMP}/{key}_old.tif"
    shutil.copy(href, new)
    shutil.copy(href, old)
    offset, length = ascii_params(old)
    with open(old, "r+b") as f:
        f.seek(offset)
        text = f.read(length)
        if NEW not in text:
            raise SystemExit(f"{href}: the stored name is not {NEW.decode()}")
        f.seek(offset)
        f.write(text.replace(NEW, OLD))
    return new, old


def median_ms(fn, args):
    times = []
    for a in args:
        t = time.perf_counter()
        fn(*a)
        times.append((time.perf_counter() - t) * 1000)
    return round(st.median(times), 2)


def alternate(fn, paths, args):
    """Median per path, the paths taking turns on each argument."""
    times = {p: [] for p in paths}
    for i, a in enumerate(args):
        order = paths if i % 2 == 0 else paths[::-1]
        for p in order:
            t = time.perf_counter()
            fn(p, *a)
            times[p].append((time.perf_counter() - t) * 1000)
    return [round(st.median(times[p]), 2) for p in paths]


index = json.load(open("/data/index/point-index.json"))["assets"]
tms = morecantile.TileMatrixSet.model_validate(get("/tileMatrixSets/MoonGeographicSphere"))
geographic = CRS.from_wkt(MOON_GEOGRAPHIC_CRS)
os.makedirs(TMP, exist_ok=True)
try:
    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR"):
        for key in KEYS:
            href = index[key]["href"]
            new, old = copies(key, href)
            tj = get(f"/cog/MoonGeographicSphere/tilejson.json?url={urllib.parse.quote(href)}")
            w, s, e, n = tj["bounds"]
            rng = random.Random(key)
            points = [(rng.uniform(w, e), rng.uniform(s, n)) for _ in range(RUNS)]
            tiles = []
            while len(tiles) < 20:
                t = tms.tile(rng.uniform(w, e), rng.uniform(s, n), tj["minzoom"] + 1)
                with Reader(new, tms=tms) as r:
                    if r.tile_exists(t.x, t.y, t.z):
                        tiles.append((t.x, t.y, t.z))

            def open_close(path):
                rasterio.open(path).close()

            def point(path, lon, lat):
                with Reader(path) as r:
                    try:
                        return r.point(lon, lat, coord_crs=geographic).data.tolist()
                    except PointOutsideBounds:
                        return None

            def tile(path, x, y, z):
                with Reader(path, tms=tms) as r:
                    try:
                        img = r.tile(x, y, z)
                    except TileOutsideBounds:
                        return None
                    return img.array.filled(np.nan)

            for p in (new, old, href):
                open_close(p)
            same_points = all(point(new, *a) == point(old, *a) for a in points)
            same_tiles = True
            for a in tiles:
                x, y = tile(new, *a), tile(old, *a)
                same_tiles &= (x is None and y is None) or np.array_equal(x, y, equal_nan=True)
            with rasterio.open(new) as a, rasterio.open(old) as b:
                same_crs = a.crs == b.crs

            open_new, open_old = alternate(open_close, [new, old], [()] * RUNS)
            point_new, point_old = alternate(point, [new, old], points)
            tile_new, tile_old = alternate(tile, [new, old], tiles)
            print(json.dumps({
                "file": key, "size_mb": round(os.path.getsize(href) / 1e6, 1),
                "open_mount_ms": median_ms(open_close, [(href,)] * RUNS),
                "open_ms": {"former name": open_old, "stored name": open_new},
                "point_ms": {"former name": point_old, "stored name": point_new},
                "tile_ms": {"former name": tile_old, "stored name": tile_new},
                "crs_equal": same_crs, "points_equal": same_points, "tiles_equal": bool(same_tiles),
            }), flush=True)
            os.remove(new)
            os.remove(old)
finally:
    shutil.rmtree(TMP, ignore_errors=True)
