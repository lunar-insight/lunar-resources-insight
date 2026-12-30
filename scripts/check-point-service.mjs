// Compares the point service's values with the tiler's, for every raster the service
// reads: cells drawn at random in blocks drawn at random, both sides of the edges between
// cells, the corners of the blocks, and both sides of the raster's outer edge. Takes
// about a minute.
//
//   DATA_PATH=<host raster directory> node scripts/check-point-service.mjs [address] [certificate]
//   node --env-file=.env scripts/check-point-service.mjs   (reads DATA_PATH from .env)
//
// The address is the app's, https://localhost:5173 by default. Both are asked through
// its proxy. The certificate is a PEM file to trust besides the public authorities, the
// development one by default. Writes nothing. Exits 1 when a value differs or a raster
// gives no answer.

import { readFile } from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { rootCertificates } from 'node:tls';
import { fileURLToPath } from 'node:url';
import { BLOCK_SIDE, Raster } from '../point-service/raster.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MOUNT_PREFIX = '/data/';
const MOON_RADIUS_M = 1737400;
const DEGREES = 180 / Math.PI;

const BLOCKS_PER_RASTER = 6;
// Differences printed for each raster.
const SHOWN = 5;

// Distance from an edge, in cells: 0.1 to 1 mm. Closer than about 1e-11, each side's
// rounding picks the cell.
const BESIDE = 1e-6;

const pick = count => Math.floor(Math.random() * count);
const beside = edge => edge + (Math.random() < 0.5 ? -BESIDE : BESIDE);

/** Degrees of a position given in cells from the raster's north-west corner. */
function degreesAt({ west, north, cellWidth, cellHeight, pole }, column, row) {
  const x = west + column * cellWidth;
  const y = north - row * cellHeight;
  if (!pole) return [x, y];
  const fromPole = 2 * Math.atan(Math.hypot(x, y) / 2 / MOON_RADIUS_M) * DEGREES;
  return [Math.atan2(x, -pole * y) * DEGREES, pole * (90 - fromPole)];
}

function positionsIn(raster) {
  const { width, height } = raster;
  const inside = [];
  for (let i = 0; i < BLOCKS_PER_RASTER; i++) {
    const left = pick(Math.ceil(width / BLOCK_SIDE)) * BLOCK_SIDE;
    const top = pick(Math.ceil(height / BLOCK_SIDE)) * BLOCK_SIDE;
    const columns = Math.min(BLOCK_SIDE, width - left);
    const rows = Math.min(BLOCK_SIDE, height - top);
    for (let j = 0; j < 4; j++) inside.push([left + Math.random() * columns, top + Math.random() * rows]);
    // Where two and four cells meet.
    inside.push([beside(left + pick(columns)), top + pick(rows) + 0.5], [left + pick(columns) + 0.5, beside(top + pick(rows))]);
    inside.push([beside(left + pick(columns)), beside(top + pick(rows))]);
    for (const column of [0.5, columns - 0.5]) for (const row of [0.5, rows - 0.5]) inside.push([left + column, top + row]);
  }
  const [x, y] = [pick(width) + 0.5, pick(height) + 0.5];
  const edge = [-BESIDE, BESIDE].flatMap(distance =>
    [[distance, y], [width + distance, y], [x, distance], [x, height + distance]]);
  return [...inside, ...edge].map(([column, row]) => degreesAt(raster, column, row))
    .filter(([lon, lat]) => Math.abs(lon) <= 180 && Math.abs(lat) <= 90);
}

async function agentFor(address, certificate) {
  if (!address.startsWith('https:')) return new http.Agent({ keepAlive: true });
  return new https.Agent({ keepAlive: true, ca: [...rootCertificates, await readFile(certificate, 'utf8')] });
}

function get(agent, url) {
  return new Promise((resolve, reject) => {
    (url.startsWith('https:') ? https : http).get(url, { agent }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => resolve({ status: response.statusCode, body: Buffer.concat(chunks).toString() }));
    }).on('error', reject);
  });
}

// The CRS the app sends with its positions, written there as pieces of one text.
async function appCrs() {
  const source = await readFile(path.join(repoRoot, 'src', 'geoConfigExporter.ts'), 'utf8');
  const [pieces] = source.slice(source.indexOf('MOON_GEOGRAPHIC_CRS =')).match(/(\s*'[^']*'(\s*\+)?)+/);
  return [...pieces.matchAll(/'([^']*)'/g)].map(match => match[1]).join('');
}

async function main() {
  const [address = 'https://localhost:5173', certificate = path.join(repoRoot, 'dev-certificate', 'certificate.pem')] = process.argv.slice(2);
  const { DATA_PATH } = process.env;
  if (!DATA_PATH) throw new Error('DATA_PATH must point at the host raster directory.');

  const agent = await agentFor(address, certificate);
  const crs = encodeURIComponent(await appCrs());
  const list = await get(agent, `${address}/point-index/assets.json`);
  if (list.status !== 200) throw new Error(`${address}/point-index/assets.json: HTTP ${list.status}`);
  const { pointService = [] } = JSON.parse(list.body);
  if (pointService.length === 0) throw new Error('assets.json names no raster of the point service.');
  const { assets } = JSON.parse(await readFile(path.join(DATA_PATH, 'index', 'point-index.json'), 'utf8'));

  // The service's value, or undefined when it could not read the raster.
  const fromService = async (key, position) => {
    const { status, body } = await get(agent, `${address}/points/${position}?assets=${encodeURIComponent(key)}`);
    return status === 200 ? JSON.parse(body).values[key] : undefined;
  };
  // The tiler fails a request for a position outside the raster, where the service gives null.
  const fromTiler = async (key, position) => {
    const { status, body } = await get(agent, `${address}/stac/point/${position}?url=/data/index/point-index.json` +
      `&assets=${encodeURIComponent(key)}&asset_as_band=true&coord_crs=${crs}`);
    return status === 200 ? JSON.parse(body).values[0] : 'outside';
  };

  let bad = 0;
  for (const key of pointService) {
    const raster = await Raster.open(path.join(DATA_PATH, assets[key].href.slice(MOUNT_PREFIX.length)));
    await raster.close();
    const differences = [];
    const positions = positionsIn(raster);
    let noData = 0;
    let outside = 0;
    for (const position of positions) {
      const [own, tiler] = await Promise.all([fromService(key, position), fromTiler(key, position)]);
      if (tiler === 'outside') outside += 1;
      else if (tiler === null) noData += 1;
      const expected = tiler === 'outside' ? null : tiler;
      if (own !== expected) differences.push(`${position}: ${own === undefined ? 'unavailable' : own}, the tiler ${tiler}`);
    }
    // Only the outer edge is outside. More means that the tiler does not answer.
    if (outside > positions.length / 2) differences.unshift('the tiler gives no answer for most positions');
    bad += differences.length;
    console.log(`${key}: ${positions.length} positions, ${noData} without data, ${outside} outside, ${differences.length} differences`);
    for (const difference of differences.slice(0, SHOWN)) console.log(`  ${difference}`);
  }
  agent.destroy();
  console.log(`${pointService.length} rasters, ${bad} differences`);
  return bad === 0 ? 0 : 1;
}

try {
  process.exitCode = await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
