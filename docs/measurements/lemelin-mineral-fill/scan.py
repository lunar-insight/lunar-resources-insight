"""Full-resolution scan of the four Lemelin 2016 mineral COGs and Shi 2026 FeO.

Reads every pixel between 50N and 50S in chunks of 512 rows by 18432 columns
and writes, per 32 x 32 pixel cell (1/16 degree), the counts that
report.py turns into the README's tables and map:

- sig: pixels holding plagioclase 0, clinopyroxene 70, orthopyroxene 20 and
  olivine 10 wt% exactly.
- shi_nd: pixels where Shi FeO is NoData.
- sig_shi_nd: pixels that are both.
- zero4: pixels where all four minerals are 0.
- sum_off: pixels whose four values do not sum to 100 within 0.01.
- plag0: pixels where plagioclase is 0.

It also counts, over the whole file, the mineral quadruples found where Shi
FeO is NoData, and per 512 x 512 block the most frequent quadruple and its
count. Quadruples are keys of the four values in tenths of wt%, which the
files hold without loss (checked per chunk; a chunk that fails is listed).

Usage: python scan.py <data dir> <output.npz> [processes]
  <data dir> holds minerals/<Mineral>/ and compounds/feo/, as the tiler's.
"""
import sys
from collections import Counter
from multiprocessing import Pool

import numpy as np
from osgeo import gdal

gdal.UseExceptions()

# Keyed in the order of SIGNATURE.
MINERALS = {"plag": "plagioclase", "cpx": "clinopyroxene", "opx": "orthopyroxene", "ol": "olivine"}


def mineral_files(data_dir):
    return {
        k: f"{data_dir}/minerals/{m.capitalize()}/{m}_kaguya_mi_lemelin2016_COG.tif"
        for k, m in MINERALS.items()
    }


def shi_feo_file(data_dir):
    return f"{data_dir}/compounds/feo/feo_kaguya_mi_shi2026_COG.tif"


WIDTH, HEIGHT = 184320, 51200
BLOCK = 512
CHUNK_COLUMNS = 18432
CELL = 32
# Shi FeO starts at 65N, Lemelin at 50N, on the same 512 ppd grid.
SHI_ROW_OFFSET = 15 * 512
SIGNATURE = (0, 700, 200, 100)
COUNTS = ("sig", "shi_nd", "sig_shi_nd", "zero4", "sum_off", "plag0")


def quadruple_keys(tenths):
    p, c, o, l = (t.astype(np.int64) for t in tenths)
    return ((p * 1001 + c) * 1001 + o) * 1001 + l


def decode(key):
    key = int(key)
    l = key % 1001
    key //= 1001
    o = key % 1001
    key //= 1001
    c = key % 1001
    return (key // 1001 / 10, c / 10, o / 10, l / 10)


def cell_sum(mask):
    rows, cols = mask.shape
    return mask.reshape(rows // CELL, CELL, cols // CELL, CELL).sum(axis=(1, 3), dtype=np.uint32)


def scan_block_row(task):
    data_dir, block_row = task
    gdal.SetCacheMax(32 * 1024 * 1024)
    datasets = {k: gdal.Open(f) for k, f in mineral_files(data_dir).items()}
    shi = gdal.Open(shi_feo_file(data_dir))
    y = block_row * BLOCK
    cells = {k: np.zeros((BLOCK // CELL, WIDTH // CELL), np.uint32) for k in COUNTS}
    block_mode = np.zeros((WIDTH // BLOCK, 2), np.int64)
    shi_nd_quadruples = Counter()
    lossy_chunks = []
    for x in range(0, WIDTH, CHUNK_COLUMNS):
        values = {
            k: ds.GetRasterBand(1).ReadAsArray(x, y, CHUNK_COLUMNS, BLOCK)
            for k, ds in datasets.items()
        }
        feo = shi.GetRasterBand(1).ReadAsArray(x, y + SHI_ROW_OFFSET, CHUNK_COLUMNS, BLOCK)
        tenths = [np.rint(values[k] * 10) for k in MINERALS]
        if any(np.abs(values[k] * 10 - t).max() > 1e-3 for k, t in zip(MINERALS, tenths)):
            lossy_chunks.append((block_row, x))
        sig = np.logical_and.reduce([t == s for t, s in zip(tenths, SIGNATURE)])
        shi_nd = feo == -9999
        total = values["plag"] + values["cpx"] + values["opx"] + values["ol"]
        masks = {
            "sig": sig,
            "shi_nd": shi_nd,
            "sig_shi_nd": sig & shi_nd,
            "zero4": np.logical_and.reduce([t == 0 for t in tenths]),
            "sum_off": np.abs(total - 100) > 0.01,
            "plag0": tenths[0] == 0,
        }
        c0 = x // CELL
        for k, m in masks.items():
            cells[k][:, c0:c0 + CHUNK_COLUMNS // CELL] = cell_sum(m)
        keys = quadruple_keys(tenths)
        if shi_nd.any():
            u, n = np.unique(keys[shi_nd], return_counts=True)
            shi_nd_quadruples.update(dict(zip(u.tolist(), n.tolist())))
        for b in range(CHUNK_COLUMNS // BLOCK):
            u, n = np.unique(keys[:, b * BLOCK:(b + 1) * BLOCK], return_counts=True)
            i = int(np.argmax(n))
            block_mode[x // BLOCK + b] = (u[i], n[i])
    return block_row, cells, block_mode, shi_nd_quadruples, lossy_chunks


def main():
    data_dir, out = sys.argv[1], sys.argv[2]
    processes = int(sys.argv[3]) if len(sys.argv) > 3 else 4
    rows = HEIGHT // BLOCK
    cells = {k: np.zeros((HEIGHT // CELL, WIDTH // CELL), np.uint32) for k in COUNTS}
    block_mode = np.zeros((rows, WIDTH // BLOCK, 2), np.int64)
    shi_nd_quadruples = Counter()
    lossy = []
    with Pool(processes) as pool:
        for done, (r, c, m, q, l) in enumerate(pool.imap_unordered(scan_block_row, [(data_dir, r) for r in range(rows)]), 1):
            for k in COUNTS:
                cells[k][r * BLOCK // CELL:(r + 1) * BLOCK // CELL] = c[k]
            block_mode[r] = m
            shi_nd_quadruples.update(q)
            lossy.extend(l)
            print(f"{done}/{rows} block rows", flush=True)
    top = shi_nd_quadruples.most_common(50)
    np.savez_compressed(
        out,
        **cells,
        block_mode=block_mode,
        shi_nd_quadruple_keys=np.array([k for k, _ in top], np.int64),
        shi_nd_quadruple_counts=np.array([n for _, n in top], np.int64),
        shi_nd_quadruple_total=np.int64(sum(shi_nd_quadruples.values())),
        lossy_chunks=np.array(lossy, np.int64).reshape(-1, 2),
    )
    print("lossy chunks:", len(lossy))
    for k, n in top[:15]:
        print(decode(k), n)


if __name__ == "__main__":
    main()
