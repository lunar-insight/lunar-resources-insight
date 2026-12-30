"""Reads the rasters small enough for the app to hold their values.

Runs in the point tiler instance, which has the rasters and rasterio.
scripts/generate-point-index.mjs pipes it in and reads its output:

  docker exec -i <point instance> python - <raster> [<raster> ...] < scripts/read-raster-values.py

Prints one JSON object per raster, in order: its grid and its values (float32
little-endian, row by row from the north-west corner, gzip, base64), or the
reason it has none.
"""

import base64
import gzip
import json
import math
import sys

import numpy as np
import rasterio
from rasterio.crs import CRS
from rasterio.enums import MaskFlags

MAX_CELLS = 2_500_000

# Same text as MOON_GEOGRAPHIC_CRS in src/geoConfigExporter.ts, the CRS of the
# positions the app reads at.
APP_CRS = (
    'GEOGCS["Moon (2015) - Sphere - Ocentric",'
    'DATUM["Moon (2015) - Sphere",SPHEROID["Moon (2015) - Sphere",1737400,0]],'
    'PRIMEM["Reference Meridian",0],'
    'UNIT["degree",0.0174532925199433,AUTHORITY["EPSG","9122"]],'
    'AXIS["Latitude",NORTH],AXIS["Longitude",EAST]]'
)


def unsuitable(dataset):
    """Why the app cannot hold this raster's values, or None when it can."""
    transform = dataset.transform
    if dataset.count != 1:
        return f"{dataset.count} bands"
    if dataset.dtypes[0] != "float32":
        return f"{dataset.dtypes[0]} values"
    if dataset.width * dataset.height > MAX_CELLS:
        return f"{dataset.width} x {dataset.height} cells"
    # The tiler transforms a position to any other CRS. The app does not.
    if dataset.crs != CRS.from_wkt(APP_CRS):
        return "not in the app's CRS"
    if transform.b or transform.d or transform.a <= 0 or transform.e >= 0:
        return "grid not north-up"
    if dataset.scales[0] != 1 or dataset.offsets[0] != 0:
        return "scaled values"
    if dataset.mask_flag_enums[0] not in ([MaskFlags.all_valid], [MaskFlags.nodata]):
        return "mask other than nodata"
    # JSON has no infinity.
    if dataset.nodata is not None and math.isinf(np.float32(dataset.nodata)):
        return "infinite nodata"
    return None


def read_raster(path):
    with rasterio.open(path) as dataset:
        reason = unsuitable(dataset)
        if reason:
            return {"skipped": reason}
        values = dataset.read(1).astype("<f4")
        transform = dataset.transform
        nodata = dataset.nodata
        # JSON has no NaN, and the app takes a NaN value for no data in any raster.
        if nodata is not None:
            nodata = None if math.isnan(nodata) else float(np.float32(nodata))
        return {
            "grid": {
                "width": dataset.width,
                "height": dataset.height,
                "west": transform.c,
                "north": transform.f,
                "cellWidth": transform.a,
                "cellHeight": -transform.e,
                "nodata": nodata,
            },
            # No timestamp, so unchanged values give an unchanged file.
            "values": base64.b64encode(gzip.compress(values.tobytes(), 9, mtime=0)).decode("ascii"),
        }


def main(paths):
    for path in paths:
        try:
            line = json.dumps(read_raster(path), allow_nan=False)
        except Exception as error:  # One unreadable raster leaves the others readable.
            line = json.dumps({"error": str(error)})
        print(line, flush=True)


if __name__ == "__main__":
    main(sys.argv[1:])
