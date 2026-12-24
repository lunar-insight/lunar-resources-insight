// Tests scripts/check-point-service.mjs against a server that stands in for the app's
// proxy, on small TIFFs in a temporary directory. Node built-ins only.
//   node --test "scripts/tests/*.test.cjs"
const { test, before, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const https = require('https');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const { makeCertificate, skip } = require('./certificate-fixture.cjs');
const { tiff } = require('./tiff-fixture.cjs');

const script = path.join(__dirname, '..', 'check-point-service.mjs');
const KEYS = ['global', 'north', 'south'];

let work;
let server;
let answers;
let Raster;
let CRS_KEYS;
before(async () => {
  ({ Raster, CRS_KEYS } = await import(pathToFileURL(path.join(__dirname, '..', '..', 'point-service', 'raster.mjs')).href));
});
beforeEach(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'check-point-service-test-'));
  fs.mkdirSync(path.join(work, 'index'));
  const polar = { scale: 1000, west: -300000, north: 300000, width: 600, height: 600 };
  fs.writeFileSync(path.join(work, 'global.tif'), tiff({ crs: CRS_KEYS.get(0), scale: 0.5, west: -150, north: 80, width: 600, height: 300 }));
  fs.writeFileSync(path.join(work, 'north.tif'), tiff({ crs: CRS_KEYS.get(1), ...polar }));
  fs.writeFileSync(path.join(work, 'south.tif'), tiff({ crs: CRS_KEYS.get(-1), ...polar }));
  const assets = Object.fromEntries(KEYS.map(key => [key, { href: `/data/${key}.tif` }]));
  fs.writeFileSync(path.join(work, 'index', 'point-index.json'), JSON.stringify({ assets }));

  const grids = {};
  for (const key of KEYS) {
    grids[key] = await Raster.open(path.join(work, `${key}.tif`));
    await grids[key].close();
  }
  // Both sides give the cell's row and column, and no data on every tenth row.
  const cellValue = (key, lon, lat) => {
    const cell = grids[key].locate(lon, lat);
    if (!cell) return undefined;
    return cell.row % 10 === 0 ? null : cell.block * 1e6 + cell.row * 1000 + cell.column;
  };
  answers = {
    list: () => [200, { assets: KEYS, pointService: KEYS }],
    service: (key, lon, lat) => [200, { values: { [key]: cellValue(key, lon, lat) ?? null }, unavailable: [] }],
    tiler: (key, lon, lat) => {
      const value = cellValue(key, lon, lat);
      return value === undefined ? [502, {}] : [200, { values: [value] }];
    },
  };
  server = http.createServer((request, response) => {
    const { pathname, searchParams } = new URL(request.url, 'http://localhost');
    const [lon, lat] = pathname.split('/').at(-1).split(',').map(Number);
    const side = pathname.startsWith('/points/') ? 'service' : pathname.startsWith('/stac/point/') ? 'tiler' : 'list';
    if (side === 'tiler') assert.match(searchParams.get('coord_crs'), /^GEOGCS\[.*EAST\]\]$/);
    const [status, body] = answers[side](searchParams.get('assets'), lon, lat);
    response.writeHead(status);
    response.end(JSON.stringify(body));
  });
  await new Promise(resolve => { server.listen(0, '127.0.0.1', resolve); });
});
afterEach(async () => {
  server.closeAllConnections();
  await new Promise(resolve => { server.close(resolve); });
  fs.rmSync(work, { recursive: true, force: true });
});

function run(env = { DATA_PATH: work }, args = [`http://127.0.0.1:${server.address().port}`]) {
  const inherited = { ...process.env };
  delete inherited.DATA_PATH;
  const child = spawn(process.execPath, [script, ...args], { env: { ...inherited, ...env } });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { output += chunk; });
  return new Promise(resolve => { child.on('close', status => resolve({ status, output })); });
}

test('passes when every value is the same, edges and no data included', async () => {
  const { status, output } = await run();
  assert.equal(status, 0, output);
  for (const key of KEYS) {
    const [, positions, noData, outside] = output.match(new RegExp(`${key}: (\\d+) positions, (\\d+) without data, (\\d+) outside, 0 differences`));
    assert.ok(Number(positions) > 60 && Number(noData) > 0, output);
    // One beyond each side, and more where a random edge is an outer one.
    assert.ok(Number(outside) >= 4, output);
  }
  assert.match(output, /3 rasters, 0 differences\n$/);
});

test('prints the first differences of a raster and exits 1', async () => {
  const { service } = answers;
  answers.service = (key, lon, lat) => (key === 'north' ? [200, { values: { north: -1 }, unavailable: [] }] : service(key, lon, lat));
  const { status, output } = await run();
  assert.equal(status, 1);
  assert.match(output, /global: .* 0 differences\nnorth: .*[1-9] differences\n( {2}\S+: -1, the tiler .*\n){5}south: .* 0 differences/);
});

test('counts a raster the service cannot read, and a service that fails', async () => {
  answers.service = key => (key === 'north' ? [502, {}] : [200, { values: {}, unavailable: [key] }]);
  const { status, output } = await run();
  assert.equal(status, 1);
  assert.equal(output.match(/: unavailable, the tiler/g).length, 15);
});

test('counts a tiler that gives no answer, even next to no data', async () => {
  answers.service = key => [200, { values: { [key]: null }, unavailable: [] }];
  answers.tiler = () => [502, {}];
  const { status, output } = await run();
  assert.equal(status, 1);
  assert.equal(output.match(/the tiler gives no answer for most positions/g).length, 3);
});

test('says what is missing', async () => {
  assert.deepEqual(await run({}, []), { status: 1, output: 'DATA_PATH must point at the host raster directory.\n' });
  answers.list = () => [200, { assets: KEYS }];
  assert.match((await run()).output, /names no raster of the point service/);
  answers.list = () => [404, {}];
  const { status, output } = await run();
  assert.deepEqual([status, output.includes('assets.json: HTTP 404')], [1, true]);
  assert.match((await run({ DATA_PATH: work }, ['http://127.0.0.1:1'])).output, /ECONNREFUSED/);
});

test('asks over HTTPS with a certificate it is told to trust, and no other', { skip }, async () => {
  const [ownFolder, otherFolder] = ['own', 'other'].map(name => path.join(work, name));
  const own = makeCertificate(ownFolder);
  makeCertificate(otherFolder);
  const secure = https.createServer(own, (...exchange) => server.emit('request', ...exchange));
  await new Promise(resolve => { secure.listen(0, '127.0.0.1', resolve); });
  const askWith = folder => run({ DATA_PATH: work }, [`https://localhost:${secure.address().port}`, path.join(folder, 'certificate.pem')]);
  try {
    const { status, output } = await askWith(ownFolder);
    assert.deepEqual([status, output.includes('3 rasters, 0 differences')], [0, true], output);
    const refused = await askWith(otherFolder);
    assert.deepEqual([refused.status, refused.output.includes('self-signed certificate')], [1, true], refused.output);
    const missing = await askWith(work);
    assert.deepEqual([missing.status, missing.output.includes('ENOENT')], [1, true], missing.output);
  } finally {
    secure.closeAllConnections();
    await new Promise(resolve => { secure.close(resolve); });
  }
});
