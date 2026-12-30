# Lunar Resources Insight

## _Prospecting lunar resources on a 3D Moon_

Lunar Resources Insight is a web application for prospecting lunar resources. It shows on a 3D globe where materials that could be used on the Moon are likely to be, from published orbital maps.

### Why

Using lunar materials for oxygen, water, metals or construction starts with knowing where to look. The maps that show this are scattered across archives, formats and projections. The app gathers them in one place, with their sources, so that a region can be screened in minutes, before deciding whether it deserves a detailed study.

### Who it is for

- Engineers, students and space enthusiasts who want to know where lunar materials could be found, with or without a background in geochemistry.
- Planetary scientists who want a quick look at a region before a detailed study in GIS software.

### What this app is

- A prospecting tool: it screens the Moon for places where a resource is likely and worth a closer look.
- Maps of chemical elements, oxides and minerals from Lunar Prospector, Kaguya and Chandrayaan-2, at resolutions from tens of meters to hundreds of kilometers per pixel, and a global geological map.
- The source, resolution and metadata of every map.
- Open source (Mozilla Public License 2.0) and free to use in a browser.

### Analysis

Analysis in the app ranks and compares places; it does not estimate quantities.

- Available: values under the cursor for several maps at once, statistics of an area compared with the whole Moon, a profile along a line, places compared side by side, and CSV export.
- Planned: finding where several maps meet chosen conditions or reach their highest values, the share of an area above a threshold, ranking places by a weighted score, comparing a crater with its surroundings, and plotting two maps against each other.

### What this app is not

- A resource assessment: it gives no reserves, tonnages or minable grades.
- A final answer. The maps come from instruments in orbit that measure only the uppermost surface, with few ground samples to check them, and they carry significant uncertainty. A likely deposit still needs measurements on the ground.
- A geological study tool: maps are read for the materials they point to, not for the Moon's history.
- A mission planning tool, or a replacement for GIS software in scientific work. Maps do not change with the date: conditions that vary, such as sunlight, are shown as long-term averages.

## Important information

This project is a work in progress and not in a ready to use state.

## Technology

Lunar Resources Insight use different technologies to work properly:

- [Node.js](https://nodejs.org/) - Javascript runtime environment.
- [Vite](https://vitejs.dev/) - Frontend build tool and dev server.
- [CesiumJS](https://cesium.com/platform/cesiumjs/) - 3D globe.
- [Docker](https://www.docker.com/) - Runs the dev server, the tests, npm and the production image.
- [Planetcantile](https://github.com/AndrewAnnex/planetcantile)

`docs/architecture/build-and-dependency-security.md` explains where npm package code runs and what the builds check.

### Configuration

Create `.env` in the project root; it holds local paths and is not committed. `.env.production` holds no secrets and is committed.

### ENV Files

Two env files are used, one per environment. The dev server reads `.env`; the production image build reads `.env.production`.

**`.env`** (development only, not committed):

```
NODE_ENV=development

# Empty string: tile API calls use relative paths (/cog/, /stac/, /colorMaps/)
# routed through the nginx dev proxy on the same origin, avoiding cross-origin issues.
VITE_SERVER_URL=

# Container-internal base path for COG (.tif) tile requests sent to planetcantile.
# Always /data. The actual host directory is set via DATA_PATH in planetcantile's .env file.
VITE_WORKSPACE_PATH=/data

# Terrain served by the nginx dev proxy on the same origin.
VITE_TERRAIN_URL=/terrain

# Host path to the Cesium terrain tiles directory, mounted read-only into the proxy.
TERRAIN_PATH=<path to the terrain directory>

# Host path to the raster directory, the same value as DATA_PATH in planetcantile's .env.
# Read by the point index and statistics scripts, and mounted read-only into the point
# service. Its index/ folder is mounted read-only into the proxy.
DATA_PATH=<path to the raster directory>
```

**`.env.production`** (production only):

```
NODE_ENV=production

# Empty string: tile API calls use relative paths (/cog/, /stac/, /colorMaps/)
# so they route through the production nginx on the same origin.
VITE_SERVER_URL=

# Container-internal base path for COG requests sent to planetcantile. Always /data.
VITE_WORKSPACE_PATH=/data

# Terrain served by the production nginx on the same origin.
VITE_TERRAIN_URL=/terrain
```

> `VITE_SERVER_URL` must not be removed entirely. An empty string is intentional and routes requests through nginx. Without `VITE_SERVER_URL` or `VITE_WORKSPACE_PATH`, the app throws on startup.


### Terrain

The layer.json file should have EPSG:4326 due to CesiumTerrainProvider that does not support the code IAU:30100. The two projection are geographically compatible (lat/lon -90 to 90 and -180 to 180)

Command used: 

``gdalwarp -t_srs "+proj=longlat +a=1737400 +b=1737400 +no_defs" -r bilinear input.tif output.tif``

### Data

Test data:
- [Global20ppd Titanium, Calcium, Magnesium and Iron](https://zenodo.org/records/5762834)

Converted via:

```
gdal_translate -a_srs IAU_2015:30100 input.tif output.tif

gdal_translate -of COG -co "COMPRESS=DEFLATE" -co "PREDICTOR=2" ^
-co "BLOCKSIZE=256" ^
-co "OVERVIEW_RESAMPLING=AVERAGE" ^
-co "OVERVIEWS=AUTO" geology_moon.tif geology_moon_cog.tif
```

### After a raster changes

```sh
node scripts/update-rasters.mjs
```

Run it after adding, replacing or removing a raster, and after upgrading planetcantile,
with the app and the planetcantile containers running. It takes about two minutes. It runs
the three scripts below in order, deletes the map tiles the development proxy stored, and
stops at the first step that fails. Read the lists it prints: a new raster that no layer
references, or that the point service cannot read, is named there and does not stop it.

The browser keeps map tiles for a day. After replacing a raster under the same name, clear
its cache.

With `--check` it writes nothing, says what is out of date, and exits 1 if there is
something. The statistics tell whether a raster was added or removed. Stored map tiles are
not checked.

### Point index

The scanner reads the small rasters from value files that the app loads, and the polar
and large ones from the point service (`point-service/`). The value files, the list of
the service's rasters and the STAC item the tiler reads are generated from the raster
directory:

```sh
node --env-file=.env --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/generate-point-index.mjs
```

It writes `<DATA_PATH>/index/point-index.json`, `<DATA_PATH>/index/assets.json` and
one value file per small raster in `<DATA_PATH>/index/values/`, restarts the point
tiler instance, and compares the raster directory with `src/layersConfig.ts`. None
of these files is committed. The point service finds the new list by itself within 5
seconds. The script prints the rasters the service cannot read: the tiler answers for
them, more slowly.

The point tiler instance reads the values, so it must be running. Without it the
script writes no value file, and the app asks the tiler for the small rasters.

It exits 1 when a raster did not open or its values could not be read. With `--check`
the script writes nothing, lists the value files whose raster changed or could not
be read, and exits 1 if there is one.

### Point service check

```sh
node --env-file=.env scripts/check-point-service.mjs [address]
```

It compares the values of the point service with the tiler's for every raster the service
reads, through the running app (`https://localhost:5173` by default), in about a minute.
A second argument names another certificate to trust than the development one.
It prints the differences and exits 1 if there is one.

Run it alone after a change in `point-service/`. `docker compose logs point-service`
shows the rasters opened, and the reason for each one it could not read.

### Layer statistics

The app reads the statistics that set the color ranges and the classes from one file,
which holds the tiler's answer for every raster:

```sh
node --env-file=.env --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/generate-statistics.mjs
```

It writes `<DATA_PATH>/index/statistics.json`, which is not committed. The planetcantile
containers must be running; none is restarted.

Without an entry in the file the app asks the tiler, but a raster replaced under the
same name keeps its previous colors and classes until the script runs. With `--check`
the script writes nothing, lists the rasters whose statistics differ from the tiler's,
and exits 1 if there is one.

## Development

npm package code runs only in containers, never on the host. Requires Docker and the planetcantile containers.

Each start of the dev server or the tests first runs `launch-check`: npm audit and the OSV database check the lockfile, and a high or critical advisory or a known malicious package stops the launch (`docker compose logs launch-check` shows why). Without internet it warns and continues. To start despite an advisory that has no fix yet: `docker compose up certificate`, then `docker compose up -d --no-deps dev point-service proxy`.

```sh
docker compose up -d --build -V
```

| Service | URL |
|---------|-----|
| App | https://localhost:5173 |

| Situation | Command |
|-----------|---------|
| First start, or after a change to the dependencies or `Dockerfile.dev` | `docker compose up -d --build -V` (`-V` renews the `node_modules` volume) |
| Restart | `docker compose up -d` |
| Code changes | None, the page reloads |
| Changes in `point-service/` | `docker compose restart point-service` |
| Stop | `docker compose down` |

`scripts/open-app.sh` opens the app in a separate Firefox profile whose pages can reach only localhost.

### Development certificate

The app is served over HTTPS and HTTP/2, as in production. The `certificate` service makes a certificate for `localhost` in `dev-certificate/`, which git and the image build ignore. It is self-signed, valid for a year, and is not to be installed in the system. Firefox warns about it on the first visit: "Advanced", then "Accept the Risk and Continue". The profile keeps the answer.

`docker compose up -d` makes a new certificate when it is missing or has less than 30 days left. After that, run `docker compose restart proxy` and accept it again in Firefox. To replace it earlier, delete `dev-certificate/` first.

An `http://localhost:5173` address redirects to HTTPS. When the page does not open at all, `docker compose logs proxy` says why.

`scripts/sync-node-modules.sh` copies `node_modules` from the dev image to the host for editor types. Run it after `docker compose build dev`. Nothing in that copy runs on the host.

### Tests

```sh
docker compose run --rm test               # full suite
docker compose run --rm test run <file>    # one file
docker compose run --rm test watch [file]  # rerun on save
docker compose run --rm test run --coverage           # full suite with coverage
docker compose run --rm test run --coverage <file>    # coverage of one test file's run
```

The test container has no network and reads the source read-only. Coverage (V8, configured in `vite.config.ts`) prints its report to the terminal, since the container cannot write to the repository.

### Dependencies

npm runs through `scripts/deps.sh`, in a container that cannot reach the host files. `.npmrc` refuses versions published less than 7 days ago and saves exact versions.

```sh
scripts/deps.sh install --package-lock-only <package>@<version>
scripts/deps.sh uninstall --package-lock-only <package>
scripts/deps.sh audit fix --package-lock-only    # repeat until the lockfile stops changing
scripts/deps.sh outdated
```

After a change:

1. Review the lockfile: `git show HEAD:package-lock.json > /tmp/old.json`, then `node scripts/lockdiff.cjs /tmp/old.json package-lock.json`. It lists the changed packages and flags any not served by registry.npmjs.org or without an integrity hash.
2. `docker compose build dev` (fails on a high advisory or an invalid signature), `docker compose up -d -V`, run the tests, `scripts/sync-node-modules.sh`.
3. `scripts/osv-scan.sh` checks the lockfile against the OSV database, which also lists known malicious packages.

New advisories appear after a dependency is installed. `launch-check` catches them at the next start, without a rebuild.

A security fix younger than 7 days needs an exception:

1. Check that the advisory applies: the package reaches production (`scripts/deps.sh ls <package>`) and the vulnerable code is used.
2. Review the change: `scripts/deps.sh diff --min-release-age=0 --diff=<package>@<old> --diff=<package>@<new>`.
3. Install it alone: `scripts/deps.sh install --package-lock-only --min-release-age-exclude=<package> <package>@<new>`.
4. Record the package, version, date and reason in the commit message.

Base images (`node`, `openresty`, OSV-Scanner) are pinned by digest in the Dockerfiles, `docker-compose.yml` and `scripts/osv-scan.sh`. Update them on purpose, to a build published at least 7 days earlier, and keep the version tag next to the digest.

## Production

Vite bakes environment variables at build time, so `.env.production` must exist before building.

```sh
docker build --no-cache -t lunar-resources-insight .
docker build --target point-service -t lunar-resources-insight-point-service .
```

The second command builds the image of the point service from the checked build of the first.

`--no-cache` makes the audit and the signature check run again; a cached build reuses their earlier result. The build fails on a high advisory, a known malicious package, an invalid signature, a missing or loosened security setting or an nginx location that the asset rule would shadow (`scripts/check-hardening.cjs`), a failing test, or a host in the bundle that is missing from `scripts/bundle-hosts.txt`.

After editing `.npmrc`, a Dockerfile, `docker-compose.yml` or an nginx config, run `node scripts/check-hardening.cjs`. On the host it also checks the dev nginx template, which the build does not see. `node --test "scripts/tests/*.test.cjs"` tests the checks themselves (the build runs it too); run it after changing a check script.

The image proxies `/cog/` and `/colorMaps/` to `planetcantile` and `/stac/point` to `planetcantile-point`, so the container joins their network. That network is internal, so the port is published on the default network first. It proxies `/points/` to `point-service`, on an internal network that holds only the two containers. Terrain tiles are served at `/terrain/` from a read-only mount of the terrain directory:

```sh
docker network create --internal lunar-point-service-net
docker run -d --name lunar-resources-insight-point-service --restart unless-stopped \
  --network lunar-point-service-net --network-alias point-service \
  --read-only --cap-drop ALL --security-opt no-new-privileges --pids-limit 128 -m 512m \
  -e PARALLEL_READS=16 -e UV_THREADPOOL_SIZE=20 \
  -v <DATA_PATH>:/data:ro lunar-resources-insight-point-service

docker create --name lunar-resources-insight -p 80:80 -p 443:443 \
  -v <CERTIFICATE>:/etc/nginx/tls/certificate.pem:ro \
  -v <KEY>:/etc/nginx/tls/key.pem:ro \
  -v <DATA_PATH>/index:/srv/point-index:ro \
  -v <TERRAIN_PATH>:/srv/static/terrain:ro lunar-resources-insight
docker network connect planetcantile_app-net lunar-resources-insight
docker network connect lunar-point-service-net lunar-resources-insight
docker start lunar-resources-insight
```

`<DATA_PATH>` and `<TERRAIN_PATH>` are the same directories as in `.env`. `PARALLEL_READS=16` suits rasters on an SSD; on a hard drive, leave out both `-e` options. The app also runs without the point service, whose layers are then unavailable in the scanner.

`<CERTIFICATE>` is the PEM file of the certificate followed by its intermediate certificates, and `<KEY>` its private key. nginx serves the app on port 443 over HTTPS and HTTP/2, and redirects port 80 to it. Without the two files it stops, and `docker logs lunar-resources-insight` names the missing one. After a renewal, `docker restart lunar-resources-insight` loads the new files.

To try the image on a development machine, replace both `-p` options with `-p 127.0.0.1:8443:443` and both certificate mounts with `-v <repository>/dev-certificate:/etc/nginx/tls:ro`, then open `https://localhost:8443`.
