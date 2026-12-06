# Shape statistics over the read cap

Accuracy and cost of shape statistics on files fine enough that a shape is
more than 1024 file pixels across, where the capped read (`max_size=1024`)
uses an overview. Covers why that read drifts from the native pixels on files
with nodata gaps, and a read of native pixels in pieces through the stock
tiler.

## Findings

**Overviews drift next to nodata.** GDAL's AVERAGE overviews take each level
from the level below, averaging its four cells equally however many native
pixels hold data under each. Along the nodata stripes between Kaguya orbit
strips, a partly filled cell then holds a value other than the mean of its
pixels, and a statistic counts it as a whole cell. Full cells read exactly.
The drift grows with the level read. On a 200 km circle at 60°S, today's read
is 2.35% high on Shi FeO and 6.34% high on Shi TiO2.

**Overviews narrow the percentiles.** Averaging pixels into cells pulls
values toward the mean. On the FeO circle at 60°S, today's p15 is 5.171
against 4.820 native and p85 6.831 against 7.050. Measured on Shi files only,
which hold gaps.

**Native pixels read in pieces match the native pixels.** The shape clipped to
bands of the file's own grid, each read with `max_size` above its size, and
merged by ground area times coverage: the mean is within 0.004% of the native
mean on every circle of 100 km or more and within 0.010% on a 20 km circle,
coverage within 0.01 point. With each band's histogram over its own lowest to
highest value, spread over the merged bins in proportion to overlap, p15,
median and p85 are within 0.003 of the native ones on FeO. A pile of equal
values inside one fine bin is spread by interpolation: TiO2, mostly exact
zeros, gives a median of 0.008 against 0.

**Three settings make it fast enough.**

- `cover_scale=1` is about 3.5 times faster than the default, 10, and gives
  the same values on shapes several thousand pixels across. The tiler
  rasterizes the shape at `cover_scale` × `cover_scale` per pixel with every
  touched cell counted, so at 1 a pixel the outline touches counts whole. On
  shapes under about 2000 pixels across that rim moves the mean by up to
  0.06%, and 10 keeps it within 0.007%.
- Bands of 64 rows remove the error of counting every pixel in a piece
  equally while the cosine of latitude varies across it: squares of 1024
  pixels read +0.039% at 60°S.
- Several bands per request, as a FeatureCollection body, which the stock
  `POST /cog/statistics` answers per feature: half the time of one band per
  request.

**Cost.** One line takes 4 to 6 s on a 200 km circle and 16 s on a 500 km
circle, against about 1.1 s today. The read is CPU-bound with 4 requests at a
time, the tiler's worker count. Lines on files not in the disk cache compete
for the disk: three Shi lines at once took 21 s. In the app, the 11 lines read
in strips share 4 request slots with the feature's other lines: a whole
feature takes 5 to 7 s on a box under 1°, about 20 s on a 20 to 100 km
circle, 65 to 70 s on a 200 km circle and about 5 min on a 500 km circle.

**In the app the strips give the probe's values.** Means within 0.010% of
native on every circle, percentiles within 0.003 on FeO, a concave shape equal
to its three boxes merged, and a circle across 180° read in one pass.

**Open windows slowed every read when each re-rendered on every update.**
With 8 finished features open, a small polygon took 122.6 s against 14.3 s
on an empty page, the page's main thread busy for 121.5 s of it. Strips add
one update per request, so they made it worse. With only the updated
feature's window re-rendering it took 5.1 s.

**Each band's histogram is most of the response.** With 1200 bins per band,
the statistics responses come to 9.4 MB for one line on the 200 km circle
(3.0 MB gzipped); 300 bins give 2.6 MB with FeO percentiles still within
0.001 at 60°S, while TiO2's pile of zeros spreads further (median 0.031).

**Raw arrays are too large for the browser.** The same native pixels as
`/cog/feature.npy` arrays come to 537 MB for one line on the 200 km circle.

**Pieces are never worse than today's read on the wide files.** On Shi and
Lemelin 2016, circles of 5 to 100 km read in pieces with `cover_scale=10`
come within 0.007% of the exact mean, against up to 0.16% today, and take
0.1 to 0.9 s up to 40 km, no longer than today's read but for one case
(0.42 s against 0.35 s).

**The CH2 CLASS files gain nothing from pieces.** Their 2000 rows put an
overview out of reach of any shape short of a hemisphere, and today's read
is within 0.24% of the exact mean from 100 km up. Pieces one row tall hold
few of their 0.36° pixels, and the pixels the outline touches weigh on each
piece's coverage: up to 0.47% off with `cover_scale=1`, 0.34% with 10.

**Coverage counts the whole shape.** A shape reaching past a file's bounds
has the part outside counted as ground without data. The 200 km circle at
60°S reaches past Shi's limit at 65°S.

## Environment

| | |
|---|---|
| Machine | Windows 10, 8 logical CPUs, 16 GB RAM, data on a SATA HDD |
| Tiler | planetcantile image as deployed: titiler-core 2.2.1, rio-tiler 9.4.2, rasterio 1.5.1, GDAL 3.12.4, numpy 2.5.2; 4 workers |
| File | Shi FeO and TiO2 (`compounds/<x>/<x>_kaguya_mi_shi2026_COG.tif`), 184320 × 66560, 59 m pixels, 512 px blocks, nodata -9999 |
| Native reference | `native_pieces.py`: every native pixel of the pieces' masks, which hold each pixel the outline touches, weighted by the cosine of its latitude |
| Exact reference | `small_shapes.py`: the native pixels read directly, each weighted by the ground of the spherical cap it holds, pixels on the edge split into 16 × 16 samples |

## Reproducing

The scripts run inside a throwaway container of the tiler image, isolated,
with the data directory read-only. They write nothing.

```powershell
docker run -d --name read-cap --network none --read-only --tmpfs /tmp:mode=1777,size=64m --cap-drop ALL --security-opt no-new-privileges:true -e WORKERS=4 -v "<DATA_PATH>:/data:ro" planetcantile-planetcantile
Get-Content overview_levels.py -Raw | docker exec -i read-cap python -W ignore - table      # or: cells 3, edges
Get-Content native_pieces.py -Raw | docker exec -i read-cap timeout 900 python -W ignore - compounds/feo/feo_kaguya_mi_shi2026_COG.tif 40 -60 200 64x4096 4 32 1 own 0
Get-Content small_shapes.py -Raw | docker exec -i read-cap timeout 300 python -W ignore - compounds/feo/feo_kaguya_mi_shi2026_COG.tif 40 45 20
docker rm -f read-cap
```

`native_pieces.py` takes the file, the circle's longitude, latitude and radius
in km, the band size, requests at a time, bands per request, `cover_scale`,
the histogram (`own`, or a range such as `0,24`), `1` to also download the
arrays for the native reference (which needs a range), and optionally the bins
per band (1200). Every run also prints today's read.

`small_shapes.py` takes the file, the circle's longitude, latitude and radius
in km, and optionally the rows per piece (default 0.125° of the file's rows,
so 64 on Shi and Lemelin 2016, 1 on CH2). It prints the exact reference,
today's read and the pieces at `cover_scale` 1 and 10, with pieces of
`<rows>` × 4096 pixels, each inset by 0.001 pixel, up to 32 per request,
spread over 4 requests at a time, histograms of 300 bins over their own
ranges.

The app checks write plans for `scripts/firefox-bidi/drive.mjs`, run against
`docker compose up` with the app helpers added:

```powershell
python -I app_check.py <scratch>\plan.json [feature id]
python -I ..\..\..\scripts\firefox-bidi\add-helpers.py <scratch>\plan.json <scratch>\plan_helpers.json
node ..\..\..\scripts\firefox-bidi\drive.mjs <scratch>\plan_helpers.json
```

`app_check.py` draws the features of "In the app" one after another; with a
feature id it draws that one only.

## 2026-11-06

### Drift by overview level

Shi FeO, 200 km circle at 60°S 40°E, read straight from each level
(`overview_levels.py table`). Native mean 6.1422 over 64,246,484 pixels.

| Level | Native pixels per cell | Drift |
|---|---|---|
| 0 | 2 × 2 | +0.27% |
| 1 | 4 × 4 | +0.73% |
| 2 | 8 × 8 | +1.42% |
| 3 | 16 × 16 | +2.34% |
| 4 | 32 × 32 | +3.28% |
| 6 | 128 × 128 | +4.14% |

The capped read uses level 3. There (`cells 3`), full cells read 6.0929
against 6.0929 native. Partly filled cells cover 2.47% of the overview's
ground but 1.36% of the native ground, and read 13.90 against 9.72 native in
the same cells.

### Pixels at the top of the range

`overview_levels.py edges`: 1.02% of the circle's native pixels hold 24.0 wt%,
the top of FeO's range, and 16% of those border a gap. Without them the mean
is 5.975 (−2.7%); without the pixels bordering a gap, 6.112 (−0.5%).

## 2026-12-06

### Pieces against today's read

Bands of 64 × 4096 pixels, 32 per request, 4 requests at a time,
`cover_scale=1`, each band's histogram over its own range. Mean error against
the native mean, coverage of the whole circle.

| Circle | Today | Pieces | Coverage, today | Coverage, pieces | Time, today | Time, pieces |
|---|---|---|---|---|---|---|
| FeO 200 km, 60°S 40°E | +2.348% | +0.001% | 91.48% | 90.47% | 1.30 s | 6.3 s (12 requests) |
| FeO 200 km, 45°N 40°E | +1.256% | +0.001% | 96.61% | 95.57% | 1.08 s | 3.9 s (10) |
| FeO 500 km, 2°N 40°E | +0.859% | −0.001% | 96.43% | 94.80% | 1.16 s | 16.3 s (36) |
| FeO 100 km, 30°S 40°E | +0.082% | +0.003% | 99.99% | 99.95% | 1.09 s | 1.3 s (2) |
| FeO 20 km, 45°N 40°E | +0.160% | −0.010% | 96.75% | 96.63% | 1.12 s | 0.3 s (1) |
| TiO2 200 km, 60°S 40°E | +6.340% | +0.004% | 91.48% | 90.47% | 1.20 s | 5.8 s (12) |

Native means: FeO 6.1422 at 60°S (from the arrays), 9.0060, 13.9475, 6.0989
and 10.6892 for the others (2026-11-06, the same reference); TiO2 0.1794 from
the arrays.

Percentiles:

| 200 km circle | p15 | Median | p85 |
|---|---|---|---|
| FeO 45°N native | 6.500 | 8.580 | 11.810 |
| FeO 45°N pieces, own ranges | 6.500 | 8.583 | 11.807 |
| FeO 45°N pieces, one range 0 to 24 | 6.504 | 8.587 | 11.812 |
| FeO 45°N today | 6.635 | 8.651 | 11.867 |
| FeO 60°S native | 4.820 | 5.820 | 7.050 |
| FeO 60°S pieces, own ranges | 4.820 | 5.820 | 7.050 |
| FeO 60°S pieces, one range 0 to 24 | 4.823 | 5.824 | 7.054 |
| FeO 60°S today | 5.171 | 5.925 | 6.831 |
| TiO2 60°S native | 0.000 | 0.000 | 0.240 |
| TiO2 60°S pieces, own ranges | 0.002 | 0.008 | 0.241 |
| TiO2 60°S today | 0.008 | 0.058 | 0.213 |

Downloading the arrays as well (one band per `/cog/feature.npy` request):
537.2 MB for either line at 60°S, 410.6 MB at 45°N.

### Bins per band

200 km circle at 60°S, own ranges. Response size is the JSON of all
statistics requests for one line; gzipped, as the browser could receive it if
the proxy compressed it.

| Bins | FeO p15, median, p85 | TiO2 p15, median, p85 | Responses (FeO) | Gzipped |
|---|---|---|---|---|
| 1200 | 4.820, 5.820, 7.050 | 0.002, 0.008, 0.241 | 9.40 MB | 3.01 MB |
| 300 | 4.819, 5.821, 7.051 | 0.009, 0.031, 0.241 | 2.58 MB | 0.79 MB |
| 100 | 4.816, 5.822, 7.060 | 0.024, 0.080, 0.241 | 1.04 MB | 0.27 MB |

### Settings

FeO, 200 km circle at 60°S.

| Pieces | Per request | `cover_scale` | Mean | Time |
|---|---|---|---|---|
| 1024 × 1024 | 1 | 10 | 6.1446 (+0.039%) | 19.5 s |
| 1024 × 1024 | 1 | 1 | 6.1446 (+0.039%) | 5.6 s |
| 128 × 2048 | 1 | 1 | 6.1423 | 11.1 s (314 requests) |
| 128 × 2048 | 16 | 1 | 6.1423 | 5.6 s (20 requests) |
| 64 × 4096 | 32 | 1 | 6.1422 | 5.0 to 6.3 s (12 requests) |

The same 1024 × 1024 read one request at a time took 57 s with an empty disk
cache and 54 s with a warm one (`cover_scale` 10).

### Several lines at once

Three runs started together, bands of 64 × 4096, one range 0 to 50: Shi FeO
(in the disk cache), MgO and CaO (not). All three ended within 21 s; MgO and
CaO took 18 s each, against about 5 s for one line alone.

### Small shapes, Lemelin 2016 and CH2

`small_shapes.py`, circles at 40°E. Mean error against the exact reference;
time of today's read and of the pieces at `cover_scale` 10.

| File | Circle | Box | Today | Pieces, `cover_scale` 1 | Pieces, 10 | Time, today | Time, pieces at 10 |
|---|---|---|---|---|---|---|---|
| Shi FeO | 5 km, 0° | 169 px | −0.004% | −0.008% | −0.001% | 0.35 s | 0.42 s |
| Shi FeO | 10 km, 0° | 338 px | −0.001% | +0.041% | +0.004% | 0.28 s | 0.17 s |
| Shi FeO | 20 km, 0° | 675 px | −0.001% | −0.007% | −0.001% | 0.61 s | 0.22 s |
| Shi FeO | 40 km, 0° | 1351 px | −0.003% | +0.003% | +0.000% | 1.14 s | 0.57 s |
| Shi FeO | 5 km, 45°N | 239 px | −0.014% | +0.008% | +0.002% | 0.27 s | 0.14 s |
| Shi FeO | 10 km, 45°N | 478 px | +0.016% | −0.039% | −0.003% | 0.60 s | 0.15 s |
| Shi FeO | 20 km, 45°N | 955 px | +0.160% | −0.011% | −0.001% | 1.02 s | 0.27 s |
| Shi FeO | 40 km, 45°N | 1910 px | +0.164% | −0.001% | −0.000% | 0.98 s | 0.78 s |
| Shi FeO | 5 km, 60°S | 338 px | −0.008% | −0.009% | −0.002% | 0.31 s | 0.14 s |
| Shi FeO | 10 km, 60°S | 675 px | −0.003% | +0.011% | +0.002% | 0.77 s | 0.26 s |
| Shi FeO | 20 km, 60°S | 1351 px | +0.001% | +0.009% | +0.001% | 0.93 s | 0.32 s |
| Shi FeO | 40 km, 60°S | 2702 px | −0.000% | +0.006% | +0.000% | 1.11 s | 0.93 s |
| Lemelin plagioclase | 5 km, 30°N | 195 px | +0.002% | −0.008% | −0.001% | 0.28 s | 0.18 s |
| Lemelin plagioclase | 20 km, 30°N | 780 px | −0.007% | −0.063% | −0.007% | 1.05 s | 0.26 s |
| Lemelin plagioclase | 40 km, 45°S | 1910 px | +0.011% | +0.002% | +0.000% | 1.17 s | 0.91 s |
| Lemelin plagioclase | 100 km, 45°S | 4778 px | +0.015% | −0.000% | −0.000% | 1.09 s | 3.26 s (0.81 s at 1) |
| CH2 iron | 25 km, 0° | 19 px | −0.742% | −4.101% | −0.156% | 0.13 s | 0.15 s |
| CH2 iron | 100 km, 0° | 75 px | −0.148% | +0.069% | +0.177% | 0.14 s | 0.23 s |
| CH2 iron | 400 km, 0° | 301 px | −0.239% | +0.466% | +0.042% | 0.20 s | 0.52 s |
| CH2 iron | 1500 km, 0° | 1128 px | +0.017% | +0.050% | −0.011% | 0.85 s | 1.91 s |
| CH2 iron | 100 km, 45°N | 75 px | −0.090% | +0.707% | +0.343% | 0.15 s | 0.19 s |
| CH2 iron | 400 km, 45°N | 301 px | +0.029% | +0.040% | +0.122% | 0.23 s | 0.52 s |
| CH2 iron | 100 km, 60°N | 75 px | +0.000% | +0.000% | +0.000% | 0.15 s | 0.25 s |
| CH2 iron | 400 km, 60°N | 301 px | −0.044% | +0.101% | +0.235% | 0.24 s | 0.67 s |
| CH2 iron | 800 km, 60°N | 602 px | −0.005% | +0.073% | +0.044% | 0.60 s | 1.22 s |
| CH2 iron | 300 km, 75°S | 232 px | +0.082% | +0.456% | +0.098% | 0.23 s | 0.54 s |

Pieces are 64 rows on Shi and Lemelin 2016 and 1 row on CH2. On CH2 at 60°N,
pieces of 64 rows (5.6° of latitude) read −0.111% and −0.140% on the 800 km
circle, against +0.073% and +0.044% with one row.

Percentiles on the wide files follow the means: on Shi FeO 40 km at 60°S,
p15 4.855 by pieces, 4.972 today, 4.860 exact. Lemelin 2016 holds whole
numbers, so a pile of one value inside a fine bin spreads as TiO2's zeros do:
median 82.180 by pieces against 82 on the 20 km circle at 30°N, the same at
the 0 decimals the layer shows.

### In the app

`app_check.py`: the app in headless Firefox, each feature read on every
Inspector line (47, of which 11 read in strips; 7 for the circle at 60°S,
south of Lemelin 2016's limit at 50°S). Features drawn one after another on
one page, each window left open. Shi lines; time until the feature's last
line is done, run once with every open window re-rendered on each update and
once with only the updated feature's window (see "Open windows"). Both runs
gave the same values.

| Feature | FeO mean | Native | FeO coverage | TiO2 mean | FeO requests (strips) | Time, every window | Time, own window |
|---|---|---|---|---|---|---|---|
| 20 km circle, 45°N 40°E | 10.6897 | 10.6892 | 96.62% | 0.7830 | 4 (12) | 15.8 s | 17.0 s |
| 100 km circle, 30°S 40°E | 6.0987 | 6.0989 | 99.95% | 0.4712 | 4 (54) | 27.1 s | 21.9 s |
| 200 km circle, 60°S 40°E | 6.1426 | 6.1422 | 90.49% | 0.1794 | 12 (365) | 85.5 s | 64.6 s |
| 200 km circle, 45°N 40°E | 9.0055 | 9.0060 | 95.57% | 0.6020 | 10 (300) | 126.5 s | 68.8 s |
| Cup, 20 to 21°E, 10 to 11°N | 18.6201 | | 100% | 9.3127 | 4 (13) | 72.8 s | 6.3 s |
| Cup's west box | 18.6439 | | 100% | 7.7402 | 4 (8) | 80.8 s | 6.5 s |
| Cup's east box | 18.6224 | | 100% | 10.4513 | 4 (8) | 103.3 s | 5.7 s |
| Cup's base box | 18.5552 | | 100% | 10.3993 | 3 (3) | 117.5 s | 4.9 s |
| 150 km circle, 30°N 180° | 3.4448 | | 99.88% | 0.1936 | 5 (160) | 221.6 s | 38.4 s |
| 500 km circle, 2°N 40°E | 13.9489 | 13.9475 | 94.80% | | | 331.1 s, alone on a new page | about 280 s |

The cup is the square 20 to 21°E, 10 to 11°N open to the north between
20.3°E and 20.7°E down to 10.3°N. Its three boxes merged by strip area give
FeO 18.6201 and TiO2 9.3132, against 18.6201 and 9.3127 for the cup. The
TiO2 difference is within the 1/100 pixel steps of `cover_scale=10` coverage
along the box edges at 20.3°E and 20.7°E.

Percentiles (p15, median, p85): FeO 60°S 4.820, 5.821, 7.051; FeO 45°N
6.500, 8.583, 11.806; TiO2 60°S 0.005, 0.027, 0.241; FeO 500 km 8.089,
14.669, 19.156.

With every window re-rendered, the times grew as windows accumulated: the
cup's base box alone on a new page took 13.2 s, against 117.5 s as the ninth
feature, and the run ended in the 500 km circle with a browser error, so that
circle was read again alone. With only the updated feature's window, all 1222
statistics requests of the run returned 200, the slowest in 4.9 s.

### Open windows

`windows_check.py`: the cup's base box read on an empty page, then again
after 8 circles of 5 km were read with their windows left open. Lag is the
time the page's main thread held back a 50 ms timer, summed over the read.

| Windows re-rendered on each update | Read | Time | Main thread lag (worst) | Requests, summed duration |
|---|---|---|---|---|
| Every open window | Empty page | 14.3 s | 1.6 s (0.8 s) | 159, 69.4 s |
| Every open window | 8 windows open | 122.6 s | 121.5 s (17.3 s) | 65, 8.0 s |
| The updated feature's only | Empty page | 11.7 s | 1.4 s (0.7 s) | 159, 54.9 s |
| The updated feature's only | 8 windows open | 5.1 s | 2.3 s (1.5 s) | 65, 11.1 s |

The second read on a page sends fewer requests: file information is already
held.
