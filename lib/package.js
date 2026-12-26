'use strict';

// An Anki package (.apkg, .colpkg): a ZIP with one database, a list of media names and the media, numbered.
// New ones compress the database, the list and each file with zstd; older ones keep them as they are.
const { openZip, NOT_A_PACKAGE } = require('./zip');
const { fields } = require('./protobuf');

/** { database, compressed, media: Map(name -> () => bytes) } */
function openPackage(bytes, options) {
  const zip = openZip(bytes, options);
  // A new package also holds a small collection.anki2 that only says "update Anki", so the newest one present wins.
  const compressed = zip.has('collection.anki21b');
  const name = ['collection.anki21b', 'collection.anki21', 'collection.anki2'].find(zip.has);
  if (!name) throw new Error(NOT_A_PACKAGE);
  const database = compressed ? zip.unzstd(zip.read(name)) : zip.read(name);

  const media = new Map();
  const list = zip.read('media');
  if (list?.length && compressed) {
    // One entry per file, in order: field 1 of the list, whose own field 1 is the name.
    fields(zip.unzstd(list)).filter((f) => f.number === 1).forEach((entry, index) => {
      const label = fields(entry.value).find((f) => f.number === 1);
      if (label) media.set(label.value.toString('utf8').normalize('NFC'), () => unpacked(zip, String(index), true));
    });
  } else if (list?.length) {
    let names = null;
    try { names = JSON.parse(list.toString('utf8')); } catch { throw new Error(NOT_A_PACKAGE); }
    for (const [index, label] of Object.entries(names || {})) media.set(String(label).normalize('NFC'), () => unpacked(zip, index, false));
  }
  return { database, media };
}

function unpacked(zip, index, compressed) {
  const data = zip.read(index);
  return data && compressed ? zip.unzstd(data) : data;
}

module.exports = { openPackage };
