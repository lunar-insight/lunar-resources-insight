# Lemelin 2016 mineral maps: fill in the gaps

Where the Kaguya Multiband Imager has no data, the four Lemelin 2016 mineral
maps (plagioclase, clinopyroxene, orthopyroxene, olivine, 50N to 50S) hold a
constant composition instead of NoData. Covers where that fill lies, how it is
told apart from data, and the figures of each map without it.

## Findings

**The gaps hold one fixed composition.** 179443876 pixels, 1.901% of each
map and about 556000 km², hold exactly 0 wt% plagioclase, 70 clinopyroxene,
20 orthopyroxene and 10 olivine. They lie in the gaps between orbit strips
across the whole 50N to 50S band (`fill_map.png`). The inversion assigns every
pixel the composition of its best spectral match (Lemelin et al. 2016, LPSC
abs. 2994: "there is currently a mineral identification for every pixel"), and
this composition is the match for no data. The USGS metadata states the gaps
are "set to NoData", but the source GeoTIFFs hold no NoData pixel.

**Shi 2026 has NoData in the same places.** 96.2% of the fill is NoData in
Shi FeO, which comes from the same instrument, and 96.85% of Shi's NoData in
50N to 50S is fill. The fill where Shi has data forms strips along the orbits as
well (red on the map), so Shi's mask cannot replace the four values. Shi also
has gaps of its own where Lemelin has data.

**The four values identify the fill exactly.** The files hold values in
steps of 0.1 wt% with no exception, so the comparison is exact after rounding
to tenths. No other composition covers half of any 1° block, and none other
than the fill covers more than 0.4% of Shi's gaps. Pixels next to the fill
differ from pixels 10 pixels away by at most 1.5 wt%, where a pixel averaging
fill with ground would differ by tens of wt%: the resampling to 512 ppd mixed
no fill into the pixels at the edge of a gap. About 14800 fill pixels, in
groups of under 100, lie outside Shi's gaps and could be real compositions;
they are 0.00016% of the map and become NoData with the rest.

**The fill changes each map's figures.** Plagioclase zeros are the fill
except 200656 pixels (0.002% of data pixels), where the published figure was
1.9%. The clinopyroxene mean falls from 11.40 to 10.26 wt%.

| Mineral | Mean, all pixels | Mean, data pixels | Zero pixels, all | Zero pixels, data |
|---|---|---|---|---|
| Plagioclase | 72.344 | 73.746 | 1.904% | 0.002% |
| Clinopyroxene | 11.397 | 10.261 | 8.683% | 8.851% |
| Orthopyroxene | 11.272 | 11.103 | 7.682% | 7.831% |
| Olivine | 4.987 | 4.889 | 9.943% | 10.135% |

**The fill becomes NoData in the COGs.**
`public/stac/kaguya/mi/mineral_map/mask_fill.sh` sets every pixel where the
four maps hold the fill to -9999 and rewrites each COG with the options of
`process.sh`. Every other pixel keeps its exact value.

## Environment

| | |
|---|---|
| Machine | Windows 10, 8 logical CPUs, 16 GB RAM, data on a SATA HDD |
| Software | GDAL 3.12.2 and Python 3.12 of QGIS 3.44.8, numpy, scipy, matplotlib |
| Files | `minerals/<Mineral>/<mineral>_kaguya_mi_lemelin2016_COG.tif`, 184320 × 51200, 512 ppd, 512 px blocks, the source × 100 with no resampling; `compounds/feo/feo_kaguya_mi_shi2026_COG.tif`, 184320 × 66560 on the same grid from 65N |

## Reproducing

`<DATA_PATH>` is a directory laid out as the tiler's, holding
`minerals/<Mineral>/` and `compounds/feo/`, with the mineral COGs as each
`process.sh` writes them, before `mask_fill.sh`. On the COGs `mask_fill.sh`
writes, the fill is -9999: `scan.py`, `figures.py` and `edges.py` then find
no fill and count -9999 as a value. The scripts read the files and write only
their outputs. With the QGIS environment loaded (`o4w_env.bat`), from this
folder:

```powershell
python -s -B scan.py <DATA_PATH> <scratch>\scan.npz 4    # about 1 h, every pixel of five files
python -s -B report.py <scratch>\scan.npz fill_map.png
python -s -B figures.py <DATA_PATH> 4                     # about 1 h
python -s -B edges.py <DATA_PATH>
python -s -B verify.py <DATA_PATH>\minerals <output dir> 1
```

`scan.py` counts, per 1/16° cell, the fill, Shi FeO's NoData and both, and the
compositions in Shi's gaps. `report.py` prints the tables of this document and
draws `fill_map.png`. `figures.py` gives each map's figures over all pixels
and over data pixels. `edges.py` compares the pixels next to the fill with
those further out. `verify.py` compares `mask_fill.sh`'s output with its
input, pixel by pixel.

`mask_fill.sh` takes the four COGs and an output directory, and writes the
four COGs there under the same names. From Git Bash on Windows, where
`gdal_calc.py` does not start:

```bash
M=<DATA_PATH>/minerals
GDAL_CALC="python -m osgeo_utils.gdal_calc" bash mask_fill.sh   $M/Plagioclase/plagioclase_kaguya_mi_lemelin2016_COG.tif   $M/Clinopyroxene/clinopyroxene_kaguya_mi_lemelin2016_COG.tif   $M/Orthopyroxene/orthopyroxene_kaguya_mi_lemelin2016_COG.tif   $M/Olivine/olivine_kaguya_mi_lemelin2016_COG.tif <output dir>
```

The app check runs `app_plan.json` with `scripts/firefox-bidi/drive.mjs`
against `docker compose up`, the tiler serving the COGs of `mask_fill.sh`,
with the app helpers added. It prints each shape's four Lemelin lines and Shi
FeO, with their coverage:

```powershell
python -I ..\..\..\scripts\firefox-bidi\add-helpers.py app_plan.json <scratch>\plan.json
node ..\..\..\scripts\firefox-bidi\drive.mjs <scratch>\plan.json
```

On a hard disk, run one script at a time: each reads every pixel of several
files.

## 2026-12-06

### Fill and Shi FeO NoData

`scan.py` and `report.py`, every pixel of the four maps and of Shi FeO
between 50N and 50S.

| | Pixels | Share | km² |
|---|---|---|---|
| Map | 9437184000 | | |
| Fill | 179443876 | 1.901% | 556354 |
| Shi FeO NoData | 178205607 | 1.888% | 553184 |
| Both | 172584266 | 96.18% of the fill, 96.85% of Shi's NoData | |

- Plagioclase 0: 179644532 pixels, of which 179443876 fill.
- All four maps 0: 8 pixels. Four values not summing to 100 within 0.01:
  the same 8 pixels.
- Values off the 0.1 wt% grid: none.
- Compositions in Shi's gaps: the fill 96.85%, then (94, 4.2, 1.8, 0) 0.40%,
  (96, 0, 0, 4) 0.25%, and each other under 0.1%.
- 1° blocks whose most frequent composition is the fill: 6400. Blocks where
  another composition covers half or more: none.
- Fill regions (8-connected 1/16° cells): 2638. The largest, 4063802 pixels
  (13879 km²), runs from 27.4°S to 23.7°N at 111°W. 1094 regions of under
  100 pixels hold 32433 pixels, 17678 of them in Shi's gaps.

Fill by latitude band (pixels):

| 50 to 40N | 40 to 30N | 30 to 20N | 20 to 10N | 10 to 0N | 0 to 10S | 10 to 20S | 20 to 30S | 30 to 40S | 40 to 50S |
|---|---|---|---|---|---|---|---|---|---|
| 13391743 | 13777239 | 6652384 | 19032902 | 24848169 | 19856841 | 19707047 | 10289389 | 32633473 | 19254689 |

Fill by longitude band (pixels):

| 180 to 150W | 150 to 120W | 120 to 90W | 90 to 60W | 60 to 30W | 30 to 0W | 0 to 30E | 30 to 60E | 60 to 90E | 90 to 120E | 120 to 150E | 150 to 180E |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 25213692 | 13387134 | 10873066 | 2531929 | 2100910 | 5129194 | 26016991 | 22672218 | 46453711 | 13574917 | 1371356 | 10118758 |

### Pixels next to the fill

`edges.py`: mean of each mineral over the data pixels at a chessboard distance
from the fill, in windows of 2° × 2° (1° × 1.5° at 180°).

| Window | Plagioclase at 1 px | at 10 px | Clinopyroxene at 1 px | at 10 px |
|---|---|---|---|---|
| 112°W to 110°W, 0 to 2°S | 84.35 | 85.68 | 6.27 | 6.78 |
| 63.5°E to 65.5°E, 0 to 2°N | 51.24 | 51.26 | 20.27 | 19.70 |
| 165°E to 167°E, 0 to 2°N | 88.72 | 88.74 | 4.57 | 4.54 |
| 28°E to 30°E, 0 to 2°N | 39.27 | 39.67 | 28.65 | 27.15 |
| 179°E to 180°, 1.5°N to 3°N | 90.29 | 89.88 | 2.46 | 2.69 |

A pixel averaging fill with the ground beside it would read plagioclase
between the two, for example 40 to 65 next to the 111°W strip, and
clinopyroxene toward 70.

### Figures with and without the fill

`figures.py`, every pixel. The all-pixel figures are those the STAC items
stated before.

| Mineral | Pixels | Mean wt% | Zero pixels | Pixels at 100 |
|---|---|---|---|---|
| Plagioclase, all | 9437184000 | 72.344 | 179644532 (1.904%) | 66448 |
| Plagioclase, data | 9257740124 | 73.746 | 200656 (0.002%) | 66448 |
| Clinopyroxene, all | 9437184000 | 11.397 | 819398415 (8.683%) | 340 |
| Clinopyroxene, data | 9257740124 | 10.261 | 819398415 (8.851%) | 340 |
| Orthopyroxene, all | 9437184000 | 11.272 | 724944577 (7.682%) | 39889 |
| Orthopyroxene, data | 9257740124 | 11.103 | 724944577 (7.831%) | 39889 |
| Olivine, all | 9437184000 | 4.987 | 938300266 (9.943%) | 89515 |
| Olivine, data | 9257740124 | 4.889 | 938300266 (10.135%) | 89515 |

Minimum 0 and maximum 100 on every map, with and without the fill.

### Rebuild and check

`mask_fill.sh` on the four COGs, one step at a time on the hard disk: the
mask in 1 h 14, then per mineral 16 to 24 min for the fill and 21 to 37 min
for the COG, 4 h 53 in all.

`verify.py`, every pixel, in 37 min:

| Mineral | Same bits | Fill to NoData | Other |
|---|---|---|---|
| Plagioclase | 9257740124 | 179443876 | 0 |
| Clinopyroxene | 9257740124 | 179443876 | 0 |
| Orthopyroxene | 9257740124 | 179443876 | 0 |
| Olivine | 9257740124 | 179443876 | 0 |

Size, geotransform, IAU:30100, NoData -9999, 512 px blocks and Float32 equal
to the inputs; COG layout, DEFLATE with predictor 3, nine AVERAGE overviews
down to 360 × 100.

### In the app

`app_plan.json`, the new COGs served by the tiler, the app from
`docker compose up`.

| Shape | Plagioclase | Clinopyroxene | Orthopyroxene | Olivine | Coverage, Lemelin | Coverage, Shi FeO |
|---|---|---|---|---|---|---|
| Ring `[[179.9, 2], [-179.95, 2], [-179.9, 2]]`, 0.0002 km² | 90.020 | 4.873 | 1.709 | 3.398 | 66.67% | 66.67% |
| Box 111.5°W to 110.2°W, 0.5°S to 1°S, across a gap strip, 598 km² | 87.838 | 4.507 | 4.906 | 2.749 | 71.44% | 71.83% |

With the fill counted, the ring read plagioclase 60.0: 90 on its west two
thirds and 0 on its east third, which lies in the gap at 180°.
