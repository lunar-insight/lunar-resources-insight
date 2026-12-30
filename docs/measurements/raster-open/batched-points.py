# The scanner's batched point (/stac/point) on the real point index, read-only.
#   inprocess: STACReader.point as the tiler runs it, with rio-tiler's thread pool
#              (a new pool per call, 5 threads per CPU) or threads=0 (the calling
#              thread), and coord_crs parsed from "IAU:30100" or from the app's WKT.
#   http:      the point instance's endpoint, coord_crs "IAU:30100" against the WKT.
# Each variant reads its own random positions, the variants taking turns, so no
# variant reads blocks another has just cached. A position outside one of the
# assets fails the whole batch: it is counted and another one is drawn. Values are
# then compared on positions read with every variant.
#
# Run in the point instance, from the repository root:
#   docker exec -i planetcantile-planetcantile-point-1 python - inprocess < docs/measurements/raster-open/batched-points.py
#   docker exec -i planetcantile-planetcantile-point-1 python - http < docs/measurements/raster-open/batched-points.py
import json, os, random, statistics as st, sys, time, urllib.parse, urllib.request

import rasterio
from rasterio.crs import CRS

MODE = sys.argv[1]
INDEX = "/data/index/point-index.json"
RUNS = 30
CHECKS = 8
# The app's coord_crs (MOON_GEOGRAPHIC_CRS in src/geoConfigExporter.ts).
MOON_GEOGRAPHIC_CRS = (
    'GEOGCS["Moon (2015) - Sphere - Ocentric",'
    'DATUM["Moon (2015) - Sphere",SPHEROID["Moon (2015) - Sphere",1737400,0]],'
    'PRIMEM["Reference Meridian",0],'
    'UNIT["degree",0.0174532925199433,AUTHORITY["EPSG","9122"]],'
    'AXIS["Latitude",NORTH],AXIS["Longitude",EAST]]'
)
FORMS = {"IAU:30100": "IAU:30100", "WKT": MOON_GEOGRAPHIC_CRS}
COARSE = ["hydrogen_abundance_lawrence", "thorium_grs_wilson", "thorium5d",
          "uranium_2d_prettyman2006", "titanium5d", "silicon_ch2_class"]
SETS = [
    ("6 coarse", COARSE, (-48, 48)),
    ("12 mixed", COARSE + ["iron5d", "samarium2d", "magnesium_ch2_class", "ironhd",
                           "plagioclase_kaguya_mi_lemelin2016", "sio2_kaguya_mi_shi2026"], (-48, 48)),
    ("6 coarse + 4 north polar", COARSE + [f"{m}_kaguya_sp_lemelin2022_north_pole"
                                           for m in ("clinopyroxene", "olivine", "orthopyroxene", "plagioclase")], (62, 85)),
]


def inprocess_variants():
    from rio_tiler.io import STACReader
    import rio_tiler.tasks as tasks

    create_tasks = tasks.create_tasks
    threads = {"value": 0}
    tasks.create_tasks = lambda reader, assets, _, *a, **k: create_tasks(reader, assets, threads["value"], *a, **k)
    pool = 5 * os.cpu_count()

    def variant(n_threads, form):
        def read(keys, lon, lat):
            threads["value"] = n_threads
            with STACReader(INDEX) as r:
                return r.point(lon, lat, assets=keys, coord_crs=CRS.from_user_input(FORMS[form]),
                               asset_as_band=True).data.tolist()
        return read

    return {f"{label}, {form}": variant(n, form)
            for label, n in ((f"pool ({pool})", pool), ("threads=0", 0)) for form in FORMS}


def http_variants():
    def variant(form):
        def read(keys, lon, lat):
            assets = "".join(f"&assets={k}" for k in keys)
            url = (f"http://localhost:8000/stac/point/{lon},{lat}?url={INDEX}{assets}&asset_as_band=true"
                   f"&coord_crs={urllib.parse.quote(FORMS[form])}")
            with urllib.request.urlopen(url, timeout=120) as r:
                return json.loads(r.read())["values"]
        return read

    return {form: variant(form) for form in FORMS}


variants = {"inprocess": inprocess_variants, "http": http_variants}[MODE]()
names = list(variants)
import rio_tiler.tasks
print(json.dumps({"mode": MODE, "point_instance_max_threads": rio_tiler.tasks.MAX_THREADS}), flush=True)
with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR"):
    for name, keys, (south, north) in SETS:
        rng = random.Random(name)
        position = lambda: (round(rng.uniform(-179, 179), 4), round(rng.uniform(south, north), 4))
        outside = 0

        def read_inside(v):
            """Time of one read at a position inside every asset."""
            global outside
            while True:
                lon, lat = position()
                t = time.perf_counter()
                try:
                    variants[v](keys, lon, lat)
                    return (time.perf_counter() - t) * 1000
                except Exception:
                    outside += 1

        for v in names:
            read_inside(v)
        times = {v: [] for v in names}
        for i in range(RUNS):
            order = names[i % len(names):] + names[:i % len(names)]
            for v in order:
                times[v].append(read_inside(v))
        same = checked = 0
        while checked < CHECKS:
            lon, lat = position()
            try:
                results = [json.dumps(variants[v](keys, lon, lat)) for v in names]
            except Exception:
                continue
            checked += 1
            same += len(set(results)) == 1
        print(json.dumps({"set": name, "assets": len(keys),
                          "median_ms": {v: round(st.median(t), 1) for v, t in times.items()},
                          "p90_ms": {v: round(sorted(t)[int(0.9 * len(t))], 1) for v, t in times.items()},
                          "positions_with_identical_values": f"{same}/{CHECKS}",
                          "positions_outside_an_asset": outside}), flush=True)
