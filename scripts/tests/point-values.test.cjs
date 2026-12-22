// Tests scripts/point-values.mjs on a temporary data directory. Node built-ins only.
//   node --test "scripts/tests/*.test.cjs"
const { test, before, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

let values;
let dataPath;
let indexDir;
before(async () => { values = await import('../point-values.mjs'); });
beforeEach(() => {
  dataPath = fs.mkdtempSync(path.join(os.tmpdir(), 'point-values-test-'));
  indexDir = path.join(dataPath, 'index');
  fs.mkdirSync(path.join(dataPath, 'iron'));
  for (const name of ['iron5d', 'big', 'odd']) fs.writeFileSync(path.join(dataPath, 'iron', `${name}.tif`), name);
});
afterEach(() => { fs.rmSync(dataPath, { recursive: true, force: true }); });

const GRID = { width: 2, height: 1, west: -180, north: 90, cellWidth: 180, cellHeight: 180, nodata: -9999 };
const cells = numbers => Buffer.from(new Float32Array(numbers).buffer);
const answer = numbers => ({ grid: GRID, values: zlib.gzipSync(cells(numbers)).toString('base64') });
const lines = (...results) => results.map(result => `${JSON.stringify(result)}\n`).join('');
const rasters = new Map([['iron5d', 'iron/iron5d.tif'], ['big', 'iron/big.tif'], ['odd', 'iron/odd.tif']]);
const valueFile = name => path.join(indexDir, 'values', name);
const write = read => values.writeValueFiles(indexDir, dataPath, rasters, read);
const stateOf = name => {
  const { size, mtimeMs } = fs.statSync(path.join(dataPath, 'iron', `${name}.tif`));
  return { raster: `iron/${name}.tif`, size, mtimeMs };
};
const writeAll = () => write(() => lines(answer([1.5, -9999]), { skipped: '4 x 4 cells' }, answer([2, 3])));

test('writes a value file for each raster the reader returns values for', async () => {
  let asked;
  const result = await write(paths => {
    asked = paths;
    return lines(answer([1.5, -9999]), { skipped: '4 x 4 cells' }, { error: 'not a TIFF' });
  });

  assert.deepEqual(asked, ['iron/iron5d.tif', 'iron/big.tif', 'iron/odd.tif']);
  assert.deepEqual(result, { grids: { iron5d: GRID }, failures: ['iron/odd.tif: not a TIFF'], unused: [] });
  assert.deepEqual(fs.readdirSync(path.join(indexDir, 'values')), ['iron5d.f32.gz']);
  assert.deepEqual(zlib.gunzipSync(fs.readFileSync(valueFile('iron5d.f32.gz'))), cells([1.5, -9999]));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(indexDir, 'value-sources.json'))),
    {
      iron5d: stateOf('iron5d'),
      odd: { ...stateOf('odd'), error: 'not a TIFF' },
    });
});

test('writes no value file and keeps no state when the reader fails', async () => {
  await writeAll();
  const result = await write(() => { throw new Error('planetcantile-point is not running'); });
  assert.deepEqual(result, { grids: {}, failures: ['every raster: planetcantile-point is not running'], unused: ['iron5d.f32.gz', 'odd.f32.gz'] });
  assert.ok(!fs.existsSync(path.join(indexDir, 'value-sources.json')));
});

test('writes no value file when the reader stops early', async () => {
  const { grids, failures } = await write(() => lines(answer([1, 2])));
  assert.deepEqual(grids, {});
  assert.deepEqual(failures, ['every raster: the reader answered for 1 of 3 rasters']);
});

test('refuses values that do not fill the grid', async () => {
  const { grids, failures } = await write(() => lines(answer([1, 2, 3]), answer([1, 2]), { skipped: 'x' }));
  assert.deepEqual(Object.keys(grids), ['big']);
  assert.deepEqual(failures, ['iron/iron5d.tif: the values do not fill its grid']);
});

test('names the value files that belong to no raster and keeps them', async () => {
  await writeAll();
  const { unused } = await write(() => lines(answer([1, 2]), { skipped: 'x' }, { skipped: 'x' }));
  assert.deepEqual(unused, ['odd.f32.gz']);
  assert.ok(fs.existsSync(valueFile('odd.f32.gz')));
});

test('finds no stale file right after a run', async () => {
  await writeAll();
  assert.deepEqual(await values.staleValueFiles(indexDir, dataPath), []);
});

test('finds a raster of another size', async () => {
  await writeAll();
  const raster = path.join(dataPath, 'iron', 'iron5d.tif');
  const { atime, mtime } = fs.statSync(raster);
  fs.writeFileSync(raster, 'longer content');
  fs.utimesSync(raster, atime, mtime);
  assert.deepEqual(await values.staleValueFiles(indexDir, dataPath), ['iron5d.f32.gz: iron/iron5d.tif changed']);
});

test('finds a raster of the same size written at another time', async () => {
  await writeAll();
  fs.utimesSync(path.join(dataPath, 'iron', 'odd.tif'), new Date(0), new Date(0));
  assert.deepEqual(await values.staleValueFiles(indexDir, dataPath), ['odd.f32.gz: iron/odd.tif changed']);
});

test('finds a missing raster and a missing value file', async () => {
  await writeAll();
  fs.rmSync(path.join(dataPath, 'iron', 'iron5d.tif'));
  fs.rmSync(valueFile('odd.f32.gz'));
  assert.deepEqual(await values.staleValueFiles(indexDir, dataPath),
    ['iron5d.f32.gz: iron/iron5d.tif not found', 'odd.f32.gz: missing']);
});

test('finds the rasters whose values could not be read', async () => {
  await write(() => lines({ error: 'not a TIFF' }, { skipped: 'x' }, answer([1, 2, 3])));
  assert.deepEqual(await values.staleValueFiles(indexDir, dataPath), [
    'iron5d.f32.gz: iron/iron5d.tif not read, not a TIFF',
    'odd.f32.gz: iron/odd.tif not read, the values do not fill its grid',
  ]);
});

test('reports an index without the state of its rasters', async () => {
  assert.deepEqual(await values.staleValueFiles(indexDir, dataPath),
    [`every value file: no readable value-sources.json in ${indexDir}, the last run read no raster`]);
});
