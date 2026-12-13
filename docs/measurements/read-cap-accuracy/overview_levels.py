# Shi FeO, 200 km circle at 60°S 40°E: each overview level against the native pixels. Reads the file directly; writes nothing.
#   table          area mean and coverage inside the circle, read from each level
#   cells <level>  that level's cells against the native pixels under them: full and partly filled cells, their means and ground
#   edges          native pixels at the top of the range (24 wt%) and those bordering a gap
# Pixels count when their center lies inside the circle, weighted by the cosine of their latitude.
import json, math, sys, time
import numpy as np
import rasterio
from rasterio.windows import Window

NAME = '/data/compounds/feo/feo_kaguya_mi_shi2026_COG.tif'
R = 1737400.0
LON0, LAT0, RADIUS = 40.0, -60.0, 200_000.0
DEADLINE = time.time() + 400
MODE = sys.argv[1] if len(sys.argv) > 1 else 'table'


def check_deadline():
    if time.time() > DEADLINE:
        raise SystemExit('run limit reached')


def window_of(d):
    """Rows and columns of a dataset covering the circle, with a margin."""
    degrees = math.degrees(RADIUS / R) * 1.05
    cos_lat = max(math.cos(math.radians(min(abs(LAT0) + degrees, 89.9))), 0.01)
    col0 = max(0, int((LON0 - degrees / cos_lat - d.bounds.left) / d.transform.a))
    col1 = min(d.width, int((LON0 + degrees / cos_lat - d.bounds.left) / d.transform.a) + 1)
    row0 = max(0, int((d.bounds.top - (LAT0 + degrees)) / -d.transform.e))
    row1 = min(d.height, int((d.bounds.top - (LAT0 - degrees)) / -d.transform.e) + 1)
    return row0, row1, col0, col1


def centers(d, row0, row1, col0, col1):
    """Whether each cell center lies inside the circle, and each cell's ground weight."""
    lam = np.radians(d.transform.c + (np.arange(col0, col1) + 0.5) * d.transform.a)[None, :]
    phi = np.radians(d.transform.f + (np.arange(row0, row1) + 0.5) * d.transform.e)[:, None]
    inside = np.sin(phi) * math.sin(math.radians(LAT0)) + np.cos(phi) * math.cos(math.radians(LAT0)) * np.cos(lam - math.radians(LON0)) \
        >= math.cos(RADIUS / R)
    return inside, np.broadcast_to(np.cos(phi), inside.shape)


if MODE == 'table':
    with rasterio.open(NAME) as d:
        factors = d.overviews(1)
    for level, factor in enumerate(factors):
        check_deadline()
        with rasterio.open(NAME, overview_level=level) as o:
            row0, row1, col0, col1 = window_of(o)
            data = o.read(1, window=Window(col0, row0, col1 - col0, row1 - row0), masked=True)
            inside, weight = centers(o, row0, row1, col0, col1)
            valid = inside & ~np.ma.getmaskarray(data)
            print(json.dumps({'level': level, 'factor': factor, 'mean': float((data.data[valid] * weight[valid]).sum() / weight[valid].sum()),
                              'coverage': 100 * float(weight[valid].sum() / weight[inside].sum())}))

elif MODE == 'edges':
    TOP = 24.0
    with rasterio.open(NAME) as d:
        row0, row1, col0, col1 = window_of(d)
        sums = dict.fromkeys(['all', 'no_top', 'no_gap_edge'], 0.0)
        weights = dict.fromkeys(sums, 0.0)
        top_pixels = top_on_edge = valid_pixels = 0
        band = 512
        for r in range(row0, row1, band):
            check_deadline()
            r_start, r_end = max(row0, r - 1), min(row1, r + band + 1)
            data = d.read(1, window=Window(col0, r_start, col1 - col0, r_end - r_start), masked=True)
            valid = ~np.ma.getmaskarray(data)
            gap = ~valid
            near_gap = np.zeros_like(gap)
            near_gap[1:] |= gap[:-1]; near_gap[:-1] |= gap[1:]; near_gap[:, 1:] |= gap[:, :-1]; near_gap[:, :-1] |= gap[:, 1:]
            keep = slice(r - r_start, r - r_start + min(band, row1 - r))
            data, valid, near_gap = data[keep], valid[keep], near_gap[keep]
            inside, weight = centers(d, r, r + data.shape[0], col0, col1)
            v = inside & valid
            top = v & (data.data >= TOP - 1e-6)
            edge = v & near_gap
            for key, where in (('all', v), ('no_top', v & ~top), ('no_gap_edge', v & ~edge)):
                sums[key] += float((data.data[where] * weight[where]).sum())
                weights[key] += float(weight[where].sum())
            valid_pixels += int(v.sum()); top_pixels += int(top.sum()); top_on_edge += int((top & edge).sum())
        print(json.dumps({'valid_pixels': valid_pixels, 'top_share_pct': 100 * top_pixels / valid_pixels,
                          'top_on_gap_edge_pct': 100 * top_on_edge / max(top_pixels, 1), 'means': {k: sums[k] / weights[k] for k in sums}}))

elif MODE == 'cells':
    LEVEL = int(sys.argv[2])
    with rasterio.open(NAME) as d, rasterio.open(NAME, overview_level=LEVEL) as o:
        f = round(o.transform.a / d.transform.a)
        orow0, orow1, ocol0, ocol1 = window_of(o)
        h, w = orow1 - orow0, ocol1 - ocol0
        over = o.read(1, window=Window(ocol0, orow0, w, h), masked=True)
        over_valid = ~np.ma.getmaskarray(over)
        count, total = np.zeros((h, w)), np.zeros((h, w))
        band = 64
        for r in range(0, h, band):
            check_deadline()
            rows = min(band, h - r)
            nat = d.read(1, window=Window(ocol0 * f, (orow0 + r) * f, w * f, rows * f), masked=True)
            nat_valid = ~np.ma.getmaskarray(nat)
            shape = (rows, f, w, f)
            count[r:r + rows] = nat_valid.reshape(shape).sum(axis=(1, 3))
            total[r:r + rows] = np.where(nat_valid, nat.data, 0).reshape(shape).sum(axis=(1, 3))
        share = count / (f * f)
        inside, weight = centers(o, orow0, orow1, ocol0, ocol1)
        partial = inside & over_valid & (share > 0) & (share < 1)
        full = inside & over_valid & (share >= 1)

        def overview_mean(where):
            return float((over.data[where] * weight[where]).sum() / weight[where].sum())

        def native_mean(where):
            return float((total * weight)[where].sum() / (count * weight)[where].sum())

        print(json.dumps({
            'level': LEVEL, 'factor': f,
            'full_cells': {'overview_mean': overview_mean(full), 'native_mean': native_mean(full)},
            'partial_cells': {'overview_mean': overview_mean(partial), 'native_mean': native_mean(partial)},
            'partial_share_of_overview_ground_pct': 100 * float((weight * partial).sum() / (weight * (inside & over_valid)).sum()),
            'partial_share_of_native_ground_pct': 100 * float((share * weight * partial).sum() / (share * weight * inside).sum()),
        }))
