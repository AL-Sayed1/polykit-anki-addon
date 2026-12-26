'use strict';

// Just enough ZIP for Anki packages: read stored and deflated files with limits, write stored ones.
const zlib = require('node:zlib');

const MAX_ENTRIES = 100000;
const MAX_UNPACKED = 1024 * 1024 * 1024;
const NOT_A_PACKAGE = 'This file is not an Anki package, or it is damaged.';

/** Opens a ZIP. `read(name)` gives a file's bytes, or null; all reads together may not unpack to more than `limit`. */
function openZip(bytes, { limit = MAX_UNPACKED } = {}) {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = buf.length - 22;
  const stop = Math.max(0, end - 65535);
  while (end >= stop && buf.readUInt32LE(end) !== 0x06054b50) end -= 1;
  if (end < stop || end < 0) throw new Error(NOT_A_PACKAGE);
  const count = buf.readUInt16LE(end + 10);
  if (count === 0xffff) throw new Error(`This package holds more than ${MAX_ENTRIES.toLocaleString('en')} files.`);

  const entries = new Map();
  let at = buf.readUInt32LE(end + 16);
  for (let i = 0; i < count; i += 1) {
    if (at + 46 > buf.length || buf.readUInt32LE(at) !== 0x02014b50) throw new Error(NOT_A_PACKAGE);
    const nameLength = buf.readUInt16LE(at + 28);
    const name = buf.toString('utf8', at + 46, at + 46 + nameLength);
    if (/(^|[\\/])\.\.([\\/]|$)/.test(name)) throw new Error('This package names files outside itself, so PolyKit did not open it.');
    entries.set(name, {
      method: buf.readUInt16LE(at + 10),
      packed: buf.readUInt32LE(at + 20),
      size: buf.readUInt32LE(at + 24),
      header: buf.readUInt32LE(at + 42),
    });
    at += 46 + nameLength + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
  }

  let left = limit;
  /** Counts what is unpacked. Sizes written in the file are never trusted. */
  const take = (out) => {
    left -= out.length;
    if (left < 0) throw new Error('This package unpacks to more than 1 GB.');
    return out;
  };
  const unpack = (fn, data) => {
    try {
      return take(fn(data, { maxOutputLength: Math.max(1, Math.min(left + 1, limit)) }));
    } catch (err) {
      if (err.code === 'ERR_BUFFER_TOO_LARGE') throw new Error('This package unpacks to more than 1 GB.');
      if (/^This package/.test(err.message)) throw err;
      throw new Error(NOT_A_PACKAGE);
    }
  };

  function read(name) {
    const e = entries.get(name);
    if (!e) return null;
    if (e.header + 30 > buf.length || buf.readUInt32LE(e.header) !== 0x04034b50) throw new Error(NOT_A_PACKAGE);
    const start = e.header + 30 + buf.readUInt16LE(e.header + 26) + buf.readUInt16LE(e.header + 28);
    if (start + e.packed > buf.length) throw new Error(NOT_A_PACKAGE);
    const data = buf.subarray(start, start + e.packed);
    if (e.method === 0) return take(data);
    if (e.method === 8) return unpack(zlib.inflateRawSync, data);
    throw new Error(NOT_A_PACKAGE);
  }

  return { has: (name) => entries.has(name), read, unzstd: (data) => unpack(zlib.zstdDecompressSync, data) };
}

/** files: [{ name, data }]. Stored, not compressed: pictures already are, and every Anki reads it. */
function writeZip(files) {
  const parts = [];
  const directory = [];
  let offset = 0;
  for (const { name, data } of files) {
    const encoded = Buffer.from(name, 'utf8');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // names are UTF-8
    local.writeUInt16LE(0x21, 12); // 1 January 1980
    local.writeUInt32LE(zlib.crc32(data), 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(encoded.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    local.copy(central, 6, 4, 30);
    central.writeUInt32LE(offset, 42);
    parts.push(local, encoded, data);
    directory.push(central, encoded);
    offset += local.length + encoded.length + data.length;
  }
  const size = directory.reduce((sum, part) => sum + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(size, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, ...directory, end]);
}

module.exports = { openZip, writeZip, NOT_A_PACKAGE };
