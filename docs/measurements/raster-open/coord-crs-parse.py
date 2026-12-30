# Cost of a request's coord_crs before any raster is read: titiler's query
# validation (validate_crs) and its dependency (CoordCRSParams) each parse it.
# Medians of 100 calls in one warm thread.
#
# Run in the point instance, from the repository root:
#   docker exec -i planetcantile-planetcantile-point-1 python - < docs/measurements/raster-open/coord-crs-parse.py
import json, statistics as st, time

from titiler.core import dependencies as d

# The app's coord_crs (MOON_GEOGRAPHIC_CRS in src/geoConfigExporter.ts).
MOON_GEOGRAPHIC_CRS = (
    'GEOGCS["Moon (2015) - Sphere - Ocentric",'
    'DATUM["Moon (2015) - Sphere",SPHEROID["Moon (2015) - Sphere",1737400,0]],'
    'PRIMEM["Reference Meridian",0],'
    'UNIT["degree",0.0174532925199433,AUTHORITY["EPSG","9122"]],'
    'AXIS["Latitude",NORTH],AXIS["Longitude",EAST]]'
)
FORMS = {"IAU:30100": "IAU:30100", "IAU_2015:30100": "IAU_2015:30100", "WKT": MOON_GEOGRAPHIC_CRS,
         "EPSG:4326": "EPSG:4326"}


def median_ms(fn, n=100):
    fn()
    times = []
    for _ in range(n):
        t = time.perf_counter()
        fn()
        times.append((time.perf_counter() - t) * 1000)
    return round(st.median(times), 3)


for name, form in FORMS.items():
    print(json.dumps({
        "coord_crs": name,
        "validate_crs_ms": median_ms(lambda: d.validate_crs(form)),
        "CoordCRSParams_ms": median_ms(lambda: d.CoordCRSParams(form)),
        "request_ms": median_ms(lambda: d.CoordCRSParams(d.validate_crs(form))),
    }), flush=True)
