// Value files of the small rasters, for scripts/generate-point-index.mjs. The app
// loads the file of a selected layer and picks its values itself.
//
//   <index>/values/<asset key>.f32.gz  float32 little-endian, row by row from the
//                                      north-west corner, gzip
//   <index>/value-sources.json         size and modification time of each raster read,
//                                      and the error of each one that failed; absent
//                                      after a run that read no raster

import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';

const VALUES_DIR = 'values';
const SOURCES_FILE = 'value-sources.json';

// Same name as pointIndexValuesUrl in src/geoConfigExporter.ts.
const valueFileName = assetKey => `${assetKey}.f32.gz`;

// A reader never sees a partly written file, and a restart never loads one.
export async function writeAtomic(file, contents) {
  const temp = `${file}.tmp`;
  await writeFile(temp, contents);
  await rename(temp, file);
}

async function sourceState(dataPath, raster) {
  const { size, mtimeMs } = await stat(path.join(dataPath, raster));
  return { raster, size, mtimeMs };
}

function parseReaderOutput(output, expected) {
  const lines = output.trim().split('\n');
  if (lines.length !== expected) throw new Error(`the reader answered for ${lines.length} of ${expected} rasters`);
  return lines.map(line => JSON.parse(line));
}

/**
 * Writes the value file of every raster the reader returns values for.
 *
 * `rasters` maps an asset key to a path relative to `dataPath`, and
 * `read(paths)` returns the output of read-raster-values.py for those paths.
 * Returns the grid of each value file by asset key, the rasters whose values
 * could not be read, and the value files on disk that belong to no raster.
 */
export async function writeValueFiles(indexDir, dataPath, rasters, read) {
  const entries = [...rasters];
  // Taken before the values are read, so a raster replaced meanwhile counts as changed.
  const states = await Promise.all(entries.map(([, raster]) => sourceState(dataPath, raster)));

  const grids = {};
  const failures = [];
  const valuesDir = path.join(indexDir, VALUES_DIR);
  await mkdir(valuesDir, { recursive: true });

  let results = [];
  let sources = {};
  try {
    results = parseReaderOutput(read(entries.map(([, raster]) => raster)), entries.length);
  } catch (error) {
    failures.push(`every raster: ${error.message}`);
    sources = null;
  }

  for (const [i, result] of results.entries()) {
    const [assetKey, raster] = entries[i];
    const fail = error => {
      failures.push(`${raster}: ${error}`);
      sources[assetKey] = { ...states[i], error };
    };
    if (result.skipped) continue;
    if (result.error) {
      fail(result.error);
      continue;
    }
    const compressed = Buffer.from(result.values, 'base64');
    const { width, height } = result.grid;
    if (gunzipSync(compressed).length !== width * height * 4) {
      fail('the values do not fill its grid');
      continue;
    }
    await writeAtomic(path.join(valuesDir, valueFileName(assetKey)), compressed);
    grids[assetKey] = result.grid;
    sources[assetKey] = states[i];
  }

  const sourcesPath = path.join(indexDir, SOURCES_FILE);
  if (sources) await writeAtomic(sourcesPath, JSON.stringify(sources, null, 1));
  else await rm(sourcesPath, { force: true });

  const written = new Set(Object.keys(grids).map(valueFileName));
  const unused = (await readdir(valuesDir)).filter(name => !written.has(name));
  return { grids, failures, unused };
}

/** The value files that are missing or no longer match their raster, each with the reason. */
export async function staleValueFiles(indexDir, dataPath) {
  let sources;
  try {
    sources = JSON.parse(await readFile(path.join(indexDir, SOURCES_FILE), 'utf8'));
  } catch {
    return [`every value file: no readable ${SOURCES_FILE} in ${indexDir}, the last run read no raster`];
  }

  const stale = [];
  for (const [assetKey, source] of Object.entries(sources)) {
    const name = valueFileName(assetKey);
    if (source.error) {
      stale.push(`${name}: ${source.raster} not read, ${source.error}`);
      continue;
    }
    if (!existsSync(path.join(indexDir, VALUES_DIR, name))) {
      stale.push(`${name}: missing`);
      continue;
    }
    try {
      const now = await sourceState(dataPath, source.raster);
      if (now.size !== source.size || now.mtimeMs !== source.mtimeMs) stale.push(`${name}: ${source.raster} changed`);
    } catch {
      stale.push(`${name}: ${source.raster} not found`);
    }
  }
  return stale;
}
