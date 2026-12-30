// Reads single values from one raster: a TIFF in one of the layouts and CRSs listed
// below. Any other file is refused with the reason. Used by the point service, by
// scripts/generate-point-index.mjs, which leaves a refused raster to the tiler, and by
// scripts/check-point-service.mjs. Node built-ins only.

import { open } from 'node:fs/promises';
import { promisify } from 'node:util';
import { inflate } from 'node:zlib';

const unzip = promisify(inflate);

const MOON_RADIUS_M = 1737400;
const RADIANS = Math.PI / 180;

// Cells on each side of a block.
export const BLOCK_SIDE = 512;
const LAYOUT = `tiles ${BLOCK_SIDE}x${BLOCK_SIDE}, compression 8, bands 1, planar 1, photometric 1`;
const BYTES_PER_CELL = {
  'predictor 3, bits 32, format 3': 4,
  'predictor 2, bits 8, format 1': 1,
};

const MAX_DIRECTORIES = 64;
const MAX_TAGS = 1024;
const MAX_TEXT_BYTES = 4096;
const MASK_DIRECTORY = 4;

const TAG = {
  subfile: 254, width: 256, height: 257, bits: 258, compression: 259, photometric: 262,
  bands: 277, planar: 284, predictor: 317, tileWidth: 322, tileHeight: 323,
  offsets: 324, lengths: 325, format: 339, scale: 33550, tiepoint: 33922,
  transformation: 34264, geoKeys: 34735, geoDoubles: 34736, geoText: 34737, nodata: 42113,
};
// Bytes of one value of each field type read: ASCII, SHORT, LONG, DOUBLE, LONG8.
const TYPE_BYTES = { 2: 1, 3: 2, 4: 4, 12: 8, 16: 8 };

const GEOGRAPHIC_NAMES = 'GCS Name = Moon (2015) - Sphere - Ocentric|Datum = Moon (2015) - Sphere|' +
  'Ellipsoid = Moon (2015) - Sphere|Primem = Reference Meridian||';

function polarCrs(pole, latitude) {
  const title = `Moon (2015) - Sphere - Ocentric / ${pole} Polar|`;
  const wkt = `ESRI PE String = PROJCS["Moon_2015_-_Sphere_-_Ocentric_${pole}_Polar",` +
    'GEOGCS["GCS_Moon_2015_-_Sphere_-_Ocentric",DATUM["D_Moon_2015_-_Sphere",' +
    'SPHEROID["Moon_2015_-_Sphere",1737400.0,0.0]],PRIMEM["Reference_Meridian",0.0],' +
    'UNIT["Degree",0.0174532925199433]],PROJECTION["Stereographic"],PARAMETER["False_Easting",0.0],' +
    'PARAMETER["False_Northing",0.0],PARAMETER["Central_Meridian",0.0],PARAMETER["Scale_Factor",1.0],' +
    `PARAMETER["Latitude_Of_Origin",${latitude}.0],UNIT["Meter",1.0]]|`;
  return {
    keys: [
      1, 1, 0, 21, 1024, 0, 1, 32767, 1025, 0, 1, 1, 1026, 34737, 46, 0, 2048, 0, 1, 32767,
      2049, 34737, 134, 46, 2050, 0, 1, 32767, 2054, 0, 1, 9102, 2056, 0, 1, 32767,
      2057, 34736, 1, 5, 2058, 34736, 1, 6, 2061, 34736, 1, 7, 3072, 0, 1, 32767,
      3073, 34737, wkt.length, 180, 3074, 0, 1, 32767, 3075, 0, 1, 15, 3076, 0, 1, 9001,
      3081, 34736, 1, 0, 3082, 34736, 1, 3, 3083, 34736, 1, 4, 3092, 34736, 1, 2, 3095, 34736, 1, 1,
    ],
    doubles: [latitude, 0, 1, 0, 0, MOON_RADIUS_M, MOON_RADIUS_M, 0],
    text: title + GEOGRAPHIC_NAMES + wkt,
  };
}

/**
 * The GeoTIFF keys of each CRS read, by the pole its map is centered on: 0 for longitude
 * and latitude in degrees, 1 and -1 for the polar stereographic maps in meters.
 */
export const CRS_KEYS = new Map([
  [0, {
    keys: [
      1, 1, 0, 10, 1024, 0, 1, 2, 1025, 0, 1, 1, 2048, 0, 1, 32767, 2049, 34737, 134, 0,
      2050, 0, 1, 32767, 2054, 0, 1, 9102, 2056, 0, 1, 32767, 2057, 34736, 1, 0,
      2058, 34736, 1, 1, 2061, 34736, 1, 2,
    ],
    doubles: [MOON_RADIUS_M, MOON_RADIUS_M, 0],
    text: GEOGRAPHIC_NAMES,
  }],
  [1, polarCrs('North', 90)],
  [-1, polarCrs('South', -90)],
]);

async function bytesAt(file, position, length) {
  const buffer = Buffer.allocUnsafeSlow(length);
  const { bytesRead } = await file.read(buffer, 0, length, position);
  if (bytesRead !== length) throw new Error(`the file ends before byte ${position + length}`);
  return buffer;
}

/** The fields of the image directory at `offset`, by tag, and the offset of the next one. */
async function readDirectory(file, offset, isBig) {
  const word = (buffer, at) => (isBig ? Number(buffer.readBigUInt64LE(at)) : buffer.readUInt32LE(at));
  const [countBytes, fieldBytes, inlineBytes] = isBig ? [8, 20, 8] : [2, 12, 4];
  const countBuffer = await bytesAt(file, offset, countBytes);
  const count = isBig ? word(countBuffer, 0) : countBuffer.readUInt16LE(0);
  if (count > MAX_TAGS) throw new Error(`an image directory of ${count} tags`);

  const body = await bytesAt(file, offset + countBytes, count * fieldBytes + inlineBytes);
  const fields = new Map();
  for (let i = 0; i < count; i++) {
    const at = i * fieldBytes;
    const field = { type: body.readUInt16LE(at + 2), count: word(body, at + 4) };
    const length = field.count * TYPE_BYTES[field.type];
    const value = at + fieldBytes - inlineBytes;
    field.bytes = async () =>
      (length <= inlineBytes ? body.subarray(value, value + length) : bytesAt(file, word(body, value), length));
    fields.set(body.readUInt16LE(at), field);
  }
  return { fields, next: word(body, count * fieldBytes) };
}

/** The numbers of a field, or null when the directory does not hold it. */
async function numbers(fields, tag, expected) {
  const field = fields.get(TAG[tag]);
  if (!field) return null;
  const read = {
    3: (bytes, i) => bytes.readUInt16LE(i * 2),
    4: (bytes, i) => bytes.readUInt32LE(i * 4),
    12: (bytes, i) => bytes.readDoubleLE(i * 8),
    16: (bytes, i) => Number(bytes.readBigUInt64LE(i * 8)),
  }[field.type];
  // Checked before the values are read, so a damaged count allocates nothing.
  if (!read || field.count !== expected) throw new Error(`${tag}: ${field.count} values of type ${field.type}`);
  const bytes = await field.bytes();
  return Float64Array.from({ length: expected }, (_, i) => read(bytes, i));
}

async function number(fields, tag, absent) {
  return (await numbers(fields, tag, 1))?.[0] ?? absent;
}

async function text(fields, tag) {
  const field = fields.get(TAG[tag]);
  if (field?.type !== 2) return null;
  if (field.count > MAX_TEXT_BYTES) throw new Error(`${tag}: ${field.count} characters`);
  return (await field.bytes()).toString('latin1').replace(/\0$/, '');
}

async function readPole(fields) {
  if (fields.has(TAG.transformation)) throw new Error('placed by a transformation matrix');
  const crsText = await text(fields, 'geoText');
  for (const [pole, crs] of CRS_KEYS) {
    if (crsText !== crs.text) continue;
    const keys = await numbers(fields, 'geoKeys', crs.keys.length);
    const doubles = await numbers(fields, 'geoDoubles', crs.doubles.length);
    if (String(keys) === String(crs.keys) && String(doubles) === String(crs.doubles)) return pole;
  }
  throw new Error('another CRS');
}

/** The nodata value as the raster's own type stores it, or null. */
function parseNodata(stored, bytesPerCell) {
  if (stored === null) return null;
  const isNaN = /^\s*nan\s*$/i.test(stored);
  const value = isNaN || stored.trim() === '' ? NaN : Number(stored);
  if (bytesPerCell === 1) {
    if (Number.isInteger(value) && value >= 0 && value <= 255) return value;
  } else if (isNaN || Number.isFinite(Math.fround(value))) {
    return Math.fround(value);
  }
  throw new Error(`nodata "${stored}"`);
}

async function readHeader(file) {
  const head = await bytesAt(file, 0, 16);
  const kind = head.toString('latin1', 0, 2) === 'II' ? head.readUInt16LE(2) : 0;
  const isBig = kind === 43 && head.readUInt32LE(4) === 8;
  if (kind !== 42 && !isBig) throw new Error('not a little-endian TIFF');

  const { fields, next } = await readDirectory(file, isBig ? Number(head.readBigUInt64LE(8)) : head.readUInt32LE(4), isBig);
  let offset = next;
  for (let read = 1; offset !== 0; read++) {
    if (read === MAX_DIRECTORIES) throw new Error(`more than ${MAX_DIRECTORIES} image directories`);
    const directory = await readDirectory(file, offset, isBig);
    if ((await number(directory.fields, 'subfile', 0)) & MASK_DIRECTORY) throw new Error('a mask');
    offset = directory.next;
  }

  const layout = `tiles ${await number(fields, 'tileWidth', 0)}x${await number(fields, 'tileHeight', 0)}, ` +
    `compression ${await number(fields, 'compression', 1)}, bands ${await number(fields, 'bands', 1)}, ` +
    `planar ${await number(fields, 'planar', 1)}, photometric ${await number(fields, 'photometric', 0)}`;
  const type = `predictor ${await number(fields, 'predictor', 1)}, bits ${await number(fields, 'bits', 1)}, ` +
    `format ${await number(fields, 'format', 1)}`;
  const bytesPerCell = BYTES_PER_CELL[type];
  if (layout !== LAYOUT || !bytesPerCell) throw new Error(`layout ${layout}, ${type}`);

  const pole = await readPole(fields);
  const [cellWidth, cellHeight] = (await numbers(fields, 'scale', 3)) ?? [];
  const [column, row, , west, north] = (await numbers(fields, 'tiepoint', 6)) ?? [];
  if (!(cellWidth > 0 && cellHeight > 0 && column === 0 && row === 0)) throw new Error('not placed by its north-west corner');

  const width = await number(fields, 'width', 0);
  const height = await number(fields, 'height', 0);
  const across = Math.ceil(width / BLOCK_SIDE);
  const blocks = across * Math.ceil(height / BLOCK_SIDE);
  const offsets = await numbers(fields, 'offsets', blocks);
  const lengths = await numbers(fields, 'lengths', blocks);
  if (!blocks || !offsets || !lengths) throw new Error('no blocks');
  const blockBytes = BLOCK_SIDE * BLOCK_SIDE * bytesPerCell;
  // Deflate never makes a block this much longer.
  if (lengths.some(length => length > 2 * blockBytes)) throw new Error('a damaged block index');

  const nodata = parseNodata(await text(fields, 'nodata'), bytesPerCell);
  return { width, height, west, north, cellWidth, cellHeight, pole, nodata, across, offsets, lengths, bytesPerCell, blockBytes };
}

export class Raster {
  constructor(file, header) {
    this.file = file;
    Object.assign(this, header);
  }

  /** Opens a raster and keeps its file open. Rejects with the reason when it cannot be read here. */
  static async open(path) {
    const file = await open(path, 'r');
    try {
      return new Raster(file, await readHeader(file));
    } catch (error) {
      await file.close();
      throw error;
    }
  }

  close() {
    return this.file.close();
  }

  /**
   * The block holding a position in degrees, and the cell inside it, or null outside the
   * raster. Like the tiler, it counts the raster's edges as outside.
   */
  locate(lon, lat) {
    let x = lon;
    let y = lat;
    if (this.pole) {
      const distance = 2 * MOON_RADIUS_M * Math.tan(Math.PI / 4 - (this.pole * lat * RADIANS) / 2);
      x = distance * Math.sin(lon * RADIANS);
      y = -this.pole * distance * Math.cos(lon * RADIANS);
    }
    const fromWest = (x - this.west) / this.cellWidth;
    const fromNorth = (this.north - y) / this.cellHeight;
    if (!(fromWest > 0 && fromWest < this.width && fromNorth > 0 && fromNorth < this.height)) return null;
    const column = Math.floor(fromWest);
    const row = Math.floor(fromNorth);
    return {
      block: Math.floor(row / BLOCK_SIDE) * this.across + Math.floor(column / BLOCK_SIDE),
      row: row % BLOCK_SIDE,
      column: column % BLOCK_SIDE,
    };
  }

  /** Whether the file leaves a block out, every cell of it then being nodata, or 0 without one. */
  isEmpty(block) {
    return this.lengths[block] === 0;
  }

  /** The bytes of a block, as stored. */
  readBlock(block) {
    return bytesAt(this.file, this.offsets[block], this.lengths[block]);
  }

  /** Decompresses a block. Rejects when its checksum or its size is wrong. */
  async unpack(stored) {
    // One chunk holds the whole block, so it is never copied.
    const data = await unzip(stored, { chunkSize: this.blockBytes + 64, maxOutputLength: this.blockBytes + 64 });
    if (data.length !== this.blockBytes) throw new Error(`a block of ${data.length} bytes`);
    return data;
  }

  /**
   * The value of a cell of a decompressed block, or of an empty block given as null.
   * Null where the cell holds no data. A scale and an offset in the file's metadata are
   * not applied: the tiler returns the stored value.
   */
  valueAt(data, row, column) {
    if (!data) return this.nodata === null ? 0 : null;
    // The predictor stores each byte as the difference from the one before it in the row.
    let sum = 0;
    let value;
    if (this.bytesPerCell === 1) {
      const start = row * BLOCK_SIDE;
      for (let i = start; i <= start + column; i++) sum = (sum + data[i]) & 255;
      value = sum;
    } else {
      // A row holds the first byte of every value, most significant, then every second byte, and so on.
      const start = row * BLOCK_SIDE * 4;
      const cell = Buffer.allocUnsafe(4);
      for (let i = 0, byte = 0; byte < 4; i++) {
        sum = (sum + data[start + i]) & 255;
        if (i === byte * BLOCK_SIDE + column) cell[byte++] = sum;
      }
      value = cell.readFloatBE(0);
    }
    return Number.isNaN(value) || value === this.nodata ? null : value;
  }
}
