// Builds small TIFFs in the layouts the point service reads, for the tests. Node built-ins only.
const zlib = require('zlib');

const SIDE = 512;
const TYPE_BYTES = { 2: 1, 3: 2, 4: 4, 5: 8, 12: 8, 16: 8 };

// One block of 512 by 512 cells, with the predictor of its type, compressed.
function block(type, valueAt) {
  const cellBytes = type === 'float32' ? 4 : 1;
  const rowBytes = SIDE * cellBytes;
  const data = Buffer.alloc(SIDE * rowBytes);
  const cell = Buffer.alloc(4);
  for (let row = 0; row < SIDE; row++) {
    const plain = Buffer.alloc(rowBytes);
    for (let column = 0; column < SIDE; column++) {
      const value = valueAt(row, column);
      if (type === 'uint8') {
        plain[column] = value;
      } else {
        cell.writeFloatBE(value, 0);
        for (let byte = 0; byte < 4; byte++) plain[byte * SIDE + column] = cell[byte];
      }
    }
    for (let i = 0; i < rowBytes; i++) data[row * rowBytes + i] = plain[i] - (i === 0 ? 0 : plain[i - 1]);
  }
  return zlib.deflateSync(data, { level: 1 });
}

/**
 * A TIFF as a Buffer. `crs` is an entry of CRS_KEYS in raster.mjs, `valueAt(row, column)`
 * gives the cells, and the blocks listed in `empty` are left out of the file. `blockData`
 * replaces the stored bytes of blocks, `tags` replaces or removes (null) fields given as
 * [type, values], and `directories` adds image directories.
 */
function tiff({
  crs, type = 'float32', big = false, width = 600, height = 520, scale = 0.01, west = -3, north = 2.6,
  nodata = null, valueAt = (row, column) => (row * 7 + column) % 251, empty = [], blockData = {}, tags = {}, directories = [],
}) {
  const across = Math.ceil(width / SIDE);
  const blocks = Array.from({ length: across * Math.ceil(height / SIDE) }, (_, i) => {
    if (empty.includes(i)) return Buffer.alloc(0);
    const top = Math.floor(i / across) * SIDE;
    const left = (i % across) * SIDE;
    return blockData[i] ?? block(type, (row, column) => valueAt(top + row, left + column));
  });
  const word = big ? 16 : 4;
  const headBytes = big ? 16 : 8;
  let end = headBytes;
  const offsets = blocks.map(data => {
    const at = data.length ? end : 0;
    end += data.length;
    return at;
  });

  const text = value => [2, [...Buffer.from(`${value}\0`, 'latin1')]];
  const fields = {
    256: [4, [width]], 257: [4, [height]], 258: [3, [type === 'float32' ? 32 : 8]], 259: [3, [8]], 262: [3, [1]],
    277: [3, [1]], 284: [3, [1]], 317: [3, [type === 'float32' ? 3 : 2]], 322: [3, [SIDE]], 323: [3, [SIDE]],
    324: [word, offsets], 325: [4, blocks.map(data => data.length)], 339: [3, [type === 'float32' ? 3 : 1]],
    33550: [12, [scale, scale, 0]], 33922: [12, [0, 0, 0, west, north, 0]],
    34735: [3, crs.keys], 34736: [12, crs.doubles], 34737: text(crs.text),
    ...(nodata === null ? {} : { 42113: text(nodata) }),
    ...tags,
  };

  const parts = [Buffer.alloc(headBytes), ...blocks];
  const add = data => {
    parts.push(data);
    end += data.length;
    return end - data.length;
  };
  const encode = ([fieldType, values]) => {
    const size = TYPE_BYTES[fieldType];
    const data = Buffer.alloc(size * values.length);
    values.forEach((value, i) => {
      if (fieldType === 12) data.writeDoubleLE(value, i * 8);
      else if (size === 8) data.writeBigUInt64LE(BigInt(value), i * 8);
      else data.writeUIntLE(value, i * size, size);
    });
    return data;
  };
  const [countBytes, fieldBytes, inlineBytes] = big ? [8, 20, 8] : [2, 12, 4];
  const writeWord = (buffer, value, at) => (big ? buffer.writeBigUInt64LE(BigInt(value), at) : buffer.writeUInt32LE(value, at));

  const pointers = [];
  for (const directory of [fields, ...directories]) {
    const entries = Object.entries(directory).filter(([, field]) => field !== null);
    const body = Buffer.alloc(countBytes + entries.length * fieldBytes + inlineBytes);
    if (big) body.writeBigUInt64LE(BigInt(entries.length), 0);
    else body.writeUInt16LE(entries.length, 0);
    entries.forEach(([tag, field], i) => {
      const at = countBytes + i * fieldBytes;
      const data = encode(field);
      body.writeUInt16LE(Number(tag), at);
      body.writeUInt16LE(field[0], at + 2);
      writeWord(body, field[1].length, at + 4);
      if (data.length <= inlineBytes) data.copy(body, at + fieldBytes - inlineBytes);
      else writeWord(body, add(data), at + fieldBytes - inlineBytes);
    });
    pointers.push({ at: add(body), body });
  }
  pointers.forEach(({ body }, i) => writeWord(body, pointers[i + 1]?.at ?? 0, body.length - inlineBytes));

  parts[0].write('II', 0, 'latin1');
  parts[0].writeUInt16LE(big ? 43 : 42, 2);
  if (big) parts[0].writeUInt16LE(8, 4);
  writeWord(parts[0], pointers[0].at, big ? 8 : 4);
  return Buffer.concat(parts);
}

module.exports = { tiff };
