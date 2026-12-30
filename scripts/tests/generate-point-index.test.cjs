// Tests how scripts/generate-point-index.mjs writes, checks and reports the value
// files. The script runs on a temporary data directory with child_process replaced
// and an empty PATH, so it never reaches Docker. Node built-ins only.
//   node --test "scripts/tests/*.test.cjs"
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { pathToFileURL } = require('url');
const { tiff: largeTiff } = require('./tiff-fixture.cjs');

const script = path.join(__dirname, '..', 'generate-point-index.mjs');
const reader = path.join(__dirname, '..', 'read-raster-values.py');

// Answers the docker commands from DOCKER_ANSWERS, one key per subcommand; a missing
// answer throws. Records every call in DOCKER_LOG.
const FAKE_DOCKER = `
const childProcess = require('child_process');
const fs = require('fs');
const answers = JSON.parse(process.env.DOCKER_ANSWERS);
childProcess.execFileSync = (command, args, options) => {
  fs.appendFileSync(process.env.DOCKER_LOG, JSON.stringify({ command, args, input: options.input }) + '\\n');
  if (!(args[0] in answers)) throw new Error('Command failed: docker ' + args.join(' '));
  return answers[args[0]];
};
require('module').syncBuiltinESMExports();
`;

let work;
let dataPath;
beforeEach(() => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'generate-point-index-test-'));
  dataPath = path.join(work, 'data');
  fs.mkdirSync(dataPath);
  fs.writeFileSync(path.join(work, 'fake-docker.cjs'), FAKE_DOCKER);
  fs.writeFileSync(path.join(dataPath, 'iron5d_COG.tif'), tiff(2, 1));
  fs.writeFileSync(path.join(dataPath, 'thorium5d.tif'), tiff(2, 1));
});
afterEach(() => { fs.rmSync(work, { recursive: true, force: true }); });

// A TIFF header whose directory holds ImageWidth and ImageLength.
function tiff(width, height) {
  const buffer = Buffer.alloc(8 + 2 + 2 * 12 + 4);
  buffer.write('II', 0, 'latin1');
  buffer.writeUInt16LE(42, 2);
  buffer.writeUInt32LE(8, 4);
  buffer.writeUInt16LE(2, 8);
  [[256, width], [257, height]].forEach(([tag, value], i) => {
    const at = 10 + i * 12;
    buffer.writeUInt16LE(tag, at);
    buffer.writeUInt16LE(3, at + 2);
    buffer.writeUInt32LE(1, at + 4);
    buffer.writeUInt16LE(value, at + 8);
  });
  return buffer;
}

const GRID = { width: 2, height: 1, west: -180, north: 90, cellWidth: 180, cellHeight: 180, nodata: null };
const VALUES = zlib.gzipSync(Buffer.from(new Float32Array([1, 2]).buffer)).toString('base64');
const RUNNING = {
  ps: 'planetcantile-planetcantile-point-1\n',
  exec: `${JSON.stringify({ grid: GRID, values: VALUES })}\n${JSON.stringify({ skipped: 'scaled values' })}\n`,
  restart: '',
};

function run(answers, ...args) {
  const log = path.join(work, 'docker.log');
  fs.writeFileSync(log, '');
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    ['--require', path.join(work, 'fake-docker.cjs'), script, '--data', dataPath, ...args],
    {
      encoding: 'utf8',
      env: { ...process.env, PATH: '', Path: '', DOCKER_ANSWERS: JSON.stringify(answers), DOCKER_LOG: log },
    }
  );
  const calls = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
  return { status, stdout, stderr, calls };
}
const assetList = () => JSON.parse(fs.readFileSync(path.join(dataPath, 'index', 'assets.json'), 'utf8'));

test('reads the values in the point instance, then restarts it', () => {
  const { status, stdout, stderr, calls } = run(RUNNING);
  assert.equal(status, 0, stderr);
  assert.deepEqual(calls.map(call => call.args), [
    ['ps', '--filter', 'name=planetcantile-point', '--format', '{{.Names}}'],
    ['exec', '-i', 'planetcantile-planetcantile-point-1', 'python', '-', '/data/iron5d_COG.tif', '/data/thorium5d.tif'],
    ['restart', 'planetcantile-planetcantile-point-1'],
  ]);
  assert.equal(calls[1].input, fs.readFileSync(reader, 'utf8'));
  assert.deepEqual(assetList(), { assets: ['iron5d', 'thorium5d'], grids: { iron5d: GRID }, pointService: [] });
  assert.ok(fs.existsSync(path.join(dataPath, 'index', 'values', 'iron5d.f32.gz')));
  assert.match(stdout, /Value files {5}1\n/);
  assert.match(stdout, /restarted planetcantile-planetcantile-point-1/);
});

for (const [name, answers, failure, restart] of [
  ['the point instance is not running', { ps: '' }, 'planetcantile-point is not running', 'not running, a fresh start'],
  ['Docker does not answer', {}, 'docker unavailable', 'docker unavailable, restart planetcantile-point'],
  ['the reader fails', { ps: RUNNING.ps, restart: '' }, 'the reader failed in planetcantile-planetcantile-point-1', 'restarted'],
]) {
  test(`writes the index without value files and exits 1 when ${name}`, () => {
    const { status, stdout, stderr } = run(answers);
    assert.equal(status, 1, stderr);
    assert.deepEqual(assetList(), { assets: ['iron5d', 'thorium5d'], grids: {}, pointService: [] });
    assert.ok(stdout.includes(`every raster: ${failure}\n`), stdout);
    assert.ok(stdout.includes(`Point instance  ${restart}`), stdout);

    const check = run(answers, '--check');
    assert.equal(check.status, 1);
    assert.match(check.stdout, /every value file: no readable value-sources\.json/);
  });
}

test('leaves out a raster that does not open, and exits 1', () => {
  fs.writeFileSync(path.join(dataPath, 'cut.tif'), 'II');
  const { status, stdout } = run(RUNNING);
  assert.equal(status, 1);
  assert.deepEqual(assetList(), { assets: ['iron5d', 'thorium5d'], grids: { iron5d: GRID }, pointService: [] });
  assert.match(stdout, /did not open, excluded from the index\n {2}cut\.tif: shorter than a TIFF header\n/);
});

test('names the rasters the point service reads, and why it leaves one to the tiler', async () => {
  const { CRS_KEYS } = await import(pathToFileURL(path.join(__dirname, '..', '..', 'point-service', 'raster.mjs')).href);
  fs.writeFileSync(path.join(dataPath, 'large_COG.tif'), largeTiff({ crs: CRS_KEYS.get(0) }));
  const skipped = `${JSON.stringify({ skipped: 'too many cells' })}\n`;
  const { status, stdout, stderr } = run({ ...RUNNING, exec: RUNNING.exec.replace(/\n/, `\n${skipped}`) });
  assert.equal(status, 0, stderr);
  // Without a value file: the large raster, and thorium5d, whose layout the service refuses.
  assert.deepEqual(assetList(), { assets: ['iron5d', 'large', 'thorium5d'], grids: { iron5d: GRID }, pointService: ['large'] });
  assert.match(stdout, /Point service {3}1\n/);
  assert.match(stdout, /app asks the tiler for them\n {2}thorium5d\.tif: layout tiles 0x0.*\n\n/);

  // The service reads the large raster whether or not the point instance runs.
  run({ ps: '' });
  assert.deepEqual(assetList(), { assets: ['iron5d', 'large', 'thorium5d'], grids: {}, pointService: ['large'] });
});

test('the reader compares rasters with the CRS the app sends', () => {
  // Both files hold the WKT as single-quoted pieces, up to the first line that ends without one.
  const wktOf = (file, name) => {
    const text = fs.readFileSync(file, 'utf8');
    const [pieces] = text.slice(text.indexOf(`${name} =`)).match(/(\s*'[^']*'(\s*\+)?)+/);
    return [...pieces.matchAll(/'([^']*)'/g)].map(match => match[1]).join('');
  };
  const appWkt = wktOf(path.join(__dirname, '..', '..', 'src', 'geoConfigExporter.ts'), 'MOON_GEOGRAPHIC_CRS');
  assert.match(appWkt, /^GEOGCS\[.*EAST\]\]$/);
  assert.equal(wktOf(reader, 'APP_CRS'), appWkt);
});

test('--check passes after a run and writes nothing', () => {
  run(RUNNING);
  const assets = path.join(dataPath, 'index', 'assets.json');
  fs.writeFileSync(assets, 'untouched');
  const { status, stdout, calls } = run(RUNNING, '--check');
  assert.equal(status, 0);
  assert.match(stdout, /Value files to regenerate\n {2}none/);
  assert.deepEqual(calls, []);
  assert.equal(fs.readFileSync(assets, 'utf8'), 'untouched');
});

test('--check exits 1 and names the file of a changed raster', () => {
  run(RUNNING);
  fs.appendFileSync(path.join(dataPath, 'iron5d_COG.tif'), 'x');
  const { status, stdout } = run(RUNNING, '--check');
  assert.equal(status, 1);
  assert.match(stdout, /iron5d\.f32\.gz: iron5d_COG\.tif changed/);
});
