// The rasters of the point service: kept open, with the last blocks read. The list is
// the `pointService` field of <data>/index/assets.json, the paths come from
// point-index.json beside it. Both files and the rasters are looked at regularly, so a
// raster that is added, replaced, removed or repaired needs no restart.

import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { Raster } from './raster.mjs';

// Path the point index names the data directory by.
const MOUNT_PREFIX = '/data/';

const LOOK_EVERY_MS = 5000;
// A float32 block takes 1 MB.
const KEPT_BLOCKS = 128;
// Blocks being read or decompressed at once, which bounds the memory they take.
const MAX_BLOCKS_IN_PROGRESS = 64;
const MAX_BLOCKS_WAITING = 1000;

/** Runs at most `free` tasks at once, the others in turn. */
class Limit {
  constructor(free) {
    this.free = free;
    this.queue = [];
  }

  async run(task) {
    if (this.free > 0) this.free -= 1;
    else await new Promise(start => { this.queue.push(start); });
    try {
      return await task();
    } finally {
      const next = this.queue.shift();
      if (next) next();
      else this.free += 1;
    }
  }
}

async function fileState(file) {
  const { size, mtimeMs } = await stat(file);
  return `${size} bytes, ${mtimeMs}`;
}

export class Rasters {
  /**
   * `parallelReads` is the number of blocks read from the disk at once: 1 suits a hard
   * drive, more an SSD.
   */
  constructor({ dataPath, parallelReads = 1, lookEveryMs = LOOK_EVERY_MS, log = console.log }) {
    this.dataPath = dataPath;
    this.lookEveryMs = lookEveryMs;
    this.log = log;
    this.disk = new Limit(parallelReads);
    this.progress = new Limit(MAX_BLOCKS_IN_PROGRESS);
    this.paths = new Map();
    this.listState = null;
    this.listError = null;
    // One entry per raster of the list, replaced each time its file is opened again.
    this.entries = new Map();
    // Blocks by entry and number, the least recently used first.
    this.blocks = new Map();
    this.opened = 0;
  }

  /** Opens the rasters, then looks at them every `lookEveryMs` until close(). */
  async start() {
    await this.look();
    this.lookLater();
  }

  // The timer alone does not keep the process running.
  lookLater() {
    this.timer = setTimeout(async () => {
      await this.look();
      if (this.timer) this.lookLater();
    }, this.lookEveryMs).unref();
  }

  async close() {
    clearTimeout(this.timer);
    this.timer = null;
    for (const key of [...this.entries.keys()]) await this.replace(key, null);
  }

  /** Reads the list again if it changed, opens what is new or changed, closes what left the list. */
  async look() {
    await this.readList();
    for (const [key, file] of this.paths) await this.refresh(key, file);
    for (const key of [...this.entries.keys()].filter(key => !this.paths.has(key))) {
      await this.replace(key, null);
      this.log(`${key}: no longer in the list`);
    }
  }

  // The last list stays in use while the files cannot be read. The generator writes
  // point-index.json first, so a new assets.json finds its paths there.
  async readList() {
    const index = path.join(this.dataPath, 'index');
    try {
      const state = await fileState(path.join(index, 'assets.json'));
      if (state === this.listState) return;
      const { pointService = [] } = JSON.parse(await readFile(path.join(index, 'assets.json'), 'utf8'));
      const { assets } = JSON.parse(await readFile(path.join(index, 'point-index.json'), 'utf8'));
      this.paths = new Map(pointService.map(key => {
        const href = assets[key]?.href;
        return [key, href && path.join(this.dataPath, href.slice(MOUNT_PREFIX.length))];
      }));
      this.listState = state;
      this.listError = null;
      this.log(`list: ${this.paths.size} rasters`);
    } catch (error) {
      if (error.message !== this.listError) this.log(`list not read, ${error.message}`);
      this.listError = error.message;
      this.listState = null;
    }
  }

  // The state is taken before the file is opened, so a file still being copied counts as
  // changed at the next look. A raster that did not open, or whose file could not be
  // read, is tried at every look. A damaged block leaves the file open.
  async refresh(key, file) {
    const former = this.entries.get(key);
    const entry = { file, state: null, raster: null, error: null, hasFailedRead: false, hasLoggedFailure: false };
    try {
      if (!file) throw new Error('not in point-index.json');
      entry.state = await fileState(file);
      if (former?.raster && !former.hasFailedRead && former.file === file && former.state === entry.state) return;
      entry.raster = await Raster.open(file);
      entry.id = this.opened++;
      this.log(`${key}: ${former?.raster ? 'opened again' : 'opened'}`);
    } catch (error) {
      entry.error = error.message;
      if (entry.error !== former?.error) this.log(`${key}: unavailable, ${entry.error}`);
    }
    await this.replace(key, entry);
  }

  async replace(key, entry) {
    const former = this.entries.get(key);
    if (entry) this.entries.set(key, entry);
    else this.entries.delete(key);
    if (!former?.raster) return;
    for (const name of this.blocks.keys()) if (name.startsWith(`${former.id}/`)) this.blocks.delete(name);
    // A file whose disk is gone can refuse to close.
    await Promise.allSettled([former.raster.close()]);
  }

  /** Whether too many blocks wait to take another request. */
  get isBusy() {
    return this.progress.queue.length > MAX_BLOCKS_WAITING;
  }

  /**
   * The value of each raster at a position, null for no data or a position outside it.
   * The rasters that could not be read are named in `unavailable`.
   */
  async valuesAt(keys, lon, lat) {
    const values = {};
    const unavailable = [];
    await Promise.all([...new Set(keys)].map(async key => {
      const value = await this.valueAt(key, lon, lat);
      if (value === undefined) unavailable.push(key);
      else values[key] = value;
    }));
    return { values, unavailable };
  }

  async valueAt(key, lon, lat) {
    const entry = this.entries.get(key);
    if (!entry?.raster) return undefined;
    const cell = entry.raster.locate(lon, lat);
    if (!cell) return null;
    // Opened again during the read: the block came from the former file.
    const isCurrent = () => this.entries.get(key) === entry;
    try {
      const data = await this.block(entry, cell.block);
      return isCurrent() ? entry.raster.valueAt(data, cell.row, cell.column) : undefined;
    } catch (error) {
      if (isCurrent() && !entry.hasLoggedFailure) {
        entry.hasLoggedFailure = true;
        this.log(`${key}: block ${cell.block} not read, ${error.message}`);
      }
      return undefined;
    }
  }

  // Holds a block from the moment it is asked for, so two readings share one read.
  block(entry, number) {
    const { id, raster } = entry;
    if (raster.isEmpty(number)) return null;
    const name = `${id}/${number}`;
    let data = this.blocks.get(name);
    if (data) {
      this.blocks.delete(name);
    } else {
      // The disk is free for the next block while this one is decompressed.
      data = this.progress.run(async () => {
        const stored = await this.disk.run(() => raster.readBlock(number)).catch(error => {
          entry.hasFailedRead = true;
          throw error;
        });
        return raster.unpack(stored);
      });
      data.catch(() => this.blocks.delete(name));
    }
    this.blocks.set(name, data);
    if (this.blocks.size > KEPT_BLOCKS) this.blocks.delete(this.blocks.keys().next().value);
    return data;
  }

  /** What is open, what is not and why, and the load. */
  health() {
    return {
      list: this.listError ?? 'read',
      rasters: Object.fromEntries([...this.entries].map(([key, { error }]) => [key, error ?? 'open'])),
      blocksKept: this.blocks.size,
      blocksWaiting: this.progress.queue.length,
      memoryMB: Math.round(process.memoryUsage().rss / 1024 / 1024),
    };
  }
}
