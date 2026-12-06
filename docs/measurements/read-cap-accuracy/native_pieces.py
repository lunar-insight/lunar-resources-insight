# A circle's statistics from native pixels read in pieces, against the read the Feature Inspector sends today.
# Runs inside a container of the tiler image (tiler at 127.0.0.1:8000, data read-only at /data). Writes nothing.
#
# Args: <file> <lon> <lat> <radius km> <rows>x<cols> <requests at a time> <pieces per request> <cover_scale> <histogram> <arrays 0|1>
#       [bins per piece, default 1200]
#   <histogram>  "own": each piece's histogram spans its own lowest to highest value, and is spread over the merged bins in
#                proportion to overlap. "<lo>,<hi>": every piece's histogram spans that range.
#   <arrays>     1: also POST /cog/feature.npy per piece (one piece per request) and compute the native reference from the arrays.
#
# Pieces: the circle clipped to boxes of the file's own grid, aligned to its pixels, read with max_size above the box so no
# overview is read. Several pieces go in one request as a FeatureCollection. The merge weights each piece by its ground area
# times its coverage, as mergePartStatistics does.
import io, json, math, sys, threading, time, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor
import numpy as np
import rasterio

BASE = 'http://127.0.0.1:8000'
R = 1737.4  # km
MOON_CRS = 'IAU_2015:30100'
REFERENCE_BINS = 240_000
TIMEOUT_S = 30

path = sys.argv[1]
lon0, lat0, radius = map(float, sys.argv[2:5])
rows_per_piece, cols_per_piece = map(int, sys.argv[5].split('x'))
parallel, per_request, cover_scale = map(int, sys.argv[6:9])
histogram = sys.argv[9]
with_arrays = sys.argv[10] == '1'
FINE_BINS = int(sys.argv[11]) if len(sys.argv) > 11 else 1200
if with_arrays and histogram == 'own':
    raise SystemExit('arrays need a histogram range, for the reference histogram')
URL = f'/data/{path}'

with rasterio.open(URL) as d:
    X0, DX, Y0, DY, H = d.transform.c, d.transform.a, d.transform.f, -d.transform.e, d.height
    NODATA = d.nodata


def destination(bearing, distance):
    dd, t, p1, l1 = distance / R, math.radians(bearing), math.radians(lat0), math.radians(lon0)
    p2 = math.asin(math.sin(p1) * math.cos(dd) + math.cos(p1) * math.sin(dd) * math.cos(t))
    l2 = l1 + math.atan2(math.sin(t) * math.sin(dd), math.cos(dd) * math.cos(p1) - math.sin(p1) * math.sin(dd) * math.cos(t))
    return (math.degrees(l2), math.degrees(p2))


circle = [destination(360 * i / 1440, radius) for i in range(1440)]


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
    """km². Exact for edges along meridians and parallels; the circle's edges are dense."""
    s = 0.0
    for i, (l2, p2) in enumerate(poly):
        l1, p1 = poly[i - 1]
        s += math.radians(l2 - l1) * (math.sin(math.radians(p1)) + math.sin(math.radians(p2))) / 2
    return abs(s) * R * R


circle_area = area(circle)
lons, lats = [p[0] for p in circle], [p[1] for p in circle]
c0 = int((min(lons) - X0) / DX) // cols_per_piece * cols_per_piece
c1 = int((max(lons) - X0) / DX)
r0 = max(0, int((Y0 - max(lats)) / DY) // rows_per_piece * rows_per_piece)
r1 = min(H, int((Y0 - min(lats)) / DY) + 1)
pieces = []
for r in range(r0, r1, rows_per_piece):
    for c in range(c0, c1 + 1, cols_per_piece):
        box = (X0 + c * DX, Y0 - min(r + rows_per_piece, H) * DY, X0 + (c + cols_per_piece) * DX, Y0 - r * DY)
        poly = clip(circle, *box)
        if len(poly) >= 3 and area(poly) > 1e-6:
            pieces.append({'poly': poly, 'area': area(poly)})


def as_feature(poly):
    return {'type': 'Feature', 'properties': {}, 'geometry': {'type': 'Polygon', 'coordinates': [[list(p) for p in poly + poly[:1]]]}}


def post(route, body, params):
    request = urllib.request.Request(f'{BASE}{route}?{urllib.parse.urlencode(params)}', data=json.dumps(body).encode(),
                                     headers={'Content-Type': 'application/json'})
    started = time.time()
    with urllib.request.urlopen(request, timeout=TIMEOUT_S) as response:
        return response.read(), time.time() - started


BASE_PARAMS = [('url', URL), ('bidx', 1), ('coord_crs', MOON_CRS), ('max_size', max(rows_per_piece, cols_per_piece) + 2)]
STATS = [('histogram_bins', FINE_BINS), ('p', 15), ('p', 85), ('cover_scale', cover_scale)]
if histogram != 'own':
    STATS.append(('histogram_range', histogram))

lock = threading.Lock()
reference = {'sum': 0.0, 'w': 0.0, 'hist': np.zeros(REFERENCE_BINS), 'bytes': 0}
response_bytes = [0]
reference_range = (float(histogram.split(',')[0]), float(histogram.split(',')[1])) if histogram != 'own' else None


def read_arrays(piece):
    """The piece's native pixels as a .npy array, added to the area-weighted reference."""
    body, _ = post('/cog/feature.npy', as_feature(piece['poly']), BASE_PARAMS)
    arr = np.load(io.BytesIO(body), allow_pickle=False)
    values, in_shape = arr[0].astype('float64'), arr[-1] > 0
    top, bottom = max(p[1] for p in piece['poly']), min(p[1] for p in piece['poly'])
    row_lat = top - (np.arange(values.shape[0]) + 0.5) * (top - bottom) / values.shape[0]
    weight = np.broadcast_to(np.cos(np.radians(row_lat))[:, None], values.shape)
    valid = in_shape & np.isfinite(values) & (values != NODATA)
    counts, _ = np.histogram(values[valid], bins=REFERENCE_BINS, range=reference_range, weights=weight[valid])
    with lock:
        reference['sum'] += float((values[valid] * weight[valid]).sum())
        reference['w'] += float(weight[valid].sum())
        reference['hist'] += counts
        reference['bytes'] += len(body)


def read(group):
    body, seconds = post('/cog/statistics', {'type': 'FeatureCollection', 'features': [as_feature(p['poly']) for p in group]},
                         BASE_PARAMS + STATS)
    with lock:
        response_bytes[0] += len(body)
    for piece, feature in zip(group, json.loads(body)['features']):
        piece['stats'] = next(iter(feature['properties']['statistics'].values()))
    group[0]['seconds'] = seconds
    if with_arrays:
        for piece in group:
            read_arrays(piece)


groups = [pieces[i:i + per_request] for i in range(0, len(pieces), per_request)]
started = time.time()
with ThreadPoolExecutor(parallel) as pool:
    list(pool.map(read, groups))
wall = time.time() - started

read_ok = [p for p in pieces if p.get('stats', {}).get('count')]
weights = [p['area'] * p['stats']['valid_percent'] / 100 for p in read_ok]
ground = sum(weights)
mean = sum(w * p['stats']['mean'] for w, p in zip(weights, read_ok)) / ground
if histogram == 'own':
    edges = np.linspace(min(p['stats']['min'] for p in read_ok), max(p['stats']['max'] for p in read_ok), FINE_BINS + 1)
else:
    edges = np.array(read_ok[0]['stats']['histogram'][1], dtype='float64')
counts = np.zeros(len(edges) - 1)
dropped = 0
for w, p in zip(weights, read_ok):
    s = p['stats']
    c = np.array(s['histogram'][0], dtype='float64')
    dropped = max(dropped, 1 - c.sum() / s['valid_pixels'])
    if c.sum() <= 0:
        continue
    if histogram != 'own':
        counts += c * w / c.sum()
    elif s['min'] == s['max']:
        counts[min(len(counts) - 1, int(np.searchsorted(edges, s['min'], 'right')) - 1)] += w
    else:
        piece_edges = np.clip(np.array(s['histogram'][1], dtype='float64'), s['min'], s['max'])
        cumulative = np.concatenate([[0.0], np.cumsum(c)]) / c.sum()
        counts += np.diff(np.interp(edges, piece_edges, cumulative)) * w


def at_share(counts, edges, share):
    target, below = share * counts.sum(), 0.0
    for i, c in enumerate(counts):
        if c > 0 and below + c >= target:
            return edges[i] + (target - below) / c * (edges[i + 1] - edges[i])
        below += c
    return edges[-1]


def today():
    """The read the Feature Inspector sends: the circle in a local Lambert azimuthal equal-area projection, max_size 1024."""
    rm = R * 1000
    lam0, phi0 = math.radians(lon0), math.radians(lat0)

    def project(p):
        lam, phi = math.radians(p[0]), math.radians(p[1])
        k = math.sqrt(2 / (1 + math.sin(phi0) * math.sin(phi) + math.cos(phi0) * math.cos(phi) * math.cos(lam - lam0)))
        return [rm * k * math.cos(phi) * math.sin(lam - lam0),
                rm * k * (math.cos(phi0) * math.sin(phi) - math.sin(phi0) * math.cos(phi) * math.cos(lam - lam0))]

    ring = [project(destination(i, radius)) for i in range(360)]
    crs = f'+proj=laea +lat_0={lat0} +lon_0={lon0} +R={rm} +units=m +no_defs +type=crs'
    feature = {'type': 'Feature', 'properties': {}, 'geometry': {'type': 'Polygon', 'coordinates': [ring + ring[:1]]}}
    body, seconds = post('/cog/statistics', feature, [('url', URL), ('bidx', 1), ('max_size', 1024), ('coord_crs', crs), ('dst_crs', crs),
                                                      ('histogram_bins', 12), ('p', 15), ('p', 85)])
    return json.loads(body)['properties']['statistics']['b1'], seconds


times = [p['seconds'] for p in pieces if 'seconds' in p]
print(f'{path}, {radius:g} km circle at {lat0:g}, {lon0:g}')
print(f'  pieces: {len(pieces)} of {rows_per_piece} x {cols_per_piece} px in {len(groups)} requests, {parallel} at a time,'
      f' cover_scale {cover_scale}, histogram {histogram} in {FINE_BINS} bins; {wall:.1f} s, slowest request {max(times):.2f} s,'
      f' responses {response_bytes[0] / 1e6:.2f} MB')
print(f'  pieces: mean {mean:.4f}, coverage {100 * ground / circle_area:.2f}%, p15 {at_share(counts, edges, .15):.3f},'
      f' median {at_share(counts, edges, .5):.3f}, p85 {at_share(counts, edges, .85):.3f}; pixels outside the histogram {100 * dropped:.3f}% at most')
b, seconds = today()
print(f'  today:  mean {b["mean"]:.4f}, coverage {b["valid_percent"]:.2f}%, p15 {b["percentile_15"]:.3f}, median {b["median"]:.3f},'
      f' p85 {b["percentile_85"]:.3f}; {seconds:.2f} s')
if with_arrays and reference['w']:
    ref_edges = np.linspace(*reference_range, REFERENCE_BINS + 1)
    ref_mean = reference['sum'] / reference['w']
    print(f'  native: mean {ref_mean:.4f}, p15 {at_share(reference["hist"], ref_edges, .15):.3f}, median {at_share(reference["hist"], ref_edges, .5):.3f},'
          f' p85 {at_share(reference["hist"], ref_edges, .85):.3f}; arrays {reference["bytes"] / 1e6:.1f} MB')
    print(f'  pieces against native: {100 * (mean - ref_mean) / ref_mean:+.4f}%; today against native: {100 * (b["mean"] - ref_mean) / ref_mean:+.3f}%')
