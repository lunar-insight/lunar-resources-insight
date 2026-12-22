// Tests scripts/generate-statistics.mjs on a temporary data directory, with
// child_process replaced and an empty PATH, so it never reaches Docker. Node
// built-ins only.
//   node --test "scripts/tests/*.test.cjs"
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const script = path.join(__dirname, '..', 'generate-statistics.mjs');
const reader = path.join(__dirname, '..', 'read-raster-statistics.py');

// Answers the docker commands from DOCKER_ANSWERS, one key per subcommand; a missing
// answer throws. Records every call in DOCKER_LOG.
const FAKE_DOCKER = `
const childProcess = require('child_process');
const fs = require('fs');
const answers = JSON.parse(process.env.DOCKER_ANSWERS);
childProcess.execFileSync = (command, args, options) => {
  fs.appendFileSync(process.env.DOCKER_LOG, JSON.stringify({ command, args, input: options.input }) + '\\n');
  if (!(args[0] in answers)) throw new Error('Command failed');
  return answers[args[0]];
};
require('module').syncBuiltinESMExports();
`;

const IRON = 'chemical_elements/iron/iron5d_COG.tif';
const TITANIUM = 'new/titanium.tif';
const stats = max => ({ b1: { min: 0.3419800102710724, max, histogram: [[1, 2], [0, 1, 2]] } });
const line = (raster, max) => JSON.stringify({ raster, answer: JSON.stringify(stats(max)) });
const answers = (...lines) => ({ ps: 'planetcantile-planetcantile-1\n', exec: `${lines.join('\n')}\n` });
const BOTH = answers(line(IRON, 20), line(TITANIUM, 5));

let work;
let dataPath;
let file;
beforeEach(() => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'generate-statistics-test-'));
  dataPath = path.join(work, 'data');
  file = path.join(dataPath, 'index', 'statistics.json');
  fs.mkdirSync(dataPath);
  fs.writeFileSync(path.join(work, 'fake-docker.cjs'), FAKE_DOCKER);
});
afterEach(() => { fs.rmSync(work, { recursive: true, force: true }); });

function run(dockerAnswers, args = [], dataArgs = ['--data', dataPath], env = {}) {
  const log = path.join(work, 'docker.log');
  fs.writeFileSync(log, '');
  const { DATA_PATH, ...inherited } = process.env;
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    ['--require', path.join(work, 'fake-docker.cjs'), script, ...dataArgs, ...args],
    {
      encoding: 'utf8',
      env: { ...inherited, PATH: '', Path: '', DOCKER_ANSWERS: JSON.stringify(dockerAnswers), DOCKER_LOG: log, ...env },
    }
  );
  const calls = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map(entry => JSON.parse(entry));
  return { status, stdout, stderr, calls };
}
const written = () => JSON.parse(fs.readFileSync(file, 'utf8'));

test("writes the tiler's answers as they are, and restarts nothing", () => {
  const { status, stdout, stderr, calls } = run(BOTH);
  assert.equal(status, 0, stderr);
  assert.deepEqual(written(), { files: { [IRON]: stats(20), [TITANIUM]: stats(5) } });
  assert.deepEqual(calls.map(call => call.args), [
    ['ps', '--filter', 'label=com.docker.compose.service=planetcantile', '--format', '{{.Names}}'],
    ['exec', '-i', 'planetcantile-planetcantile-1', 'python', '-'],
  ]);
  assert.equal(calls[1].input, fs.readFileSync(reader, 'utf8'));
  assert.match(stdout, /Rasters {9}2\n/);
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['statistics.json']);
});

test('lists the layer files without statistics, once each', () => {
  const { stdout } = run(BOTH);
  const [, list] = stdout.match(/Layer files without statistics.*\n((?: {2}.*\n)+)/);
  const names = list.trim().split(/\n\s*/);
  assert.ok(names.includes('basemap/lro_lroc_wac_global_100m_june2013_COG.tif'), stdout);
  assert.ok(!names.includes(IRON));
  assert.equal(new Set(names).size, names.length);
});

test('reads the data directory from DATA_PATH', () => {
  assert.equal(run(BOTH, [], [], { DATA_PATH: dataPath }).status, 0);
  assert.ok(fs.existsSync(file));

  const { status, stderr, calls } = run(BOTH, [], []);
  assert.equal(status, 1);
  assert.match(stderr, /DATA_PATH must point at/);
  assert.deepEqual(calls, []);
});

test('leaves out a raster the tiler refuses, and exits 1', () => {
  const refused = JSON.stringify({ raster: 'a.tif', error: 'HTTP 500' });
  const broken = JSON.stringify({ raster: 'b.tif', answer: '{"b1": {"min": NaN}}' });
  const { status, stdout } = run(answers(refused, broken, line(IRON, 20)));
  assert.equal(status, 1);
  assert.deepEqual(Object.keys(written().files), [IRON]);
  assert.match(stdout, /Rasters the tiler refused\n {2}a\.tif: HTTP 500\n {2}b\.tif: the answer is not JSON\n/);
});

for (const [name, dockerAnswers, message] of [
  ['Docker does not answer', {}, /docker ps failed/],
  ['the tiler is not running', { ps: '' }, /planetcantile container is not running/],
  ['the reader fails', { ps: BOTH.ps }, /docker exec failed/],
  ['the tiler refuses every raster', answers(JSON.stringify({ raster: 'a.tif', error: 'HTTP 500' })), /gave no statistics/],
]) {
  test(`keeps the file on disk when ${name}`, () => {
    run(BOTH);
    const before = fs.readFileSync(file, 'utf8');
    const { status, stderr } = run(dockerAnswers);
    assert.equal(status, 1);
    assert.match(stderr, message);
    assert.equal(fs.readFileSync(file, 'utf8'), before);
  });
}

test('--check passes on the same statistics and writes nothing', () => {
  run(BOTH);
  const before = fs.statSync(file).mtimeMs;
  const { status, stdout } = run(BOTH, ['--check']);
  assert.equal(status, 0);
  assert.match(stdout, /Statistics to regenerate\n {2}none/);
  assert.equal(fs.statSync(file).mtimeMs, before);
});

test('--check lists new, changed and removed rasters', () => {
  run(BOTH);
  const { status, stdout } = run(answers(line(IRON, 21), line('added.tif', 1)), ['--check']);
  assert.equal(status, 1);
  assert.ok(stdout.includes(
    `Statistics to regenerate\n  added.tif: missing\n  ${IRON}: different\n  ${TITANIUM}: no longer needed\n`
  ), stdout);
});

test('--check lists every raster when the file is missing or unreadable', () => {
  const list = `Statistics to regenerate\n  ${IRON}: missing\n  ${TITANIUM}: missing\n`;
  const missing = run(BOTH, ['--check']);
  assert.equal(missing.status, 1);
  assert.ok(missing.stdout.includes(list), missing.stdout);
  assert.ok(!fs.existsSync(file));

  fs.mkdirSync(path.dirname(file));
  for (const contents of ['{"files": ', '{}']) {
    fs.writeFileSync(file, contents);
    assert.ok(run(BOTH, ['--check']).stdout.includes(list));
  }
});

test('the reader sends the request the app sends', () => {
  const queryOf = source => fs.readFileSync(source, 'utf8').match(/STATISTICS_QUERY = '([^']*)'/)[1];
  const query = queryOf(path.join(__dirname, '..', '..', 'src', 'geoConfigExporter.ts'));
  assert.match(query, /^bidx=1&p=/);
  assert.equal(queryOf(reader), query);
});
