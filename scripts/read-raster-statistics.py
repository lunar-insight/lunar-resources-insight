"""Prints the tiler's whole-file statistics of every raster, for generate-statistics.mjs.

Runs inside a tiler container, which receives it through stdin:
  docker exec -i <container> python - < scripts/read-raster-statistics.py

One JSON line per raster: its path in the data directory, with the text of the
tiler's answer or the error. Any other failure ends the script. Standard library only.
"""

import json
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

DATA = Path("/data")
TILER = "http://localhost:8000"
# Same request as STATISTICS_QUERY in src/geoConfigExporter.ts.
STATISTICS_QUERY = 'bidx=1&p=2&p=15&p=85&p=95&p=98'
# Written by the scripts of this repository, holds no map.
INDEX_DIR = "index"
TIMEOUT_S = 120


def rasters():
    """Paths in the data directory, with forward slashes, in alphabetical order."""
    paths = (path.relative_to(DATA) for path in DATA.rglob("*") if path.suffix.lower() in (".tif", ".tiff"))
    return sorted(path.as_posix() for path in paths if path.parts[0] != INDEX_DIR)


def statistics(raster):
    url = urllib.parse.quote(f"{DATA.as_posix()}/{raster}", safe="")
    try:
        with urllib.request.urlopen(f"{TILER}/cog/statistics?url={url}&{STATISTICS_QUERY}", timeout=TIMEOUT_S) as response:
            return {"answer": response.read().decode()}
    except urllib.error.HTTPError as error:
        return {"error": f"HTTP {error.code}"}


def main():
    for raster in rasters():
        print(json.dumps({"raster": raster, **statistics(raster)}), flush=True)


if __name__ == "__main__":
    main()
