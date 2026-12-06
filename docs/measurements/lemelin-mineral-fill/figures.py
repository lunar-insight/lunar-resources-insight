"""Full-resolution figures of each Lemelin 2016 mineral COG, with and without the fill.

For each mineral: pixel count, mean, pixels at 0, pixels at 100, minimum and
maximum, over all pixels and over the pixels that are not the fill (scan.py's
SIGNATURE on all four files). These are the figures the STAC items state.

Usage: python figures.py <data dir> [processes]
"""
import sys
from multiprocessing import Pool

import numpy as np
from osgeo import gdal

from scan import BLOCK, CHUNK_COLUMNS, HEIGHT, MINERALS, SIGNATURE, WIDTH, mineral_files

gdal.UseExceptions()

FIELDS = ("count", "sum", "zero", "hundred")


def figures_block_row(task):
    data_dir, block_row = task
    gdal.SetCacheMax(32 * 1024 * 1024)
    datasets = {k: gdal.Open(f) for k, f in mineral_files(data_dir).items()}
    y = block_row * BLOCK
    result = {
        (k, part): dict.fromkeys(FIELDS, 0) | {"min": np.inf, "max": -np.inf}
        for k in MINERALS for part in ("all", "data")
    }
    for x in range(0, WIDTH, CHUNK_COLUMNS):
        values = {
            k: ds.GetRasterBand(1).ReadAsArray(x, y, CHUNK_COLUMNS, BLOCK)
            for k, ds in datasets.items()
        }
        fill = np.logical_and.reduce(
            [np.rint(values[k] * 10) == s for k, s in zip(MINERALS, SIGNATURE)]
        )
        for k, v in values.items():
            for part, selected in (("all", v.ravel()), ("data", v[~fill])):
                r = result[(k, part)]
                r["count"] += selected.size
                r["sum"] += float(selected.sum(dtype=np.float64))
                r["zero"] += int((selected == 0).sum())
                r["hundred"] += int((selected == 100).sum())
                if selected.size:
                    r["min"] = min(r["min"], float(selected.min()))
                    r["max"] = max(r["max"], float(selected.max()))
    return result


def main():
    data_dir = sys.argv[1]
    processes = int(sys.argv[2]) if len(sys.argv) > 2 else 4
    total = {
        (k, part): dict.fromkeys(FIELDS, 0) | {"min": np.inf, "max": -np.inf}
        for k in MINERALS for part in ("all", "data")
    }
    rows = HEIGHT // BLOCK
    with Pool(processes) as pool:
        for done, result in enumerate(pool.imap_unordered(figures_block_row, [(data_dir, r) for r in range(rows)]), 1):
            for key, r in result.items():
                t = total[key]
                for f in FIELDS:
                    t[f] += r[f]
                t["min"] = min(t["min"], r["min"])
                t["max"] = max(t["max"], r["max"])
            print(f"{done}/{rows} block rows", flush=True)
    print("mineral, part, pixels, mean wt%, zero pixels (%), pixels at 100, min, max")
    for (k, part), t in total.items():
        print(
            f"{k}, {part}, {t['count']}, {t['sum'] / t['count']:.3f}, "
            f"{t['zero']} ({100 * t['zero'] / t['count']:.3f}%), {t['hundred']}, {t['min']}, {t['max']}"
        )


if __name__ == "__main__":
    main()
