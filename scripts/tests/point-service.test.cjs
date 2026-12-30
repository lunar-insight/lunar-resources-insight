// Tests point-service/ on small TIFFs written in a temporary directory. Node built-ins only.
//   node --test "scripts/tests/*.test.cjs"
const { test, before, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const zlib = require('zlib');
const { tiff } = require('./tiff-fixture.cjs');

const zeros = zlib.deflateSync(Buffer.alloc(512 * 512 * 4));
const SERVICE = path.join(__dirname, '..', '..', 'point-service');
const load = name => import(pathToFileURL(path.join(SERVICE, name)).href);

let Raster;
let CRS_KEYS;
let Rasters;
let start;
let global;
before(async () => {
  ({ Raster, CRS_KEYS } = await load('raster.mjs'));
  ({ Rasters } = await load('rasters.mjs'));
  ({ start } = await load('server.mjs'));
  global = CRS_KEYS.get(0);
});

let work;
let log;
let toClose;
beforeEach(() => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'point-service-test-'));
  fs.mkdirSync(path.join(work, 'index'));
  log = [];
  toClose = [];
});
afterEach(async () => {
  for (const close of toClose) await close();
  fs.rmSync(work, { recursive: true, force: true });
});

const file = name => path.join(work, `${name}.tif`);
const write = (name, options) => fs.writeFileSync(file(name), tiff({ crs: global, ...options }));
async function openRaster(options) {
  write('one', options);
  const raster = await Raster.open(file('one'));
  toClose.push(() => raster.close());
  return raster;
}
async function read(raster, lon, lat) {
  const cell = raster.locate(lon, lat);
  if (!cell) return 'outside';
  const data = raster.isEmpty(cell.block) ? null : await raster.unpack(await raster.readBlock(cell.block));
  return raster.valueAt(data, cell.row, cell.column);
}
// The middle of a cell of the default fixture grid: 0.01 degree cells from -3, 2.6.
const middle = (row, column) => [-3 + (column + 0.5) * 0.01, 2.6 - (row + 0.5) * 0.01];
const CELLS = [[0, 0], [0, 511], [0, 512], [511, 511], [512, 0], [512, 599], [519, 599], [100, 300]];

// --- raster.mjs ---

test('the CRSs are those of the map rasters', () => {
  const digests = [...CRS_KEYS].map(([pole, { keys, doubles, text }]) =>
    [pole, crypto.createHash('sha256').update(JSON.stringify([keys, doubles, text])).digest('hex')]);
  assert.deepEqual(digests, [
    [0, '0a5bb2adae7fb6848a0354789785d670760036acbc90a3bbbf9a06b35aca3eb8'],
    [1, 'e5cc2f0d06603608898cea073ccc86ae47a36a529cecafeb62efd0e83668d2a8'],
    [-1, '369bdc59e1dd441fc2d184422bd9e06fba7861904fb39abee054ceeb9382ca52'],
  ]);
});

for (const big of [false, true]) {
  for (const type of ['float32', 'uint8']) {
    test(`reads the cells of a ${big ? 'BigTIFF' : 'classic TIFF'} of ${type}`, async () => {
      const valueAt = (row, column) => (type === 'uint8' ? (row * 3 + column) % 256 : row - column / 7);
      const raster = await openRaster({ big, type, valueAt });
      for (const [row, column] of CELLS) {
        assert.equal(await read(raster, ...middle(row, column)), Math.fround(valueAt(row, column)), `${row}, ${column}`);
      }
    });
  }
}

test('counts the edges of the raster as outside, and gives a cell its north and west edges', async () => {
  const raster = await openRaster({ scale: 0.5, west: -150, north: 85, width: 600, height: 340, valueAt: (row, column) => row * 1000 + column });
  for (const [lon, lat] of [[-150, 10], [150, 10], [10, 85], [10, -85], [-151, 10], [10, 86]]) {
    assert.equal(await read(raster, lon, lat), 'outside', `${lon}, ${lat}`);
  }
  assert.equal(await read(raster, -149.5, 84.5), 1001);
  assert.equal(await read(raster, -149.501, 84.501), 0);
});

for (const [pole, name] of [[1, 'north'], [-1, 'south']]) {
  test(`reads a polar map of the ${name} pole`, async () => {
    // 600 cells of 1 km, the pole at the center.
    const raster = await openRaster({
      crs: CRS_KEYS.get(pole), width: 600, height: 600, scale: 1000, west: -300000, north: 300000,
      valueAt: (row, column) => row * 1000 + column,
    });
    // 100.5 km from the pole along each axis, in degrees of latitude.
    const lat = pole * (90 - (2 * Math.atan(100500 / 2 / 1737400) * 180) / Math.PI);
    const values = [];
    for (const lon of [0.1, 90.1, 179.9, -89.9]) values.push(await read(raster, lon, lat));
    // Longitude 0 points down the map in the north and up in the south, 90 points right in both.
    assert.deepEqual(values, pole === 1 ? [400300, 299400, 199300, 300199] : [199300, 300400, 400300, 299199]);
    assert.equal(await read(raster, 10, pole * 60), 'outside');
    assert.equal(await read(raster, 10, -pole * 90), 'outside');
  });
}

for (const [name, options, expected] of [
  ['the nodata value, compared as float32', { nodata: '-3.4028234663852886e+38', valueAt: () => -3.4028234663852886e38 }, null],
  ['a nodata value float32 rounds', { nodata: '0.1', valueAt: () => 0.1 }, null],
  ['nodata nan', { nodata: 'nan', valueAt: () => NaN }, null],
  ['NaN without nodata', { valueAt: () => NaN }, null],
  ['the nodata value of a uint8 raster', { type: 'uint8', nodata: '255', valueAt: () => 255 }, null],
  ['another value than nodata', { type: 'uint8', nodata: '255', valueAt: () => 254 }, 254],
  ['an empty block with nodata', { nodata: '-9999', empty: [0] }, null],
  ['an empty block without nodata', { empty: [0] }, 0],
]) {
  test(`gives ${expected} for ${name}`, async () => {
    assert.equal(await read(await openRaster(options), ...middle(5, 5)), expected);
  });
}

test('reads the stored value whatever scale the metadata names', async () => {
  const metadata = '<GDALMetadata><Item name="SCALE" sample="0" role="scale">2</Item></GDALMetadata>\0';
  const raster = await openRaster({ tags: { 42112: [2, [...Buffer.from(metadata)]] }, valueAt: () => 21 });
  assert.equal(await read(raster, ...middle(5, 5)), 21);
});

test('accepts overview directories and refuses a mask among them', async () => {
  const overview = { 254: [4, [1]], 256: [4, [300]] };
  assert.equal(await read(await openRaster({ directories: [overview, { 256: [4, [150]] }] }), ...middle(0, 1)), 1);
  await assert.rejects(openRaster({ directories: [overview, { 254: [4, [5]] }] }), /^Error: a mask$/);
});

const text = value => [2, [...Buffer.from(`${value}\0`)]];
for (const [name, options, reason] of [
  ['blocks of 256 cells', { tags: { 322: [3, [256]], 323: [3, [256]] } }, /layout tiles 256x256/],
  ['strips', { tags: { 322: null, 323: null } }, /layout tiles 0x0/],
  ['another compression', { tags: { 259: [3, [5]] } }, /compression 5/],
  ['no compression named', { tags: { 259: null } }, /compression 1/],
  ['two bands', { tags: { 277: [3, [2]] } }, /bands 2/],
  ['separate planes', { tags: { 284: [3, [2]] } }, /planar 2/],
  ['inverted grays', { tags: { 262: [3, [0]] } }, /photometric 0/],
  ['no predictor', { tags: { 317: null } }, /predictor 1, bits 32/],
  ['another type', { tags: { 258: [3, [16]], 339: null } }, /bits 16, format 1/],
  ['nothing but defaults', { tags: { 258: null, 262: null, 277: null, 284: null } }, /bits 1,/],
  ['another CRS', { tags: { 34737: text('GCS Name = Moon 2000|') } }, /^another CRS$/],
  ['no CRS', { tags: { 34735: null, 34736: null, 34737: null } }, /^another CRS$/],
  ['the names of a known CRS with another key', { crs: { keys: Array(44).fill(1), doubles: [1737400, 1737400, 0], text: 'x' }, tags: 'names' }, /^another CRS$/],
  ['the names of a known CRS with another radius', { tags: { 34736: [12, [1737000, 1737400, 0]] } }, /^another CRS$/],
  ['CRS names of another field type', { tags: { 34737: [4, [1]] } }, /^another CRS$/],
  ['CRS names too long to be true', { tags: { 34737: [2, Array(5000).fill(65)] } }, /geoText: 5000 characters/],
  ['a transformation matrix', { tags: { 34264: [12, Array(16).fill(0)] } }, /transformation matrix/],
  ['no scale', { tags: { 33550: null } }, /north-west corner/],
  ['no tiepoint', { tags: { 33922: null } }, /north-west corner/],
  ['a tiepoint inside the raster', { tags: { 33922: [12, [10, 0, 0, 0, 0, 0]] } }, /north-west corner/],
  ['nodata outside its type', { type: 'uint8', nodata: '-9999' }, /nodata "-9999"/],
  ['nodata nan in a uint8 raster', { type: 'uint8', nodata: 'nan' }, /nodata "nan"/],
  ['nodata beyond float32', { nodata: '-1.7976931348623157e+308' }, /nodata "-1\.79/],
  ['nodata that is no number', { nodata: 'none' }, /nodata "none"/],
  ['an empty nodata', { nodata: ' ' }, /nodata " "/],
  ['no size', { tags: { 256: null, 257: null } }, /offsets: 4 values/],
  ['no size and no blocks', { tags: { 256: null, 257: null, 324: null, 325: null } }, /^no blocks$/],
  ['no block index', { tags: { 324: null } }, /^no blocks$/],
  ['no block lengths', { tags: { 325: null } }, /^no blocks$/],
  ['a block index of another size', { tags: { 324: [4, [8, 8]] } }, /offsets: 2 values of type 4/],
  ['a block index of another type', { tags: { 324: [5, [8, 8, 8, 8]] } }, /offsets: 4 values of type 5/],
  ['a block length no block has', { tags: { 325: [4, [10, 10, 10, 4000000000]] } }, /damaged block index/],
  ['too many tags', { directories: [Object.fromEntries(Array.from({ length: 1025 }, (_, i) => [i + 1000, [3, [1]]]))] }, /1025 tags/],
  ['too many directories', { directories: Array(64).fill({ 254: [4, [1]] }) }, /more than 64 image directories/],
]) {
  test(`refuses a raster with ${name}`, async () => {
    const tags = options.tags === 'names' ? { 34737: text(global.text) } : options.tags;
    await assert.rejects(openRaster({ ...options, tags }), error => {
      assert.match(error.message, reason);
      return true;
    });
    // Refusing closes the file: Windows deletes a file nobody holds.
    fs.rmSync(file('one'));
  });
}

test('refuses what is not a whole little-endian TIFF', async () => {
  const whole = tiff({ crs: global, big: true });
  const patched = (at, bytes) => { const copy = Buffer.from(whole); Buffer.from(bytes).copy(copy, at); return copy; };
  for (const [contents, reason] of [
    [Buffer.from('short'), /ends before byte 16/],
    [patched(0, 'MM'), /not a little-endian TIFF/],
    [patched(2, [44]), /not a little-endian TIFF/],
    [patched(4, [4]), /not a little-endian TIFF/],
    [whole.subarray(0, whole.length - 10), /ends before byte/],
  ]) {
    fs.writeFileSync(file('one'), contents);
    await assert.rejects(Raster.open(file('one')), reason);
  }
});

test('refuses a block with a wrong checksum or a wrong size', async () => {
  const damaged = Buffer.from(zeros);
  damaged[damaged.length - 1] ^= 1;
  const raster = await openRaster({
    blockData: { 0: damaged, 1: zlib.deflateSync(Buffer.alloc(1000)), 2: zlib.deflateSync(Buffer.alloc(2 ** 21)) },
  });
  await assert.rejects(read(raster, ...middle(5, 5)), /incorrect data check/);
  await assert.rejects(read(raster, ...middle(5, 550)), /a block of 1000 bytes/);
  await assert.rejects(read(raster, ...middle(515, 5)), /larger than/);
});

// --- rasters.mjs ---

function writeList(keys, assets = Object.fromEntries(keys.map(key => [key, { href: `/data/${key}.tif` }]))) {
  fs.writeFileSync(path.join(work, 'index', 'point-index.json'), JSON.stringify({ assets }));
  fs.writeFileSync(path.join(work, 'index', 'assets.json'), JSON.stringify({ assets: keys, pointService: keys }));
}
function makeRasters(options) {
  const rasters = new Rasters({ dataPath: work, log: line => log.push(line), ...options });
  toClose.push(() => rasters.close());
  return rasters;
}
const HERE = middle(5, 5);
// Another date than the one before, even within the clock's resolution.
let touched = 0;
const touch = name => fs.utimesSync(file(name), new Date(), new Date(Date.now() + ++touched * 60000));

test('answers for each raster on its own', async () => {
  write('a', { valueAt: () => 1.5 });
  write('b', { nodata: '7', valueAt: () => 7 });
  write('small', { west: 100 });
  write('odd', { tags: { 259: [3, [5]] } });
  writeList(['a', 'b', 'small', 'odd', 'gone']);
  const rasters = makeRasters();
  await rasters.look();
  const { values, unavailable } = await rasters.valuesAt(['a', 'b', 'small', 'odd', 'gone', 'unknown', 'a'], ...HERE);
  assert.deepEqual(values, { a: 1.5, b: null, small: null });
  assert.deepEqual(unavailable.sort(), ['gone', 'odd', 'unknown']);

  const { rasters: states, list, blocksKept, blocksWaiting, memoryMB } = rasters.health();
  assert.deepEqual([states.a, states.b, states.small, list, blocksKept, blocksWaiting], ['open', 'open', 'open', 'read', 2, 0]);
  assert.match(states.odd, /compression 5/);
  assert.match(states.gone, /ENOENT/);
  assert.ok(memoryMB > 0);

  // A second look finds nothing new, and says the reasons once.
  const lines = log.length;
  await rasters.look();
  assert.equal(log.length, lines);
});

test('opens a raster again when it is replaced, removed, returned or repaired', async () => {
  write('a', { valueAt: () => 1 });
  writeList(['a']);
  const rasters = makeRasters();
  await rasters.look();
  const value = async () => {
    const { values, unavailable } = await rasters.valuesAt(['a'], ...HERE);
    return unavailable.length ? 'unavailable' : values.a;
  };
  assert.equal(await value(), 1);

  write('a', { valueAt: () => 2 });
  touch('a');
  // The block kept still answers until the next look.
  assert.equal(await value(), 1);
  await rasters.look();
  assert.equal(await value(), 2);

  write('a', { tags: { 259: [3, [5]] } });
  touch('a');
  await rasters.look();
  assert.equal(await value(), 'unavailable');

  write('a', { valueAt: () => 3 });
  touch('a');
  await rasters.look();
  assert.equal(await value(), 3);

  fs.rmSync(file('a'));
  await rasters.look();
  assert.equal(await value(), 'unavailable');

  write('a', { valueAt: () => 4 });
  await rasters.look();
  assert.equal(await value(), 4);
  assert.deepEqual(log.map(line => line.replace(/,.*/, '')), [
    'list: 1 rasters', 'a: opened', 'a: opened again', 'a: unavailable', 'a: opened', 'a: unavailable', 'a: opened',
  ]);
});

test('reports a damaged block once, and keeps the file open and its other blocks', async () => {
  write('a', { blockData: { 0: Buffer.from('not deflate') } });
  writeList(['a']);
  const rasters = makeRasters();
  await rasters.look();
  for (let i = 0; i < 2; i++) assert.deepEqual(await rasters.valuesAt(['a'], ...HERE), { values: {}, unavailable: ['a'] });
  // The other blocks still answer.
  assert.deepEqual((await rasters.valuesAt(['a'], ...middle(0, 550))).values, { a: 550 % 251 });
  assert.deepEqual(log.slice(2), ['a: block 0 not read, incorrect header check']);
  const { a } = Object.fromEntries(rasters.entries);
  await rasters.look();
  assert.equal(rasters.entries.get('a'), a);
  assert.equal(rasters.health().blocksKept, 1);
  await rasters.valuesAt(['a'], ...HERE);
  assert.equal(log.length, 3);
});

test('opens the file again after a failed read', async t => {
  write('a', { valueAt: () => 1.5 });
  writeList(['a']);
  const rasters = makeRasters();
  await rasters.look();
  t.mock.method(rasters.entries.get('a').raster, 'readBlock', async () => { throw new Error('EIO'); });
  assert.deepEqual(await rasters.valuesAt(['a'], ...HERE), { values: {}, unavailable: ['a'] });
  await rasters.look();
  assert.deepEqual(log.slice(2), ['a: block 0 not read, EIO', 'a: opened again']);
  assert.deepEqual((await rasters.valuesAt(['a'], ...HERE)).values, { a: 1.5 });
});

test('drops the answer of a raster opened again during the read', async () => {
  write('a', {});
  write('b', { blockData: { 0: Buffer.from('not deflate') } });
  writeList(['a', 'b']);
  const rasters = makeRasters();
  await rasters.look();
  const reading = rasters.valuesAt(['a', 'b'], ...HERE);
  for (const key of ['a', 'b']) rasters.entries.set(key, { ...rasters.entries.get(key) });
  const { values, unavailable } = await reading;
  assert.deepEqual([values, unavailable.sort()], [{}, ['a', 'b']]);
  // The failure belongs to the former file, so it is not reported.
  assert.ok(!log.some(line => line.includes('not read')));
});

test('follows the list, and keeps the last one while it cannot be read', async () => {
  write('a', {});
  write('b', {});
  const rasters = makeRasters();
  const assets = path.join(work, 'index', 'assets.json');
  await rasters.look();
  await rasters.look();
  assert.equal(log.length, 1);
  assert.match(log[0], /^list not read, ENOENT/);
  assert.match(rasters.health().list, /ENOENT/);

  // The file of a run before the point service names no list.
  fs.writeFileSync(path.join(work, 'index', 'point-index.json'), JSON.stringify({ assets: {} }));
  fs.writeFileSync(assets, JSON.stringify({ assets: ['a'] }));
  await rasters.look();
  assert.equal(log.at(-1), 'list: 0 rasters');

  writeList(['a', 'b'], { a: { href: '/data/a.tif' } });
  await rasters.look();
  assert.deepEqual(rasters.health().rasters, { a: 'open', b: 'not in point-index.json' });

  fs.writeFileSync(assets, '{');
  await rasters.look();
  assert.match(log.at(-1), /^list not read/);
  assert.deepEqual(Object.keys((await rasters.valuesAt(['a'], ...HERE)).values), ['a']);

  writeList(['b']);
  await rasters.look();
  assert.deepEqual(rasters.health().rasters, { b: 'open' });
  assert.equal(log.at(-1), 'a: no longer in the list');

  // The same key at another path.
  fs.mkdirSync(path.join(work, 'moved'));
  fs.writeFileSync(path.join(work, 'moved', 'b.tif'), tiff({ crs: global, valueAt: () => 9 }));
  writeList(['b'], { b: { href: '/data/moved/b.tif' } });
  await rasters.look();
  assert.equal((await rasters.valuesAt(['b'], ...HERE)).values.b, 9);
});

test('looks again by itself until it is closed', async () => {
  write('a', { valueAt: () => 1 });
  writeList(['a']);
  const rasters = makeRasters({ lookEveryMs: 10 });
  await rasters.start();
  write('a', { valueAt: () => 2 });
  touch('a');
  const limit = Date.now() + 5000;
  while (!log.includes('a: opened again') && Date.now() < limit) await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal((await rasters.valuesAt(['a'], ...HERE)).values.a, 2);

  // Closed during a look, it plans no other one.
  let looks = 0;
  let finish;
  rasters.look = () => { looks += 1; return new Promise(resolve => { finish = resolve; }); };
  while (!finish) await new Promise(resolve => setTimeout(resolve, 5));
  await rasters.close();
  finish();
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(looks, 1);
});

test('reads one block at a time from the disk, and shares the read of a block', async () => {
  const keys = ['a', 'b', 'c'];
  keys.forEach((key, i) => write(key, { valueAt: () => i }));
  writeList(keys);
  for (const parallelReads of [1, 3]) {
    const rasters = makeRasters({ parallelReads });
    await rasters.look();
    let reading = 0;
    let most = 0;
    let reads = 0;
    for (const { raster } of rasters.entries.values()) {
      const readBlock = raster.readBlock.bind(raster);
      raster.readBlock = async block => {
        reads += 1;
        most = Math.max(most, ++reading);
        const data = await readBlock(block);
        await new Promise(resolve => setTimeout(resolve, 5));
        reading -= 1;
        return data;
      };
    }
    const answers = await Promise.all([rasters.valuesAt(keys, ...HERE), rasters.valuesAt(keys, ...middle(9, 9))]);
    for (const { values } of answers) assert.deepEqual(values, { a: 0, b: 1, c: 2 });
    assert.deepEqual([most, reads], [parallelReads, 3]);
  }
});

test('keeps the last 128 blocks used, and none of an empty one', async () => {
  // 130 blocks in a row, sharing the stored bytes of one.
  const blocks = 130;
  write('row', { width: 512 * blocks, height: 1, scale: 0.001, west: 0, valueAt: () => 0, blockData: Object.fromEntries(
    Array.from({ length: blocks }, (_, i) => [i, zeros])) });
  write('hole', { empty: [0] });
  writeList(['row', 'hole']);
  const rasters = makeRasters();
  await rasters.look();
  const at = block => [(block * 512 + 5) * 0.001, 2.5995];
  assert.equal((await rasters.valuesAt(['hole'], ...HERE)).values.hole, 0);
  assert.equal(rasters.health().blocksKept, 0);
  for (let block = 0; block < 128; block++) await rasters.valuesAt(['row'], ...at(block));
  // Used again, so block 1 is the oldest.
  await rasters.valuesAt(['row'], ...at(0));
  await rasters.valuesAt(['row'], ...at(128));
  const { id } = rasters.entries.get('row');
  assert.equal(rasters.health().blocksKept, 128);
  assert.deepEqual([0, 1, 2, 128].map(block => rasters.blocks.has(`${id}/${block}`)), [true, false, true, true]);
});
// --- server.mjs ---

async function startServer(env = {}) {
  const server = await start({ DATA_PATH: work, PORT: '0', ...env });
  const closed = new Promise(resolve => { server.on('close', resolve); });
  toClose.push(async () => {
    server.close();
    server.closeAllConnections();
    await closed;
    await new Promise(resolve => setTimeout(resolve, 20));
  });
  return server;
}
function ask(server, target, method = 'GET') {
  return new Promise((resolve, reject) => {
    http.request({ port: server.address().port, path: target, method }, response => {
      let body = '';
      response.on('data', chunk => { body += chunk; });
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: JSON.parse(body) }));
    }).on('error', reject).end();
  });
}

test('answers over HTTP', async t => {
  t.mock.method(console, 'log', line => log.push(line));
  write('a', { valueAt: () => 1.5 });
  writeList(['a']);
  const server = await startServer({ PARALLEL_READS: '2' });
  assert.match(log.at(-1), /^listening on port \d+, 2 blocks read at once$/);
  assert.ok(server.keepAliveTimeout > 60000);

  const good = await ask(server, `/points/${HERE}?assets=a&assets=b%20c`);
  assert.deepEqual([good.status, good.body], [200, { values: { a: 1.5 }, unavailable: ['b c'] }]);
  assert.equal(good.headers['content-type'], 'application/json');
  assert.equal(good.headers['cache-control'], 'no-store');
  assert.equal((await ask(server, '/points/1e-7,-1.5E-7?assets=a')).status, 404);
  assert.deepEqual((await ask(server, '/points/1e-7,-1.5e-7?assets=a')).body.values, { a: 1.5 });
  assert.deepEqual((await ask(server, '/health')).body.rasters, { a: 'open' });

  for (const [target, status, method] of [
    ['/points/1,2', 400], ['/points/181,2?assets=a', 400], ['/points/1,-91?assets=a', 400], ['/points/1e999,2?assets=a', 400],
    ['/points/a,2?assets=a', 404], ['/points/1,2/3?assets=a', 404], ['/', 404], ['//x/health', 404], ['*', 404], ['*%', 404],
    // The proxy passes these to the service. None reaches /health.
    ['/points/..\\health', 404], ['/points/%2e%2e\\health', 404], ['/points/../health', 404],
    ['/points/1,2?assets=a', 405, 'POST'],
  ]) {
    const { status: got, body } = await ask(server, target, method);
    assert.deepEqual([target, got, typeof body.error], [target, status, 'string']);
  }
});

test('refuses a request while more than 1000 blocks wait', async t => {
  t.mock.method(console, 'log', () => {});
  t.mock.getter(Rasters.prototype, 'isBusy', () => true);
  writeList([]);
  const { status, body } = await ask(await startServer(), '/points/1,2?assets=a');
  assert.deepEqual([status, body], [503, { error: 'too many readings' }]);
});

test('answers 500 when a reading fails unexpectedly', async t => {
  t.mock.method(console, 'log', () => {});
  t.mock.method(Rasters.prototype, 'valuesAt', async () => { throw new Error('/data/a.tif'); });
  writeList([]);
  const { status, body } = await ask(await startServer(), '/points/1,2?assets=a');
  assert.deepEqual([status, body], [500, { error: 'failed' }]);
});

test('counts the blocks that wait', () => {
  const rasters = makeRasters();
  rasters.progress.queue.length = 1000;
  assert.equal(rasters.isBusy, false);
  rasters.progress.queue.length = 1001;
  assert.equal(rasters.isBusy, true);
});

test('does not start on a bad setting or a port in use', async t => {
  t.mock.method(console, 'log', () => {});
  writeList([]);
  for (const PARALLEL_READS of ['0', '1.5', 'all']) {
    await assert.rejects(start({ PARALLEL_READS }), { message: `PARALLEL_READS is "${PARALLEL_READS}"` });
  }
  const server = await startServer();
  await assert.rejects(startServer({ PORT: String(server.address().port) }), /EADDRINUSE/);
});

test('exits at once when Docker asks, with its default settings', () => {
  // Windows has no SIGTERM, so the process sends the event to itself once it listens.
  const preload = path.join(work, 'preload.cjs');
  fs.writeFileSync(preload, `
    const { log } = console;
    console.log = line => { log(line); if (line.startsWith('listening')) setImmediate(() => process.emit('SIGTERM')); };
  `);
  const env = { ...process.env, PORT: '0' };
  delete env.DATA_PATH;
  delete env.PARALLEL_READS;
  const { status, stdout } = spawnSync(process.execPath, ['--require', preload, path.join(SERVICE, 'server.mjs')], { encoding: 'utf8', env, timeout: 20000 });
  assert.equal(status, 0);
  assert.match(stdout, /listening on port \d+, 1 blocks read at once/);
});
