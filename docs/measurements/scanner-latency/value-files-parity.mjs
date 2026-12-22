// Compares the value files with the tiler: every layer that has one, read with the
// app's own class (src/services/pointGrids.ts) and through /stac/point.
//
// Layers are grouped by grid. Each grid is read at random positions over the whole
// globe and on cell edges, the grid's outer edges included. The tiler refuses a
// position outside a raster, and the app must then hold no value there.
//
// Run from the repository root, with the development stack running (Node 22.15 or later):
//
//   node docs/measurements/scanner-latency/value-files-parity.mjs <DATA_PATH>/index [seed]

import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

const BASE = process.env.APP_BASE ?? 'http://localhost:5173';
const CONCURRENCY = 3;
const root = new URL('../../../', import.meta.url);
const [indexDir, seedArgument] = process.argv.slice(2);

// The class imports the app's configuration for one URL. Here that URL is the asset
// key, and fetch reads the file of that key.
registerHooks({
  resolve: (specifier, context, next) => specifier === '../geoConfigExporter'
    ? { url: 'data:text/javascript,export const pointIndexValuesUrl = key => key', format: 'module', shortCircuit: true }
    : next(specifier, context),
});
const request = globalThis.fetch;
globalThis.fetch = async key => ({
  ok: true,
  arrayBuffer: async () => new Uint8Array(gunzipSync(readFileSync(`${indexDir}/values/${key}.f32.gz`))).buffer,
});
const { PointGrids } = await import(new URL('src/services/pointGrids.ts', root));

const config = readFileSync(new URL('src/geoConfigExporter.ts', root), 'utf8');
const crs = config.match(/MOON_GEOGRAPHIC_CRS =\s*([^;]+);/)[1].split('+').map(part => part.trim().slice(1, -1)).join('');

const { grids } = JSON.parse(readFileSync(`${indexDir}/assets.json`, 'utf8'));
const app = new PointGrids();
app.setGrids(grids);
await Promise.all(Object.keys(grids).map(key => app.load(key)));

let seed = Number(seedArgument ?? 70);
const random = () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};
const integer = below => Math.floor(random() * below);

const groups = Map.groupBy(Object.entries(grids), ([, g]) =>
  [g.width, g.height, g.west, g.north, g.cellWidth, g.cellHeight].join());
const jobs = [];
for (const group of groups.values()) {
  const keys = group.map(([key]) => key);
  const g = group[0][1];
  const [east, south] = [g.west + g.cellWidth * g.width, g.north - g.cellHeight * g.height];
  const lon = () => g.west + (east - g.west) * random();
  const lat = () => g.north - (g.north - south) * random();
  const edgeLon = () => g.west + g.cellWidth * integer(g.width + 1);
  const edgeLat = () => g.north - g.cellHeight * integer(g.height + 1);
  const add = (kind, x, y) => jobs.push({ keys, kind, lon: x, lat: y });

  for (let i = 0; i < 40; i++) add('random', -180 + 360 * random(), -90 + 180 * random());
  for (let i = 0; i < 20; i++) {
    add('edge', edgeLon(), lat());
    add('edge', lon(), edgeLat());
    add('edge', edgeLon(), edgeLat());
  }
  add('edge', g.west, lat());
  add('edge', east, lat());
  add('edge', lon(), g.north);
  add('edge', lon(), south);
}

const readings = { random: 0, edge: 0 };
const tilerAnswers = { value: 0, 'no data': 0, outside: 0 };
const differences = [];

async function compare({ keys, kind, lon, lat }) {
  const query = new URLSearchParams({ url: '/data/index/point-index.json', asset_as_band: 'true', coord_crs: crs });
  keys.forEach(key => query.append('assets', key));
  const response = await request(`${BASE}/stac/point/${lon},${lat}?${query}`);
  const answer = response.ok ? await response.json() : null;
  for (const key of keys) {
    const tiler = answer ? answer.values[answer.band_descriptions.indexOf(key)] : null;
    const held = app.valueAt(key, lon, lat);
    readings[kind]++;
    tilerAnswers[!answer ? 'outside' : tiler === null ? 'no data' : 'value']++;
    if (held !== tiler) differences.push({ key, kind, lon, lat, tiler, held, status: response.status });
  }
}

await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
  while (jobs.length > 0) await compare(jobs.pop());
}));

console.log(JSON.stringify({
  layers: Object.keys(grids).length, grids: groups.size, readings, tiler: tilerAnswers,
  differences: differences.length, first: differences.slice(0, 5),
}));
