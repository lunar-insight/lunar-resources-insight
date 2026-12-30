# Tile and point serving

How raster imagery and single-pixel readings reach the browser. Covers the
proxy routing, the two tiler instances and the point service behind it, and the
caching applied to each. The scanner UI that consumes point values is in scope only
where it shapes request traffic.

## Request routing

Everything reaches the browser through one origin, so the app makes no
cross-origin requests and needs no CORS handling.

```
browser ──▶ nginx proxy (port 5173, HTTPS and HTTP/2)
              ├── /points/     ──▶ point-service         scanner values of the polar and large rasters
              ├── /stac/point  ──▶ planetcantile-point   point queries, batched
              ├── /cog/point   ──▶ planetcantile-point   point queries, one raster
              ├── /cog/…       ──▶ planetcantile         tiles, info, statistics
              ├── /colorMaps/  ──▶ planetcantile
              ├── /point-index/assets.json               read-only file mount
              ├── /point-index/statistics.json           read-only file mount
              ├── /point-index/values/…                  read-only file mount
              └── /            ──▶ vite dev server
```

Both proxies serve HTTP/2, which browsers use only over HTTPS. The browser sends all its
requests over one connection, so a scanner reading leaves at once while map tiles load.
Over HTTP/1.1 it opens 6 connections, and a reading waits for the up to 18 tile requests
Cesium sends at a time. The certificate is described in
`build-and-dependency-security.md`.

nginx selects by longest matching prefix, so the point routes win over the
general `/cog/` route, and `/stac/point` wins over the app's own catalog
under `/stac/`. That separation holds while the catalog contains no `point/`
directory. Both tiler instances run the same image from the planetcantile
repository, mount the same rasters read-only, and are reachable only on an
internal network. The point service is a container of this repository, on an
internal network it shares with the proxy alone. The proxy is the sole entry point.

The proxy also normalizes the tiler's responses. It applies a response header
allowlist, so nothing the tiler emits reaches the browser unless it is on that
list, and it replaces its error bodies, which name internal file paths. The point
service names no file in its answers, which pass through unchanged.

## Why point queries have their own instance

Tile rendering is CPU bound and holds each worker process's GIL for the duration
of a render. A point query arriving at the same instance waits for that work to
complete, which extends a request that normally answers in tens of milliseconds
into one taking hundreds. A dedicated process pool removes that coupling. The
two instances share host CPU, so heavy tile rendering slows point queries
without blocking them.

The point instance runs a single worker. Point queries are short, and titiler
runs its synchronous handlers in a thread pool, so one process absorbs the
concurrency a scan produces.

The latency this addresses is recorded in `docs/measurements/scanner-latency/`.

### Defining the point instance

The planetcantile repository defines only the main instance. Each machine running
the tiler, production included, adds the point instance to planetcantile's
`docker-compose.override.yml`, which that repository does not track:

```yaml
services:
  planetcantile-point:
    extends:
      file: docker-compose.yml
      service: planetcantile
    environment:
      WORKERS: "1"
      RIO_TILER_MAX_THREADS: "0"
```

`extends` gives it the main instance's build, read-only raster mount, read-only
root and internal network. The service name is fixed: nginx proxies to
`planetcantile-point`, and the point index generator finds the container by it.
The main instance's worker count is set in the same file.

After a change to this definition, recreate that container alone with
`docker compose up -d --no-deps planetcantile-point` in the planetcantile
directory. The main instance keeps running.

## Small rasters read in the app

The app holds the values of the 58 small rasters and reads them itself, so a scan
of those layers sends no request. The point service reads the 20 others: the 8
polar maps, the 11 large Kaguya maps and the LRO WAC global mosaic.

The point index generator writes one value file per small raster, `values/<asset
key>.f32.gz` beside the index: float32 little-endian, row by row from the
north-west corner, gzip. `assets.json` holds the grid of each under `grids`. The
running point instance reads the rasters for it, through `docker exec`, so the
values are those the tiler returns. A raster qualifies with one unscaled float32
band of at most 2.5 million cells, on a north-up grid in the CRS the app sends as
`coord_crs`, with no mask other than nodata.

The scanner loads a layer's file when the layer is selected, once per page. The
value at a position is that of the cell holding it, with the grid's edges counted
as outside, as in the tiler. Until the file is loaded, or if it fails to load,
the tiler reads the layer. When a scan also needs a request, every value is shown
once it answers, so all values belong to one position. The Inspector reads every
raster from the tiler.

**The generator runs again when the values of a small raster change**, even under
the same filename. Otherwise the scanner shows the previous values while the
globe shows the new ones. `--check` lists the value files whose raster has
another size or modification time, from `value-sources.json`, or could not be
read in the last run, and exits 1 if there is one. It does not list a new raster.

The proxy serves the files as stored, with `Content-Encoding: gzip`, and the
browser revalidates them on each page: an unchanged file costs a 304.

The latency with and without the value files is in
`docs/measurements/scanner-latency/`.

## Point service

`point-service/` is a small Node server, without any package, that answers the scanner
for the polar and large rasters. The tiler opens every raster again for each request.
The service keeps them open, with the last 128 blocks read, so a reading costs a block
read and its decompression at a new position, and almost nothing near a previous one.

```
GET /points/{lon},{lat}?assets=a&assets=b
{"values": {"a": 12.5, "b": null}, "unavailable": ["c"]}
```

Positions are in degrees, in the CRS the app sends to the tiler as `coord_crs`. A null
is no data, or a position outside the raster. A raster the service cannot read is named
in `unavailable` and leaves the others their values.

**The generator decides which rasters it reads.** Each raster without a value file is
opened with the service's own reader, `raster.mjs`. Those it can read are listed under
`pointService` in `assets.json`; the app sends them to the service, which takes its list
from the same field and the paths from `point-index.json`. The tiler answers for a raster
the reader refuses, with the same values and slower. The generator prints it with the
reason.

The reader accepts deflate blocks of 512 × 512 cells, one band, float32 with predictor
3 or uint8 with predictor 2, and no mask. The CRS keys must equal those of the global,
north polar or south polar rasters, since the service computes the projection itself.
Like the tiler, it returns the stored value: a scale or an offset in the file is not
applied.

**The service looks at `assets.json` and at the size and modification time of its rasters
every 5s.** It opens again what changed, or could not be read from the disk, and drops the
blocks read from the former file, so adding, replacing or repairing a raster needs no
restart. A damaged block makes only the positions inside it unavailable, and the file
stays open. A raster replaced under the same
filename can show its former values, or be unavailable, until then. On Windows, a raster
the service holds open can be overwritten, but not replaced by renaming another file over
it.

**There is no fallback to the tiler** when the service does not answer: its layers are
unavailable, so a stopped service shows at once and not as a slower scanner. nginx looks
the service up in the background, so the app starts and runs without it, and finds it
again without a restart or a page reload.

`PARALLEL_READS` is the number of blocks read from the disk at once: 1 on a hard drive,
where parallel reads compete, more on an SSD. Node reads files and decompresses in 4
threads by default, so a higher value also needs a higher `UV_THREADPOOL_SIZE`.

`scripts/check-point-service.mjs` compares the service with the tiler, at random
positions and beside the edges of cells, blocks and rasters. It runs after a polar or
large raster is added or replaced, after a change of the service, and after a tiler
upgrade. A position within a nanometer of a cell edge can fall in either cell, since the
two round differently.

The latency with and without the service is in `docs/measurements/scanner-latency/`.

## Whole file statistics

The color range of a map, the scanner's classes and the Inspector's percentile scale
come from the statistics of the whole raster. The tiler computes them on a reduced
image of at most 1024 pixels per side.

`scripts/generate-statistics.mjs` stores its answer for every raster in
`statistics.json`, beside the point index, unchanged and keyed by the filename
`src/layersConfig.ts` uses. It asks the main instance through `docker exec`, since the
development proxy can hold an answer that is a day old, and restarts nothing. The app
reads that file once per page, before its first statistics are needed, and the browser
revalidates it on each page: an unchanged file costs a 304.

The app asks the tiler for a raster the file does not hold, and for every raster when
the file is missing or takes more than 5s. A console warning says so.

**The script runs again after a raster is added or its values change,** and after a
tiler upgrade. A raster replaced under the same filename otherwise keeps its previous
statistics, so its colors and classes follow the previous range. `--check` asks the
tiler for every raster again, lists those whose statistics are missing, different or no
longer needed, and exits 1 if there is one.

The effect on the start of the page is in `docs/measurements/page-start/`.

## Requests of a scan

A scan sends at most two requests, at once: one to the point service for the layers it
reads, one to the tiler for the layers left. In normal use the second is not needed,
since the app holds the values of the others. The tiler reads the small rasters whose
value file is not loaded, the rasters neither the app nor the service can read, the polar
and large ones when `assets.json` has no `pointService` field, and every raster until that
file has arrived. All values are shown together once both requests have ended.

The tiler's request is `/stac/point`. It takes one STAC item and a list of asset names,
and returns one value per named asset. Cost scales with the assets a request
names and not with the number of requests, so batching makes the request count
constant without changing the per-layer cost.

That item is the point index. It is a product of the raster directory, lives
beside it, and is not committed. It holds one asset per single-band raster,
keyed by the filename stem, with hrefs under the tiler's own mount. The
catalog under `public/stac` is a separate document for a separate consumer:
the browser reads it over HTTP for provenance, one item per dataset.
`src/layersConfig.ts` joins the two on the filename.

`scripts/generate-point-index.mjs` walks the raster directory and writes the
index, so an href always names a file that exists. One broken href fails a whole
request to the tiler and costs every layer it names. Rasters that do not open, and rasters
holding more than one band, are excluded and reported: each band is requested as
its own asset, so a multi-band asset fails every request naming it. The script
also reports both directions against `layersConfig.ts`: a file no layer
references, and a layer filename with no file.

The tiler holds a parsed item for the life of the worker process, keyed on the
item path with no expiry. The item filename is therefore fixed, and the script
restarts the point instance to clear the parsed copy.

One item can hold every raster because the tiler lists an item's assets without
copying them, which keeps the item's size out of the cost of a request. rio-tiler
does this from 9.4.3 on, so the point instance requires that version or later.
The measurements are in `docs/measurements/point-index/`.

The asset keys are served separately as `/point-index/assets.json`, from a
read-only mount of the same directory. The client reads that list once and drops
a layer whose key is absent, reporting it unavailable on its own. The index
itself never reaches the browser, which has no use for paths inside the tiler
container.

## Reading the assets of a batch

The point instance reads the assets of a batch one after another, in the thread
handling the request. `RIO_TILER_MAX_THREADS` set to `0` selects this mode.
rio-tiler's default reads them in a thread pool created for each request.

Opening a raster sets up its CRS through PROJ, which keeps one context per
thread. A thread created for a request starts without a context and sets one up
again for every asset it opens. titiler reuses the threads that handle requests,
so their context is already set up. On a hard drive, the assets of large rasters
are also read faster in sequence, since parallel reads compete for the disk.

Requests still run in parallel in titiler's thread pool: two scanners are served
side by side, each reading its batch in sequence. Values do not depend on the
setting.

The main instance reads one raster per request and keeps the default.

The setting is part of the point instance's definition, under "Defining the
point instance". The measurements are in `docs/measurements/raster-open/`.

## CRS names in the rasters

A GeoTIFF stores a Moon CRS as names, without an authority code. On every open,
GDAL looks those names up in the PROJ database: a name the database holds costs
tens of milliseconds, one it does not hold about 3 ms. The map rasters carry
names of the same length that the database does not hold:

| Rasters | Name GDAL writes | Name in the files |
|---|---|---|
| Moon 2015, global and polar | `Moon (2015) - Sphere / Ocentric` | `Moon (2015) - Sphere - Ocentric` |
| Geology (Moon 2000) | `Moon_2000_Equidistant_Cylindrical` | `Moon-2000-Equidistant-Cylindrical` |

The CRS definition is unchanged. GDAL reads the global rasters as
`IAU_2015:30100`, points, tiles and statistics are the same, and QGIS still
identifies the files.

`scripts/patch-crs-names.py` writes these names in place, in a few bytes of the
file header. A step that assigns a CRS, such as `gdal_translate -a_srs
IAU:30100`, writes the original names, so the patch runs after it. `--check`
lists the rasters that still hold an original name; the script's tests fail if
one is under `public/stac`.

The polar rasters also store their CRS as an ESRI WKT, in ESRI PE GeoTIFF keys.
For a projected CRS without a code, GDAL searches the database on every open
whatever the names, about 12 ms; it reads an ESRI PE WKT without that search, and
a polar raster opens in under 1 ms. The COG driver cannot write these keys, so
the processing scripts rewrite the patched COG with the GTiff driver and
`COPY_SRC_OVERVIEWS`, which keeps the COG layout, the pixels and the overviews.
QGIS identifies the files as `IAU_2015:30130` and `IAU_2015:30135`. The global
rasters keep standard keys: read from an ESRI PE WKT, their CRS puts longitude
first and no longer equals the tile grid's, which changes tiles.

`/cog/info` reports the CRS of a global raster as
`http://www.opengis.net/def/crs/IAU/2015/30100` and that of a polar raster as a
`PROJCS["Moon_2015_-_Sphere_-_Ocentric_North_Polar",...]` WKT (`South_Polar` at
the south pole), which the app reads as projected.

The app sends the WKT of the global rasters' CRS as `coord_crs` for the
scanner's batches and the Inspector's points and strips. It holds the renamed
name, so the tiler parses it without a database lookup; a code such as
`IAU:30100` costs a lookup on every request, and another on every move of a
point to a polar raster's CRS. The WKT compares equal to the global rasters'
CRS, so their points and shapes are read without a transform, and values are
the same as with the code.

The measurements are in `docs/measurements/raster-open/`.

## Caching

Tile responses are cached twice, in the browser and on disk at the proxy. A
tile is fully determined by its request URI, which includes the source raster
and the styling parameters, so a URI always denotes the same image. The proxy
cache is size-capped and evicts least recently used entries, and concurrent
requests for one tile collapse into a single upstream call.

Whole file statistics requested from the tiler, for a raster `statistics.json` does
not hold, share that cache. Their URI names the file and the requested percentiles, so
it also denotes one answer.
Statistics over a drawn shape are POST requests, which the proxy never caches.

Point queries are deliberately not cached. Each carries a distinct coordinate,
so the key space is unbounded and entries are never reused. Repeat suppression
is performed on the client, where the scanner omits a request when the cursor
resolves to a point it has already sampled.

Cached tiles expire after a day, at the proxy and in the browser. Until then, a
raster replaced under the same filename can show its previous tiles next to its new
values. `scripts/update-rasters.mjs` deletes the proxy's tiles; the browser's cache is
cleared by hand.

## After a raster changes

Four things are made from the rasters and do not follow a change by themselves: the
point index with the value files, the statistics, the cached tiles, and the parsed item
in the point instance. `scripts/update-rasters.mjs` brings them up to date in this order:

1. The point index and the value files. The generator restarts the point instance.
2. The statistics.
3. The proxy's cached tiles.
4. The comparison of the point service with the tiler, once the point instance answers
   again and the point service has looked at its list.

It writes nothing unless both tiler instances, the point service and the proxy run: without
the point instance, the generator writes an index without value files. It stops at the
first step that fails.

## Response outcomes

A point request produces one of three outcomes, and the scanner renders each
differently. The distinction is load-bearing: a failed request must not be
presented as a reading, nor as an absence of data.

| outcome | response | scanner state |
|---|---|---|
| a value exists at the point | a number for the asset | the value |
| the raster holds no data at the point | null for the asset | no data |
| the asset could not be read, or the request failed | the asset named in `unavailable` or missing from the answer, an error status, or no answer within 5s | unavailable |

Rasters covering the whole Moon still contain regions without data, so the
second case is common and is not an error. It is reported per asset, so one
layer holding no data leaves the others carrying values.

Each of the two requests fails alone: every layer it named is reported unavailable, and
the others keep their values. The point service also fails one asset at a time. The tiler
fails the whole request, so each cause is prevented at its own level:

| cause | prevented by |
|---|---|
| an asset key the index does not hold | the asset list, checked before the request |
| a stale parsed item | the generator restarting the point instance |
| a point outside a raster's footprint | the bounds filter, which omits that layer |

A point outside one named asset's footprint fails the tiler's whole request. The point
service answers null for that asset.

## Request pacing

The scanner tracks the cursor continuously, so pacing is applied on the client.
One scan runs at a time, its two requests included. A cursor move during a scan marks
the cursor as moved, and once the scan answers, the next one goes out at the cursor's latest
position, at least 100ms after the previous one. Points already sampled are
skipped. A value can therefore trail the cursor by one scan.

A cursor move never aborts a scan. Aborting closes the browser's connection, but
the tiler finishes the request, so aborted scans queue there and delay the last
one. From four layers on, a scan read by the tiler takes 100ms or more, and aborting on
every move would show no value while the cursor moves.

A right-click hold, its release and a change of selection abort the running scan
and send a new one at once. Pausing tracking and closing the scanner abort it
without sending.

A request with no answer within 5s is aborted and counts as failed, so a stuck
request does not block the scans after it. A failed request, or an answer without the
value of every raster it was asked for, is retried once, after 150ms, while the cursor is
still or during a hold. Once the cursor has
moved, its layers are reported unavailable at once and the next scan follows.
A 404 is never retried. With the cursor still, a service that accepts requests and never
answers therefore makes its layers unavailable after 10s, the time of two attempts, and
the values of the other layers wait for it. A stopped service is reported in under a
second.

A scan that answers after the cursor has left the Moon or every selected
layer's bounds is dropped. The scanner then shows what a scan there shows: no
indicator off the Moon, no values off every layer.

The measurements behind this pace are in `docs/measurements/scanner-latency/`.

## Configuration reference

This document describes structure and intent. The files below are the source of
truth for values and are expected to diverge from any figure quoted here.

| concern | file |
|---|---|
| routing, header allowlist, tile caching | `nginx.dev.conf.template`, `nginx.conf` |
| proxy and development services, exposed ports, point index mount, tile cache volume | `docker-compose.yml` |
| update after a raster changes: order, waits, checks | `scripts/update-rasters.mjs` |
| point index generation and the config cross-check | `scripts/generate-point-index.mjs` |
| value files: which rasters, format, stale check | `scripts/read-raster-values.py`, `scripts/point-values.mjs` |
| values read in the app | `src/services/pointGrids.ts` |
| point service: accepted rasters and values, open files and limits, HTTP | `point-service/raster.mjs`, `point-service/rasters.mjs`, `point-service/server.mjs` |
| point service container and `PARALLEL_READS` | `docker-compose.yml`; `Dockerfile` (stage `point-service`) and the README for production |
| point service compared with the tiler | `scripts/check-point-service.mjs` |
| whole file statistics: generation and check | `scripts/generate-statistics.mjs`, `scripts/read-raster-statistics.py` |
| whole file statistics in the app | `src/services/LayerStatsService.ts` |
| layer to filename and variant mapping | `src/layersConfig.ts` |
| tiler instances, worker counts, the point instance's `RIO_TILER_MAX_THREADS` | planetcantile repository, `docker-compose.override.yml` (not tracked; the point instance's definition is under "Defining the point instance") |
| tiler application and GDAL settings | planetcantile repository, `src/planetcantile/app.py` |
| client dispatch, retry, outcome mapping | `src/services/PointValueService.ts` |
| `coord_crs` of points and strips | `src/geoConfigExporter.ts` (`MOON_GEOGRAPHIC_CRS`) |
