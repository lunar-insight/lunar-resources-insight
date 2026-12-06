"""Tables and map from the counts scan.py writes.

Usage: python report.py <scan.npz> <map.png>

Prints totals, the fill regions (8-connected groups of 1/16 degree cells
holding fill pixels) and the quadruples Lemelin holds where Shi FeO is NoData.
Writes a map of the fill and of Shi FeO's NoData at 1/4 degree.
"""
import sys

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
from matplotlib.colors import ListedColormap
from scipy import ndimage

from scan import CELL, HEIGHT, SIGNATURE, WIDTH, decode, quadruple_keys

PPD = 512
RADIUS_KM = 1737.4
PIXEL_KM = RADIUS_KM * np.pi / 180 / PPD
TOTAL = WIDTH * HEIGHT


def cell_area_factor():
    # Mean cosine of latitude over each cell row's 32 pixel rows.
    rows = np.arange(HEIGHT) + 0.5
    cos = np.cos(np.radians(50 - rows / PPD))
    return cos.reshape(-1, CELL).mean(axis=1)


def km2(counts, cos_rows):
    return float((counts * cos_rows[:, None]).sum() * PIXEL_KM ** 2)


def lon(column_cells):
    return -180 + column_cells * CELL / PPD


def lat(row_cells):
    return 50 - row_cells * CELL / PPD


def main():
    data = np.load(sys.argv[1])
    out_png = sys.argv[2]
    sig = data["sig"].astype(np.int64)
    shi_nd = data["shi_nd"].astype(np.int64)
    both = data["sig_shi_nd"].astype(np.int64)
    cos_rows = cell_area_factor()

    n_sig, n_shi, n_both = int(sig.sum()), int(shi_nd.sum()), int(both.sum())
    print(f"pixels: {TOTAL}")
    print(f"fill pixels: {n_sig} ({100 * n_sig / TOTAL:.3f}%), {km2(sig, cos_rows):.0f} km2")
    print(f"Shi FeO NoData pixels in 50N-50S: {n_shi} ({100 * n_shi / TOTAL:.3f}%), {km2(shi_nd, cos_rows):.0f} km2")
    print(f"fill and Shi NoData: {n_both} ({100 * n_both / n_sig:.2f}% of fill, {100 * n_both / n_shi:.2f}% of Shi NoData)")
    print(f"plagioclase 0: {int(data['plag0'].sum())}, of which fill {n_sig}, other {int(data['plag0'].sum()) - n_sig}")
    print(f"all four 0: {int(data['zero4'].sum())}")
    print(f"sum off 100 by more than 0.01: {int(data['sum_off'].sum())}")
    print(f"lossy chunks: {len(data['lossy_chunks'])}")

    print("\nquadruples where Shi FeO is NoData (plag, cpx, opx, ol), share of those pixels:")
    total_q = int(data["shi_nd_quadruple_total"])
    for k, n in zip(data["shi_nd_quadruple_keys"][:10], data["shi_nd_quadruple_counts"][:10]):
        print(f"  {decode(k)}: {n} ({100 * n / total_q:.2f}%)")

    mode = data["block_mode"]
    sig_key = int(quadruple_keys([np.array(v) for v in SIGNATURE]))
    share = mode[..., 1] / (512 * 512)
    other = (mode[..., 0] != sig_key) & (share >= 0.5)
    print(f"\nblocks whose most frequent quadruple is the fill: {int(((mode[..., 0] == sig_key)).sum())}")
    print(f"blocks where another quadruple covers half or more: {int(other.sum())}")
    for r, c in zip(*np.nonzero(other)):
        print(f"  block at {-180 + c}..{-179 + c} lon, {50 - r}..{49 - r} lat: {decode(mode[r, c, 0])} on {100 * share[r, c]:.1f}%")

    labels, count = ndimage.label(sig > 0, structure=np.ones((3, 3)))
    index = np.arange(1, count + 1)
    pixels = ndimage.sum(sig, labels, index).astype(np.int64)
    in_shi = ndimage.sum(both, labels, index).astype(np.int64)
    boxes = ndimage.find_objects(labels)
    order = np.argsort(-pixels)
    print(f"\nfill regions: {count}")
    print(f"regions of under 100 pixels: {int((pixels < 100).sum())}, holding {int(pixels[pixels < 100].sum())} pixels")
    print("largest regions: pixels, km2, lon range, lat range, share in Shi NoData")
    for i in order[:25]:
        rs, cs = boxes[i]
        region = labels == i + 1
        area = km2(np.where(region, sig, 0), cos_rows)
        print(
            f"  {pixels[i]}, {area:.0f}, {lon(cs.start):.2f}..{lon(cs.stop):.2f}, "
            f"{lat(rs.stop):.2f}..{lat(rs.start):.2f}, {100 * in_shi[i] / pixels[i]:.1f}%"
        )
    lone = pixels < 100
    print(f"pixels of regions under 100 pixels in Shi NoData: {int(in_shi[lone].sum())} of {int(pixels[lone].sum())}")

    print("\nfill pixels per 10 degrees of latitude:")
    for top in range(50, -50, -10):
        r0, r1 = (50 - top) * PPD // CELL, (60 - top) * PPD // CELL
        print(f"  {top}..{top - 10}: {int(sig[r0:r1].sum())}")
    print("fill pixels per 30 degrees of longitude:")
    for west in range(-180, 180, 30):
        c0, c1 = (west + 180) * PPD // CELL, (west + 210) * PPD // CELL
        print(f"  {west}..{west + 30}: {int(sig[:, c0:c1].sum())}")

    f = 8  # 1/16 degree cells to 1/4 degree
    def coarse(a):
        return a.reshape(a.shape[0] // f, f, a.shape[1] // f, f).sum(axis=(1, 3))
    fill_c, shi_c = coarse(sig) > 0, coarse(shi_nd) > 0
    classes = np.zeros(fill_c.shape, np.uint8)
    classes[shi_c & ~fill_c] = 1
    classes[fill_c & ~shi_c] = 2
    classes[fill_c & shi_c] = 3
    fig, ax = plt.subplots(figsize=(14.4, 4.6), dpi=100)
    ax.imshow(
        classes,
        cmap=ListedColormap(["#f2f2f2", "#4a90d9", "#d94a4a", "#222222"]),
        vmin=0, vmax=3, extent=(-180, 180, -50, 50), interpolation="nearest",
    )
    ax.set_xticks(range(-180, 181, 30))
    ax.set_yticks(range(-50, 51, 10))
    ax.set_title("Lemelin 2016 fill (plag 0, cpx 70, opx 20, ol 10) and Shi 2026 FeO NoData, 1/4 degree cells")
    handles = [
        plt.Rectangle((0, 0), 1, 1, color=c) for c in ("#222222", "#d94a4a", "#4a90d9")
    ]
    ax.legend(handles, ["Both", "Lemelin fill only", "Shi NoData only"], loc="lower left", fontsize=8)
    fig.tight_layout()
    fig.savefig(out_png)
    print(f"\nmap: {out_png}")


if __name__ == "__main__":
    main()
