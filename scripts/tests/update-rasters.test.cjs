// Tests the order, the waits and the failures of scripts/update-rasters.mjs. Commands,
// waits and .env are replaced, so nothing is run, written or deleted. Node built-ins only.
//   node --test "scripts/tests/*.test.cjs"
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const scripts = path.join(__dirname, '..');
const script = path.join(scripts, 'update-rasters.mjs');

// Each command gets the next status of its list in FAKE, the last one again after that, and 0
// without a list. Commands and waits are recorded in LOG.
const FAKE = `
const childProcess = require('child_process');
const fs = require('fs');
const path = require('path');
const { statuses = {}, ps, envFile } = JSON.parse(process.env.FAKE);
const log = entry => fs.appendFileSync(process.env.LOG, JSON.stringify(entry) + '\\n');
childProcess.spawnSync = (command, args) => {
  const isScript = command === process.execPath;
  const call = isScript ? [path.basename(args[1]), ...args.slice(2)] : [command, ...args];
  log({ call, dataPath: process.env.DATA_PATH });
  const list = statuses[isScript ? call[0] : args[0]] ?? [0];
  return { status: list.length > 1 ? list.shift() : list[0], stdout: args[0] === 'ps' ? ps : undefined };
};
require('timers/promises').setTimeout = async ms => { log({ wait: ms }); };
process.loadEnvFile = file => {
  if (!envFile) throw new Error('ENOENT');
  log({ envFile: file });
  Object.assign(process.env, envFile);
};
require('module').syncBuiltinESMExports();
`;

const PS = [
  'proxy app-proxy-1', 'point-service app-point-service-1', 'planetcantile tiler-1', 'planetcantile-point tiler-point-1', ' other', '',
].join('\n');

let work;
beforeEach(() => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'update-rasters-test-'));
  fs.writeFileSync(path.join(work, 'fake.cjs'), FAKE);
});
afterEach(() => { fs.rmSync(work, { recursive: true, force: true }); });

function run(fake = {}, args = [], env = { DATA_PATH: '/rasters' }) {
  const log = path.join(work, 'log');
  fs.writeFileSync(log, '');
  const inherited = { ...process.env };
  delete inherited.DATA_PATH;
  const { status, stdout, stderr } = spawnSync(process.execPath, ['--require', path.join(work, 'fake.cjs'), script, ...args], {
    encoding: 'utf8',
    env: { ...inherited, FAKE: JSON.stringify({ ps: PS, ...fake }), LOG: log, ...env },
  });
  const entries = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
  return { status, stdout, stderr, entries, calls: entries.map(({ call, wait }) => call?.join(' ') ?? wait) };
}

const LIST = 'docker ps --format {{.Label "com.docker.compose.service"}} {{.Names}}';
const CLEAR = 'docker compose exec -T -u nobody proxy sh -c rm -rf /var/cache/nginx/tiler/*';
const ASK = "docker exec tiler-point-1 python -c import urllib.request; urllib.request.urlopen('http://localhost:8000/healthz', timeout=2)";

test('updates, waits for the readers, then checks', () => {
  const { status, stdout, stderr, calls } = run({ statuses: { exec: [1, 1, 0] } });
  assert.equal(status, 0, stderr);
  assert.deepEqual(calls, [
    LIST, 'generate-point-index.mjs', 'generate-statistics.mjs', CLEAR,
    10000, ASK, 1000, ASK, 1000, ASK, 'check-point-service.mjs',
  ]);
  assert.match(stdout, /=== 4\/4 Point service\n\nAll up to date\. The browser keeps map tiles/);
});

for (const [step, title, statuses, last] of [
  [1, 'Point index and value files', { 'generate-point-index.mjs': [1] }, 'generate-point-index.mjs'],
  [2, 'Statistics', { 'generate-statistics.mjs': [1] }, 'generate-statistics.mjs'],
  [3, 'Stored tiles of the development proxy', { compose: [1] }, CLEAR],
  [4, 'Point service', { 'check-point-service.mjs': [1] }, 'check-point-service.mjs'],
]) {
  test(`stops when step ${step} fails`, () => {
    const { status, stdout, stderr, calls } = run({ statuses });
    assert.equal(status, 1);
    assert.equal(calls.at(-1), last);
    assert.ok(stderr.includes(`Stopped at step ${step}, ${title}.`), stderr);
    assert.doesNotMatch(stdout, /All up to date/);
  });
}

test('does not compare values with a point tiler that stays silent', () => {
  const { status, stderr, calls } = run({ statuses: { exec: [1] } });
  assert.equal(status, 1);
  assert.equal(calls.filter(call => call === ASK).length, 60);
  assert.ok(!calls.includes('check-point-service.mjs'));
  assert.match(stderr, /tiler-point-1 does not answer\.\n\nStopped at step 4/);
});

test('--check runs every check and changes nothing', () => {
  const { status, stdout, stderr, calls } = run({}, ['--check']);
  assert.equal(status, 0, stderr);
  assert.deepEqual(calls, [LIST, 'generate-point-index.mjs --check', 'generate-statistics.mjs --check', 'check-point-service.mjs']);
  assert.match(stdout, /All up to date\. Stored map tiles are not checked\.\n$/);

  const failing = run({ statuses: { 'generate-point-index.mjs': [1], 'check-point-service.mjs': [1] } }, ['--check']);
  assert.equal(failing.status, 1);
  assert.deepEqual(failing.calls, calls);
  assert.match(failing.stderr, /Not up to date, or not checked: Value files, Point service\./);
});

for (const [name, fake, args, env, message, calls] of [
  ['a service is stopped', { ps: 'planetcantile tiler-1\nproxy app-proxy-1\n' }, [], undefined,
    'Not running: planetcantile-point, point-service. Nothing was changed.\n', [LIST]],
  ['Docker does not answer', { statuses: { ps: [1] } }, [], undefined, 'Docker does not answer.\n', [LIST]],
  ['an argument is mistyped', {}, ['--chek'], undefined, 'Unknown argument: --chek. Only --check is accepted.\n', []],
  ['the raster directory is not known', {}, [], {},
    'DATA_PATH must point at the host raster directory, in .env or in the environment.\n', []],
]) {
  test(`runs nothing when ${name}`, () => {
    const result = run(fake, args, env);
    assert.deepEqual([result.status, result.stderr, result.calls], [1, message, calls]);
  });
}

test('gives the scripts the raster directory of .env, unless one is set', () => {
  const envFile = { DATA_PATH: '/from-env-file' };
  const { status, entries } = run({ envFile }, [], {});
  assert.equal(status, 0);
  assert.equal(path.basename(entries[0].envFile), '.env');
  assert.ok(entries.slice(1).every(({ call, dataPath }) => !call || dataPath === '/from-env-file'));

  assert.ok(run({ envFile }).entries.every(({ call, dataPath }) => !call || dataPath === '/rasters'));
});

test('the scripts it runs exist', () => {
  for (const name of ['generate-point-index.mjs', 'generate-statistics.mjs', 'check-point-service.mjs']) {
    assert.ok(fs.existsSync(path.join(scripts, name)), name);
  }
});
