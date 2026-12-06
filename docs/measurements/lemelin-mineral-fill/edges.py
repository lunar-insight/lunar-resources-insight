"""Values next to the fill, against values a few pixels further out.

If the 2048 to 512 ppd resampling had averaged fill with data, the pixels
next to a gap would hold mixtures of the fill and the ground beside it: lower
plagioclase, higher clinopyroxene. For each window, prints the mean of each
mineral over the data pixels at a distance of 1, 2, 3, 5 and 10 pixels from
the fill (8-connected), and the count of values that are not multiples of
0.1 wt%.

Usage: python edges.py <data dir>
"""
import sys

import numpy as np
from osgeo import gdal
from scipy import ndimage

from scan import MINERALS, SIGNATURE, mineral_files

gdal.UseExceptions()

PPD = 512
# (name, west, north, east, south) in degrees: strips of the scan's largest
# fill regions, and the gap at 180 degrees.
WINDOWS = [
    ("-111E strip", -112, 0, -110, -2),
    ("64.5E strip", 63.5, 2, 65.5, 0),
    ("165.5E strip", 165, 2, 167, 0),
    ("28.5E strip", 28, 2, 30, 0),
    ("180 gap", 179, 3, 180, 1.5),
]
DISTANCES = (1, 2, 3, 5, 10)


def main():
    datasets = {k: gdal.Open(f) for k, f in mineral_files(sys.argv[1]).items()}
    for name, west, north, east, south in WINDOWS:
        x0, y0 = int((west + 180) * PPD), int((50 - north) * PPD)
        w, h = int((east - west) * PPD), int((north - south) * PPD)
        values = {k: ds.GetRasterBand(1).ReadAsArray(x0, y0, w, h) for k, ds in datasets.items()}
        fill = np.logical_and.reduce([np.rint(values[k] * 10) == s for k, s in zip(MINERALS, SIGNATURE)])
        distance = ndimage.distance_transform_cdt(~fill, metric="chessboard")
        off_grid = sum(int((np.abs(v * 10 - np.rint(v * 10)) > 1e-3).sum()) for v in values.values())
        print(f"{name}: fill {int(fill.sum())} of {fill.size}, values off the 0.1 grid {off_grid}")
        for d in DISTANCES:
            ring = distance == d
            means = ", ".join(f"{k} {values[k][ring].mean():.2f}" for k in MINERALS)
            print(f"  distance {d:>2} ({int(ring.sum())} px): {means}")


if __name__ == "__main__":
    main()
