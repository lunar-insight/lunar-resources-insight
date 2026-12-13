"""Compare the COGs mask_fill.sh writes with the COGs it read, pixel by pixel.

Every pixel must either keep its exact bits, or be fill on the input
(scan.py's SIGNATURE on all four maps) and -9999 on the output. Also compares
size, geotransform, CRS, NoData and block size, and lists the overviews.

Usage: python verify.py <input dir> <output dir> [processes]
  <input dir> holds <Mineral>/<mineral>_kaguya_mi_lemelin2016_COG.tif,
  <output dir> holds <mineral>_kaguya_mi_lemelin2016_COG.tif.
"""
import sys
from multiprocessing import Pool

import numpy as np
from osgeo import gdal

from scan import BLOCK, SIGNATURE

gdal.UseExceptions()

MINERALS = ("plagioclase", "clinopyroxene", "orthopyroxene", "olivine")
CHUNK_COLUMNS = 18432


def paths(input_dir, output_dir):
    return (
        [f"{input_dir}/{m.capitalize()}/{m}_kaguya_mi_lemelin2016_COG.tif" for m in MINERALS],
        [f"{output_dir}/{m}_kaguya_mi_lemelin2016_COG.tif" for m in MINERALS],
    )


def compare_rows(task):
    input_dir, output_dir, y, rows = task
    gdal.SetCacheMax(32 * 1024 * 1024)
    inputs, outputs = paths(input_dir, output_dir)
    old_ds = [gdal.Open(p) for p in inputs]
    new_ds = [gdal.Open(p) for p in outputs]
    width = old_ds[0].RasterXSize
    counts = np.zeros((len(MINERALS), 3), np.int64)  # same bits, fill to NoData, wrong
    for x in range(0, width, CHUNK_COLUMNS):
        w = min(CHUNK_COLUMNS, width - x)
        old = [d.GetRasterBand(1).ReadAsArray(x, y, w, rows) for d in old_ds]
        new = [d.GetRasterBand(1).ReadAsArray(x, y, w, rows) for d in new_ds]
        fill = np.logical_and.reduce([np.rint(a * 10) == s for a, s in zip(old, SIGNATURE)])
        for i, (a, b) in enumerate(zip(old, new)):
            same = a.view(np.uint32) == b.view(np.uint32)
            masked = fill & (b == -9999)
            counts[i, 0] += int((same & ~fill).sum())
            counts[i, 1] += int(masked.sum())
            counts[i, 2] += int((~(same & ~fill) & ~masked).sum())
    return counts


def describe(ds):
    band = ds.GetRasterBand(1)
    return (
        (ds.RasterXSize, ds.RasterYSize),
        ds.GetGeoTransform(),
        ds.GetSpatialRef().GetAuthorityName(None), ds.GetSpatialRef().GetAuthorityCode(None),
        band.GetNoDataValue(),
        tuple(band.GetBlockSize()),
        band.DataType,
    )


def main():
    input_dir, output_dir = sys.argv[1], sys.argv[2]
    processes = int(sys.argv[3]) if len(sys.argv) > 3 else 4
    inputs, outputs = paths(input_dir, output_dir)
    for m, i, o in zip(MINERALS, inputs, outputs):
        di, do = gdal.Open(i), gdal.Open(o)
        print(m, "metadata equal:", describe(di) == describe(do))
        if describe(di) != describe(do):
            print("  input ", describe(di))
            print("  output", describe(do))
        band = do.GetRasterBand(1)
        print("  overviews:", [(band.GetOverview(k).XSize, band.GetOverview(k).YSize) for k in range(band.GetOverviewCount())])
        print("  layout:", do.GetMetadata("IMAGE_STRUCTURE"))
    height = gdal.Open(inputs[0]).RasterYSize
    tasks = [(input_dir, output_dir, y, min(BLOCK, height - y)) for y in range(0, height, BLOCK)]
    total = np.zeros((len(MINERALS), 3), np.int64)
    with Pool(processes) as pool:
        for done, c in enumerate(pool.imap_unordered(compare_rows, tasks), 1):
            total += c
            if done % 10 == 0 or done == len(tasks):
                print(f"{done}/{len(tasks)} block rows", flush=True)
    print("mineral, same bits, fill to NoData, other")
    for m, (same, masked, wrong) in zip(MINERALS, total):
        print(f"{m}, {same}, {masked}, {wrong}")
    sys.exit(1 if total[:, 2].any() or len(set(total[:, 1])) != 1 else 0)


if __name__ == "__main__":
    main()
