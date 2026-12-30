# Opening the rasters

Measured 2026-12-21.

The tiler opens a raster for every tile, point and statistics request. This
document measures what an open costs, how the CRS name stored in a file changes
that cost, and the scanner's batched point (`/stac/point`): how the point
instance reads a batch's assets, and the CRS the app sends as `coord_crs`. It
also measures the polar rasters before and after their CRS was stored as ESRI
PE GeoTIFF keys.

## Environment

| | |
|---|---|
| Docker host | Docker Desktop on Windows, 8 CPUs, 7.74 GiB |
| Tiler | planetcantile images of 2026-12-13: GDAL 3.12.2, PROJ 9.8.1, rasterio 1.5.2, rio-tiler 9.6.1, titiler 2.5.0 |
| Main instance | 4 workers, rio-tiler's default thread pool (40 threads) |
| Point instance | 1 worker, `RIO_TILER_MAX_THREADS=0` |
| Raster storage | COGs on a hard drive, bind-mounted read-only from a Windows path into `/data` |
| CRS names | every raster renamed by `scripts/patch-crs-names.py` (GCS name `Moon (2015) - Sphere - Ocentric`); the 8 polar rasters in ESRI PE keys since the polar entries below |
| GDAL | `GDAL_DISABLE_READDIR_ON_OPEN=EMPTY_DIR`, as the tiler sets it |
| Disk | idle before and after each run (0 % busy, queue 0) |

Results are specific to this configuration. The bind mount crosses Docker
Desktop's filesystem layer, which a Linux host does not have.

## Reproducing

From the repository root, with the tiler running. Both scripts only read
`/data`; `crs-names.py` writes copies to the main instance's `/tmp` and removes
them.

```
docker exec -i planetcantile-planetcantile-1 python - < docs/measurements/raster-open/crs-names.py
docker exec -i planetcantile-planetcantile-point-1 python - inprocess < docs/measurements/raster-open/batched-points.py
docker exec -i planetcantile-planetcantile-point-1 python - http < docs/measurements/raster-open/batched-points.py
docker exec -i planetcantile-planetcantile-point-1 python - < docs/measurements/raster-open/coord-crs-parse.py
```

`crs-names.py` copies each file to `/tmp` twice and gives one copy the former
GCS name `Moon (2015) - Sphere / Ocentric` (same length, inside the GeoTIFF
ASCII keys only). It times open, point and tile in one warm thread, alternating
the two copies, and compares their CRS, 40 points and 20 tiles.

`batched-points.py` reads the real point index. In `inprocess` mode it calls
`STACReader.point` as the tiler does, with rio-tiler's thread pool or with
`threads=0`, and parses `coord_crs` from `IAU:30100` or from the app's WKT
(`MOON_GEOGRAPHIC_CRS` in `src/geoConfigExporter.ts`) on every call. In `http`
mode it calls the point instance's endpoint with each `coord_crs` form. Each
variant reads 30 positions of its own, the variants taking turns; values are
then compared on 8 positions read with every variant.

`coord-crs-parse.py` times titiler's two steps that parse a request's
`coord_crs`: the query validation (`validate_crs`) and the dependency
(`CoordCRSParams`).

`polar-esri-pe.py` reads the 8 polar rasters over HTTP, read-only, and prints
hashes of the values and median times; a label names the run. Two runs before
the rewrite and two after are compared:

```
docker exec -i planetcantile-planetcantile-1 python - files <label> < docs/measurements/raster-open/polar-esri-pe.py
docker exec -i planetcantile-planetcantile-point-1 python - points <label> < docs/measurements/raster-open/polar-esri-pe.py
```

`polar-esri-pe-file.py` compares each rewritten file with its previous version
on the host, with QGIS's Python (`QT_QPA_PLATFORM=offscreen`). QGIS writes a
`.aux.xml` next to the files it opens, so it runs on copies: the previous
versions from git (`git show <commit>:<path>`) in one folder, copies of the
rewritten files in another.

```
python-qgis-ltr.bat docs/measurements/raster-open/polar-esri-pe-file.py <previous> <rewritten>
```

## CRS name on open, 2026-12-21

Main instance, in-process, copies in `/tmp`, `coord_crs` the WKT. Medians in
ms, two runs.

| File | Size | Open, former name | Open, stored name | Point, former | Point, stored | Tile, former | Tile, stored | Open on the mount |
|---|---|---|---|---|---|---|---|---|
| `iron5d` | 0.1 MB | 15.0 to 15.1 | 3.9 to 4.0 | 16.9 to 17.1 | 5.9 to 6.1 | 78.0 to 78.3 | 12.4 to 12.5 | 6.8 to 6.9 |
| `thorium5d` | 0.1 MB | 15.0 to 15.1 | 4.0 to 4.1 | 16.8 to 16.9 | 5.9 | 77.7 to 77.9 | 12.3 to 12.7 | 6.8 to 6.9 |
| `magnesium_ch2_class` | 0.5 MB | 15.1 to 15.2 | 4.1 | 17.2 to 17.4 | 6.1 to 6.2 | 110 to 112 | 28.6 to 28.8 | 6.9 to 7.0 |
| `clinopyroxene_kaguya_sp_lemelin2022_north_pole` (polar) | 4.5 MB | 28.7 | 17.2 | 41.3 to 42.0 | 20.9 | 372 to 376 | 171 to 173 | 19.8 to 20.4 |

Both copies of each file give an equal CRS and identical points and tiles.

## Batched points, in-process, 2026-12-21

Point instance's container, `STACReader.point` on the real files. Medians in
ms, two runs. "Code" is `coord_crs=IAU:30100`, "WKT" the app's WKT.

| Set | Pool, code | Pool, WKT | `threads=0`, code | `threads=0`, WKT |
|---|---|---|---|---|
| 6 coarse | 157 to 158 | 147 to 148 | 75 | 65 |
| 12 mixed (with two Kaguya MI files of 8 and 37 GB) | 249 to 258 | 249 to 250 | 149 to 150 | 140 |
| 6 coarse + 4 north polar (62 to 85 N) | 323 to 332 | 275 to 284 | 223 to 224 | 176 to 177 |

Values are identical with all four variants on every compared position.

## Batched points over HTTP, point instance, 2026-12-21

The point instance's `/stac/point` (`threads=0`). Medians in ms.

| Set | Run 1, code | Run 1, WKT | Run 2, code | Run 2, WKT |
|---|---|---|---|---|
| 6 coarse | 91 | 72 | 91 | 72 |
| 12 mixed | 213 | 193 | 169 | 150 |
| 6 coarse + 4 north polar | 243 | 187 | 244 | 189 |

Values are identical with both forms on every compared position. Run 2 reads
the positions of run 1 (see "Harness limitations").

## Parsing coord_crs, 2026-12-21

Point instance's container, titiler 2.5.0, one warm thread. Medians in ms, two
runs.

| `coord_crs` | `validate_crs` | `CoordCRSParams` | Both (one request) |
|---|---|---|---|
| `IAU:30100` | 8.9 | 8.9 to 9.1 | 17.8 to 18.2 |
| `IAU_2015:30100` | 8.8 to 9.3 | 8.9 to 9.0 | 17.8 to 18.0 |
| The app's WKT | 0.009 | 0.008 | 0.015 |
| `EPSG:4326` | 0.008 | 0.007 to 0.008 | 0.014 to 0.015 |

## Polar rasters in ESRI PE, over HTTP, 2026-12-21

The 8 polar rasters on the mount, before and after the rewrite with ESRI PE
keys (`polar-esri-pe.py`), two runs each. Per request, the range of the 8 files'
medians over both runs, in ms; per batch, the median of each run.

| Request | Before | After |
|---|---|---|
| Point, the app's WKT | 29 to 40 | 14 to 21 |
| Point, `IAU:30100` | 49 to 61 | 35 to 45 |
| Tile, PNG with colormap | 88 to 121 | 69 to 97 |
| Tile, `.npy` | 87 to 116 | 68 to 94 |
| Local-shape statistics | 74 to 133 | 57 to 90 |
| Whole-file statistics | 252 to 351 | 187 to 327 |
| `/cog/info` | 126 to 152 | 110 to 130 |
| Batch, 6 coarse + 4 north polar (62 to 85 N) | 178, 187 | 114, 120 |
| Batch, 6 coarse + 4 south polar (62 to 85 S) | 182, 196 | 117, 131 |

All values are identical in the four runs: `/cog/info` apart from `crs`,
points with both `coord_crs` forms, PNG and `.npy` tiles, whole-file and
local-shape statistics, batched values.

## Polar rasters in ESRI PE, the files, 2026-12-21

The 8 rewritten files against their previous version (`polar-esri-pe-file.py`,
QGIS 3.44 with GDAL 3.12.2 and PROJ 9.8.0).

- Base and the 3 overviews pixel-identical; size, geotransform, nodata, data
  type, blocks and metadata equal.
- `IMAGE_STRUCTURE` loses `OVERVIEW_RESAMPLING=AVERAGE`, which only records how
  the overviews were made. `LAYOUT=COG` is kept and GDAL's COG validator (full
  check) reports no error or warning.
- The CRS is the same (`IsSame`). GDAL names it
  `Moon_2015_-_Sphere_-_Ocentric_North_Polar` (or `South_Polar`); its best
  match is `IAU_2015:30130` (or `30135`) at 90 %, as before. QGIS identifies the
  files as `IAU_2015:30130` and `IAU_2015:30135`, as before.
- Each file is 352 to 354 bytes larger.

## Findings

1. **The former GCS name costs about 11 ms per open.** GDAL finds it in the
   PROJ database on every open. With the stored name a global file opens in
   4 ms instead of 15 ms, the polar file in 17 ms instead of 29 ms, with an
   equal CRS and identical values.
2. **Tiles gain the most from the name.** A tile of a small global file takes
   12 ms instead of 78 ms in-process, a polar tile 172 ms instead of 374 ms.
3. **The bind mount adds about 3 ms per open** (7 ms on the mount against 4 ms
   in `/tmp` for a small global file; 20 ms against 17 ms for the polar file).
4. **Reading a batch's assets in the request's thread halves the batch.** With
   rio-tiler's pool, each request creates new threads, which set up PROJ again
   for every asset. 6 coarse assets take 75 ms instead of 157 ms, 12 mixed
   150 ms instead of 250 ms (in-process, `IAU:30100`).
5. **The WKT as `coord_crs` saves two PROJ lookups per request, and one per
   polar asset.** Parsing the code costs about 9 ms, and titiler parses it
   twice per request (validation, then the dependency): 18 ms. Moving a point
   from it to a polar raster's CRS costs about 9 ms more per polar asset. The
   WKT parses in 0.015 ms. Over HTTP, 6 coarse assets take 72 ms instead of
   91 ms, and 6 coarse with 4 polar assets 188 ms instead of 244 ms.
6. **ESRI PE keys remove the polar rasters' remaining open cost.** With the
   stored name a polar raster still opens in 17 ms against 4 ms for a global
   one: GDAL searches the PROJ database for a projected CRS without a code,
   whatever its names. It reads an ESRI PE WKT without that search. Over HTTP,
   a polar point takes 14 to 21 ms instead of 29 to 40 ms, a polar tile 10 to
   20 ms less, and 6 coarse with 4 polar assets 114 to 131 ms instead of 178 to
   196 ms. The pixels and the CRS are unchanged, and QGIS identifies the files
   as before.
7. **Values do not depend on any of these.** Names, ESRI PE keys, thread mode
   and `coord_crs` form give identical points, tiles and statistics.
8. **Current state** (stored names, polar rasters in ESRI PE, `threads=0`,
   WKT), over HTTP: 6 coarse assets 72 ms, 12 mixed 150 to 193 ms, 6 coarse
   with 4 polar 114 to 131 ms.

## Harness limitations

- The real files hold only the stored name. The former name is measured on
  copies in `/tmp`, without the bind mount. Its cost on a batch is not measured
  directly; it adds about one open difference (11 ms) per asset.
- The thread pool is measured in-process only. Measuring it over HTTP needs the
  point instance's setting changed.
- In-process tile times exclude encoding and HTTP.
- The main instance's `/tmp` holds 64 MB, which limits the copies to small files.
- Positions are seeded per set, so a second run reads the positions of the
  first. Large files' blocks are then in the Windows file cache: 12 mixed over
  HTTP takes 169 ms instead of 213 ms in run 2. Run 1 is the figure for
  positions not read before. Within a run, each variant reads its own
  positions.
- One host, one hard drive. Timings of large files are not usable while
  another program reads the drive.
- The polar "before" runs read the previous files, which are no longer on the
  mount. Repeating them needs those files from git put back into `/data`. The
  same holds for the polar rows measured before the rewrite ("CRS name on
  open", the batches with polar assets): on a polar raster in ESRI PE,
  `crs-names.py` writes the former name into the GeoTIFF keys, but GDAL reads
  the CRS from the ESRI PE WKT, and both copies open in about 0.5 ms.
