'use strict';

// Reads the few protobuf messages new Anki packages hold: field numbers with their bytes or numbers, no schema.

function varint(buf, at) {
  let value = 0;
  let scale = 1;
  for (let i = at; i < buf.length && i < at + 10; i += 1) {
    value += (buf[i] & 0x7f) * scale;
    if (buf[i] < 0x80) return [value, i + 1];
    scale *= 128;
  }
  throw new Error('This Anki package is damaged.');
}

function fields(bytes) {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = [];
  let at = 0;
  while (at < buf.length) {
    let key;
    [key, at] = varint(buf, at);
    const number = Math.floor(key / 8);
    const type = key % 8;
    let value = null;
    if (type === 0) [value, at] = varint(buf, at);
    else if (type === 1) at += 8;
    else if (type === 5) at += 4;
    else if (type === 2) {
      let length;
      [length, at] = varint(buf, at);
      value = buf.subarray(at, at + length);
      at += length;
    } else throw new Error('This Anki package is damaged.');
    if (at > buf.length) throw new Error('This Anki package is damaged.');
    out.push({ number, value });
  }
  return out;
}

module.exports = { fields };
