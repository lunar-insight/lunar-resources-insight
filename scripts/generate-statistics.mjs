// Writes the whole-file statistics of every raster, which the app reads at start.
//
//   <data>/index/statistics.json  {"files": {"<path in the data directory>": <the tiler's answer>}}
//
//   DATA_PATH=<host raster directory> node scripts/generate-statistics.mjs [--check]
//   node --env-file=.env scripts/generate-statistics.mjs   (reads DATA_PATH from .env)
//
// The tiler computes them, so it must be running. The script asks it directly: the
// development proxy can hold an answer that is a day old.
//
// --check asks the tiler again, lists the rasters whose statistics are missing,
// different or no longer needed, and writes nothing.
//
// Exits 1 when --check lists a raster, when the tiler refuses one, or when no
// statistics could be read. In the last case the file on disk is kept.

import { execFileSync } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { writeAtomic } from './point-values.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const READER_SCRIPT = path.join(repoRoot, 'scripts', 'read-raster-statistics.py');
// The instance that answers the app's statistics requests, by its compose service.
const TILER_LABEL = 'com.docker.compose.service=planetcantile';
const READER_MAX_OUTPUT_BYTES = 64 * 1024 * 1024;

function parseArgs(argv) {
  const dataArg = argv.indexOf('--data');
  const dataPath = dataArg === -1 ? process.env.DATA_PATH : argv[dataArg + 1];
  if (!dataPath) throw new Error('DATA_PATH must point at the host raster directory, or pass --data <path>.');
  return { dataPath: path.resolve(dataPath), check: argv.includes('--check') };
}

function docker(args, options) {
  try {
    return execFileSync('docker', args, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'inherit'], ...options });
  } catch {
    // The cause is on stderr.
    throw new Error(`docker ${args[0]} failed.`);
  }
}

/** The tiler's answer for each raster, and the rasters it gave none for, each with the reason. */
async function readStatistics() {
  const [container] = docker(['ps', '--filter', `label=${TILER_LABEL}`, '--format', '{{.Names}}']).split('\n');
  if (!container) throw new Error('The planetcantile container is not running.');

  const output = docker(['exec', '-i', container, 'python', '-'], {
    input: await readFile(READER_SCRIPT, 'utf8'),
    maxBuffer: READER_MAX_OUTPUT_BYTES,
  });

  const files = {};
  const refused = [];
  for (const line of output.split('\n').filter(Boolean)) {
    const { raster, answer, error } = JSON.parse(line);
    if (error) {
      refused.push(`${raster}: ${error}`);
      continue;
    }
    try {
      files[raster] = JSON.parse(answer);
    } catch {
      refused.push(`${raster}: the answer is not JSON`);
    }
  }
  if (Object.keys(files).length === 0) throw new Error('The tiler gave no statistics.');
  return { files, refused };
}

async function readStoredFiles(file) {
  try {
    return JSON.parse(await readFile(file, 'utf8')).files ?? {};
  } catch {
    return {};
  }
}

function differences(stored, files) {
  return [
    ...Object.keys(files).filter(raster => !(raster in stored)).map(raster => `${raster}: missing`),
    ...Object.keys(files)
      .filter(raster => raster in stored && !isDeepStrictEqual(stored[raster], files[raster]))
      .map(raster => `${raster}: different`),
    ...Object.keys(stored).filter(raster => !(raster in files)).map(raster => `${raster}: no longer needed`),
  ];
}

// Files the app can ask statistics for.
async function layerFiles() {
  const { layersConfig } = await import(pathToFileURL(path.join(repoRoot, 'src', 'layersConfig.ts')).href);
  return Object.values(layersConfig.layers)
    .filter(config => config.available !== false && config.layerType !== 'vector')
    .flatMap(config => [config.filename, ...(config.variants ?? []).map(variant => variant.filename)]);
}

function report(title, lines) {
  console.log(`\n${title}`);
  for (const line of lines.length === 0 ? ['none'] : lines) console.log(`  ${line}`);
}

async function main() {
  const { dataPath, check } = parseArgs(process.argv);
  const file = path.join(dataPath, 'index', 'statistics.json');
  const { files, refused } = await readStatistics();

  let stale = [];
  if (check) {
    stale = differences(await readStoredFiles(file), files);
    report('Statistics to regenerate', stale);
  } else {
    await mkdir(path.dirname(file), { recursive: true });
    await writeAtomic(file, JSON.stringify({ files }));
    console.log(`Statistics      ${file}`);
    console.log(`Rasters         ${Object.keys(files).length}`);
    const unanswered = [...new Set(await layerFiles())].filter(name => !(name in files));
    report('Layer files without statistics, the app asks the tiler for them', unanswered);
  }
  report('Rasters the tiler refused', refused);
  return stale.length + refused.length === 0 ? 0 : 1;
}

try {
  process.exitCode = await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
