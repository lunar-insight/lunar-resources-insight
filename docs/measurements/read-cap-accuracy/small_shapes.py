# A circle's statistics from today's read and from native pixels read in strips, against an exact reference.
# Runs inside a container of the tiler image (tiler at 127.0.0.1:8000, data read-only at /data). Writes nothing.
#
# Args: <file> <lon> <lat> <radius km> [rows per strip, default: 0.125 degrees of the file's rows, at least 1]
#
# Reference: the file's native pixels read directly, each weighted by the ground of the spherical cap it holds.
# A pixel crossing the cap's edge is split into 16 x 16 samples, each weighted by the cosine of its latitude.
# Strips: the circle clipped to boxes of <rows> x 4096 pixels of the file's grid, each box inset by 0.001 pixel so
# a read never reaches the next box's pixels; up to 32 strips per request, spread over 4 requests at a time.
# Each strip's histogram spans its own range in 300 bins; the merge spreads them over 1200 bins.
import json, math, sys, threading, time, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor
import numpy as np
import rasterio
from rasterio.windows import Window

BASE = 'http://127.0.0.1:8000'
R = 1737.4  # km
MOON_CRS = 'IAU_2015:30100'
STRIP_COLS, PER_REQUEST, PARALLEL, BINS, MERGED_BINS = 4096, 32, 4, 300, 1200
INSET = 0.001  # pixels
SAMPLES = 16

path = sys.argv[1]
lon0, lat0, radius = map(float, sys.argv[2:5])
URL = f'/data/{path}'

with rasterio.open(URL) as d:
    X0, DX, Y0, DY, W, H, NODATA = d.transform.c, d.transform.a, d.transform.f, -d.transform.e, d.width, d.height, d.nodata
ROWS = int(sys.argv[5]) if len(sys.argv) > 5 else max(1, round(0.125 / DY))


def destination(bearing, distance):
    dd, t, p1, l1 = distance / R, math.radians(bearing), math.radians(lat0), math.radians(lon0)
    p2 = math.asin(math.sin(p1) * math.cos(dd) + math.cos(p1) * math.sin(dd) * math.cos(t))
    l2 = l1 + math.atan2(math.sin(t) * math.sin(dd), math.cos(dd) * math.cos(p1) - math.sin(p1) * math.sin(dd) * math.cos(t))
    return (math.degrees(l2), math.degrees(p2))


circle = [destination(360 * i / 1440, radius) for i in range(1440)]
cap_area = 2 * math.pi * R * R * (1 - math.cos(radius / R))


def distance_km(lon, lat):
    """Great circle distance from the circle's center, numpy arrays in degrees."""
    p1, p2 = math.radians(lat0), np.radians(lat)
    dl = np.radians(lon - lon0)
    a = np.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * np.cos(p2) * np.sin(dl / 2) ** 2
    return 2 * R * np.arcsin(np.sqrt(np.minimum(a, 1)))


def weighted_quantiles(values, weights, shares):
    order = np.argsort(values)
    v, cw = values[order], np.cumsum(weights[order])
    return [float(v[min(len(v) - 1, np.searchsorted(cw, s * cw[-1]))]) for s in shares]


def reference():
    lons, lats = [p[0] for p in circle], [p[1] for p in circle]
    c0, c1 = max(0, int((min(lons) - X0) / DX) - 1), min(W, int((max(lons) - X0) / DX) + 2)
    r0, r1 = max(0, int((Y0 - max(lats)) / DY) - 1), min(H, int((Y0 - min(lats)) / DY) + 2)
    with rasterio.open(URL) as d:
        values = d.read(1, window=Window(c0, r0, c1 - c0, r1 - r0)).astype('float64')
    cols, rows = np.meshgrid(np.arange(c0, c1), np.arange(r0, r1))
    lon, lat = X0 + (cols + 0.5) * DX, Y0 - (rows + 0.5) * DY
    # Pixel ground in km²: exact between its parallels.
    top, bottom = np.radians(Y0 - rows * DY), np.radians(Y0 - (rows + 1) * DY)
    pixel_area = R * R * math.radians(DX) * (np.sin(top) - np.sin(bottom))
    d = distance_km(lon, lat)
    half_diagonal = 0.5 * math.hypot(math.radians(DX) * R, math.radians(DY) * R)
    share = (d < radius).astype('float64')
    edge = np.abs(d - radius) < half_diagonal * 1.01
    if edge.any():
        offsets = (np.arange(SAMPLES) + 0.5) / SAMPLES - 0.5
        ox, oy = np.meshgrid(offsets, offsets)
        sl = lon[edge][:, None] + ox.ravel()[None, :] * DX
        sp = lat[edge][:, None] + oy.ravel()[None, :] * DY
        cos = np.cos(np.radians(sp))
        share[edge] = ((distance_km(sl, sp) < radius) * cos).sum(axis=1) / cos.sum(axis=1)
    valid = np.isfinite(values) & (values != NODATA) & (share > 0)
    w = (share * pixel_area)[valid]
    v = values[valid]
    p15, median, p85 = weighted_quantiles(v, w, (0.15, 0.5, 0.85))
    return {'mean': float((v * w).sum() / w.sum()), 'coverage': 100 * float(w.sum()) / cap_area,
            'p15': p15, 'median': median, 'p85': p85}


def clip(poly, x0, y0, x1, y1):
    """Sutherland-Hodgman clip of a ring to a box, in degrees."""
    for inside, cut in (
        (lambda p: p[0] >= x0, lambda a, b: (x0, a[1] + (b[1] - a[1]) * (x0 - a[0]) / (b[0] - a[0]))),
        (lambda p: p[0] <= x1, lambda a, b: (x1, a[1] + (b[1] - a[1]) * (x1 - a[0]) / (b[0] - a[0]))),
        (lambda p: p[1] >= y0, lambda a, b: (a[0] + (b[0] - a[0]) * (y0 - a[1]) / (b[1] - a[1]), y0)),
        (lambda p: p[1] <= y1, lambda a, b: (a[0] + (b[0] - a[0]) * (y1 - a[1]) / (b[1] - a[1]), y1)),
    ):
        out = []
        for i, b in enumerate(poly):
            a = poly[i - 1]
            if inside(b):
                if not inside(a):
                    out.append(cut(a, b))
                out.append(b)
            elif inside(a):
                out.append(cut(a, b))
        poly = out
        if not poly:
            return []
    return poly


def area(poly):
    s = 0.0
    for i, (l2, p2) in enumerate(poly):
        l1, p1 = poly[i - 1]
        s += math.radians(l2 - l1) * (math.sin(math.radians(p1)) + math.sin(math.radians(p2))) / 2
    return abs(s) * R * R


def strips():
    lons, lats = [p[0] for p in circle], [p[1] for p in circle]
    c0 = max(0, int((min(lons) - X0) / DX)) // STRIP_COLS * STRIP_COLS
    c1 = min(W - 1, int((max(lons) - X0) / DX))
    r0 = max(0, int((Y0 - max(lats)) / DY)) // ROWS * ROWS
    r1 = min(H, int((Y0 - min(lats)) / DY) + 1)
    pieces = []
    for r in range(r0, r1, ROWS):
        for c in range(c0, c1 + 1, STRIP_COLS):
            rb, cb = min(r + ROWS, H), min(c + STRIP_COLS, W)
            box = (X0 + c * DX, Y0 - rb * DY, X0 + cb * DX, Y0 - r * DY)
            poly = clip(circle, *box)
            if len(poly) < 3:
                continue
            ys, xs = [p[1] for p in poly], [p[0] for p in poly]
            if max(ys) - min(ys) < 1e-4 or max(xs) - min(xs) < 1e-4:
                continue
            inset = {box[0]: box[0] + INSET * DX, box[2]: box[2] - INSET * DX}
            inset_y = {box[1]: box[1] + INSET * DY, box[3]: box[3] - INSET * DY}
            sent = [(inset.get(x, x), inset_y.get(y, y)) for x, y in poly]
            pieces.append({'poly': sent, 'area': area(poly), 'size': max(rb - r, cb - c)})
    return pieces


def post(body, params):
    request = urllib.request.Request(f'{BASE}/cog/statistics?{urllib.parse.urlencode(params)}', data=json.dumps(body).encode(),
                                     headers={'Content-Type': 'application/json'})
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.loads(response.read())


def as_feature(poly):
    return {'type': 'Feature', 'properties': {}, 'geometry': {'type': 'Polygon', 'coordinates': [[list(p) for p in poly + poly[:1]]]}}


def at_share(counts, edges, share):
    target, below = share * counts.sum(), 0.0
    for i, c in enumerate(counts):
        if c > 0 and below + c >= target:
            return edges[i] + (target - below) / c * (edges[i + 1] - edges[i])
        below += c
    return edges[-1]


def read_strips(pieces, cover_scale):
    per_request = max(1, min(PER_REQUEST, math.ceil(len(pieces) / PARALLEL)))
    groups = [pieces[i:i + per_request] for i in range(0, len(pieces), per_request)]
    params = [('url', URL), ('bidx', 1), ('coord_crs', MOON_CRS), ('max_size', max(p['size'] for p in pieces) + 2),
              ('cover_scale', cover_scale), ('histogram_bins', BINS)]
    results = {}

    def read(index):
        body = post({'type': 'FeatureCollection', 'features': [as_feature(p['poly']) for p in groups[index]]}, params)
        results[index] = [next(iter(f['properties']['statistics'].values())) for f in body['features']]

    started = time.time()
    with ThreadPoolExecutor(PARALLEL) as pool:
        list(pool.map(read, range(len(groups))))
    seconds = time.time() - started
    read_ok = [(p, s) for i, g in enumerate(groups) for p, s in zip(g, results[i]) if s.get('count')]
    weights = np.array([p['area'] * s['valid_percent'] / 100 for p, s in read_ok])
    mean = float(sum(w * s['mean'] for w, (_, s) in zip(weights, read_ok)) / weights.sum())
    edges = np.linspace(min(s['min'] for _, s in read_ok), max(s['max'] for _, s in read_ok), MERGED_BINS + 1)
    counts = np.zeros(MERGED_BINS)
    for w, (_, s) in zip(weights, read_ok):
        c = np.array(s['histogram'][0], dtype='float64')
        if c.sum() <= 0:
            continue
        if s['min'] == s['max']:
            counts[min(MERGED_BINS - 1, int(np.searchsorted(edges, s['min'], 'right')) - 1)] += w
        else:
            piece_edges = np.clip(np.array(s['histogram'][1], dtype='float64'), s['min'], s['max'])
            cumulative = np.concatenate([[0.0], np.cumsum(c)]) / c.sum()
            counts += np.diff(np.interp(edges, piece_edges, cumulative)) * w
    return {'mean': mean, 'coverage': 100 * float(weights.sum()) / cap_area, 'p15': at_share(counts, edges, .15),
            'median': at_share(counts, edges, .5), 'p85': at_share(counts, edges, .85), 'seconds': seconds,
            'requests': len(groups), 'strips': len(pieces)}


def today():
    """The read the Feature Inspector sends: the circle in a local Lambert azimuthal equal-area projection, max_size 1024."""
    rm = R * 1000
    lam0, phi0 = math.radians(lon0), math.radians(lat0)

    def project(p):
        lam, phi = math.radians(p[0]), math.radians(p[1])
        k = math.sqrt(2 / (1 + math.sin(phi0) * math.sin(phi) + math.cos(phi0) * math.cos(phi) * math.cos(lam - lam0)))
        return [rm * k * math.cos(phi) * math.sin(lam - lam0),
                rm * k * (math.cos(phi0) * math.sin(phi) - math.sin(phi0) * math.cos(phi) * math.cos(lam - lam0))]

    ring = [project(p) for p in circle]
    crs = f'+proj=laea +lat_0={lat0} +lon_0={lon0} +R={rm} +units=m +no_defs +type=crs'
    started = time.time()
    b = post(as_feature_xy(ring), [('url', URL), ('bidx', 1), ('max_size', 1024), ('coord_crs', crs), ('dst_crs', crs),
                                   ('histogram_bins', 12), ('p', 15), ('p', 85)])['properties']['statistics']['b1']
    return {'mean': b['mean'], 'coverage': b['valid_percent'], 'p15': b['percentile_15'], 'median': b['median'],
            'p85': b['percentile_85'], 'seconds': time.time() - started}


def as_feature_xy(ring):
    return {'type': 'Feature', 'properties': {}, 'geometry': {'type': 'Polygon', 'coordinates': [ring + ring[:1]]}}


lons = [p[0] for p in circle]
lats = [p[1] for p in circle]
box_px = max((max(lons) - min(lons)) / DX, (max(lats) - min(lats)) / DY)
ref = reference()
print(f'{path}, {radius:g} km circle at {lat0:g}, {lon0:g}: box {box_px:.0f} px on the longer side, strips of {ROWS} rows')


def line(name, r, extra=''):
    error = 100 * (r['mean'] - ref['mean']) / ref['mean'] if ref['mean'] else float('nan')
    print(f'  {name:<10} mean {r["mean"]:.4f} ({error:+.3f}%), coverage {r["coverage"]:.2f}%, p15 {r["p15"]:.3f},'
          f' median {r["median"]:.3f}, p85 {r["p85"]:.3f}{extra}')


line('reference', {**ref, 'mean': ref['mean']})
t = today()
line('today', t, f'; {t["seconds"]:.2f} s')
pieces = strips()
for scale in (1, 10):
    s = read_strips(pieces, scale)
    line(f'strips cs{scale}', s, f'; {s["seconds"]:.2f} s, {s["strips"]} strips in {s["requests"]} requests')
