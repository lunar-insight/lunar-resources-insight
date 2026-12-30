// Brings what is made from the rasters up to date, then checks it. To run after a raster
// is added, replaced or removed, and after an upgrade of planetcantile.
//
//   node scripts/update-rasters.mjs [--check]
//
// DATA_PATH is the host raster directory, read from .env when it is not set. The
// planetcantile containers and the app's must be running: nothing is written otherwise.
//
//   1. generate-point-index.mjs   point index and value files; restarts the point tiler
//   2. generate-statistics.mjs    whole-file statistics
//   3. the development proxy      its stored tiles are deleted
//   4. check-point-service.mjs    point service compared with the tiler
//
// Stops at the first step that fails and exits 1. It can be run again from the start.
//
// --check runs the check of each script, writes nothing, and exits 1 if one fails. The
// statistics tell whether a raster was added or removed. Stored tiles are not checked.

import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const POINT_TILER = 'planetcantile-point';
// Compose services, of planetcantile and of the app.
const SERVICES = ['planetcantile', POINT_TILER, 'point-service', 'proxy'];

const TILER_ANSWERS = "import urllib.request; urllib.request.urlopen('http://localhost:8000/healthz', timeout=2)";
const TILER_ATTEMPTS = 60;
// The point service looks at its list and its rasters every 5 s.
const POINT_SERVICE_WAIT_MS = 10000;

const docker = (args, stdio) => spawnSync('docker', args, { cwd: repoRoot, encoding: 'utf8', stdio });

function runScript(name, ...args) {
  const file = path.join(repoRoot, 'scripts', name);
  const options = { cwd: repoRoot, stdio: 'inherit' };
  return spawnSync(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', file, ...args], options).status === 0;
}

function readDataPath() {
  if (process.env.DATA_PATH) return;
  try {
    process.loadEnvFile(path.join(repoRoot, '.env'));
  } catch {
    // Reported below.
  }
  if (!process.env.DATA_PATH) throw new Error('DATA_PATH must point at the host raster directory, in .env or in the environment.');
}

/** The container of each running compose service. */
function runningContainers() {
  const { status, stdout } = docker(['ps', '--format', '{{.Label "com.docker.compose.service"}} {{.Names}}'], ['ignore', 'pipe', 'inherit']);
  if (status !== 0) throw new Error('Docker does not answer.');
  const containers = new Map(stdout.split('\n').map(line => line.trim().split(' ')));
  const stopped = SERVICES.filter(service => !containers.has(service));
  if (stopped.length > 0) throw new Error(`Not running: ${stopped.join(', ')}. Nothing was changed.`);
  return containers;
}

// The generator restarts the point tiler, which takes a few seconds to answer again.
async function waitForReaders(pointTiler) {
  await sleep(POINT_SERVICE_WAIT_MS);
  for (let attempt = 1; attempt <= TILER_ATTEMPTS; attempt++) {
    if (docker(['exec', pointTiler, 'python', '-c', TILER_ANSWERS], 'ignore').status === 0) return true;
    await sleep(1000);
  }
  console.error(`${pointTiler} does not answer.`);
  return false;
}

// The shell in the container expands the *. The worker user owns the files.
const clearStoredTiles = () =>
  docker(['compose', 'exec', '-T', '-u', 'nobody', 'proxy', 'sh', '-c', 'rm -rf /var/cache/nginx/tiler/*'], 'inherit').status === 0;

async function update(containers) {
  const steps = [
    ['Point index and value files', () => runScript('generate-point-index.mjs')],
    ['Statistics', () => runScript('generate-statistics.mjs')],
    ['Stored tiles of the development proxy', clearStoredTiles],
    ['Point service', async () => await waitForReaders(containers.get(POINT_TILER)) && runScript('check-point-service.mjs')],
  ];
  for (const [i, [title, step]] of steps.entries()) {
    console.log(`\n=== ${i + 1}/${steps.length} ${title}`);
    if (await step()) continue;
    console.error(`\nStopped at step ${i + 1}, ${title}. Correct the problem above, then run the script again.`);
    return 1;
  }
  console.log('\nAll up to date. The browser keeps map tiles for a day: clear its cache if a raster was replaced.');
  return 0;
}

function check() {
  const failed = [
    ['Value files', 'generate-point-index.mjs', '--check'],
    ['Statistics', 'generate-statistics.mjs', '--check'],
    ['Point service', 'check-point-service.mjs'],
  ].filter(([title, ...script]) => {
    console.log(`\n=== ${title}`);
    return !runScript(...script);
  });
  if (failed.length === 0) {
    console.log('\nAll up to date. Stored map tiles are not checked.');
    return 0;
  }
  console.error(`\nNot up to date, or not checked: ${failed.map(([title]) => title).join(', ')}.`);
  return 1;
}

async function main() {
  const args = process.argv.slice(2);
  const unknown = args.filter(arg => arg !== '--check');
  if (unknown.length > 0) throw new Error(`Unknown argument: ${unknown.join(' ')}. Only --check is accepted.`);
  readDataPath();
  const containers = runningContainers();
  return args.length > 0 ? check() : update(containers);
}

try {
  process.exitCode = await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
