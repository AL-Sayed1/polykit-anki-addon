'use strict';

// The database in an Anki package, read from memory. Both layouts give the same result:
// { decks: Map(id -> name), noteTypes: Map(id -> { cloze, occlusion, fields, templates }), notes: Map, cards, day0 }
const { fields } = require('./protobuf');

const SEPARATOR = '\x1f';
const UNREADABLE = 'The database in this Anki package cannot be read. Export the deck from Anki again.';

function openDatabase(bytes) {
  const { DatabaseSync } = require('node:sqlite');
  const copy = Buffer.from(bytes);
  // New packages are marked for write-ahead logging, which a database in memory cannot use. This is our own copy.
  if (copy[18] === 2) copy.fill(1, 18, 20);
  const db = new DatabaseSync(':memory:', { allowExtension: false, defensive: false });
  try {
    db.deserialize(copy);
    // Names in new packages sort in a way only Anki knows, and SQLite refuses to read such tables. Our copy forgets that
    // order, together with the indexes that were built with it.
    db.exec(`PRAGMA trusted_schema = OFF; PRAGMA writable_schema = ON;
      DELETE FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL;
      UPDATE sqlite_master SET sql = replace(sql, 'COLLATE unicase', '') WHERE type = 'table';
      PRAGMA writable_schema = RESET; PRAGMA query_only = ON;`);
    if (!db.prepare('SELECT count(*) AS n FROM col').get().n) throw new Error('empty');
    return db;
  } catch {
    db.close();
    throw new Error(UNREADABLE);
  }
}

const text = (value) => Buffer.from(value || []).toString('utf8');
const part = (blob, number) => fields(blob).find((f) => f.number === number)?.value;

/** Anki 2.1.28 and later: tables with small protobuf settings. */
function newLayout(db) {
  const decks = new Map(db.prepare('SELECT id, name FROM decks').all().map((d) => [d.id, d.name.split(SEPARATOR).join('::')]));
  const noteTypes = new Map();
  for (const t of db.prepare('SELECT id, config FROM notetypes').all()) {
    noteTypes.set(t.id, { cloze: part(t.config, 1) === 1, fields: [], templates: [] });
  }
  for (const f of db.prepare('SELECT ntid, ord, name FROM fields').all()) {
    const type = noteTypes.get(f.ntid);
    if (type) type.fields[f.ord] = f.name;
  }
  for (const t of db.prepare('SELECT ntid, ord, config FROM templates').all()) {
    const type = noteTypes.get(t.ntid);
    if (type) type.templates[t.ord] = { front: text(part(t.config, 1)), back: text(part(t.config, 2)) };
  }
  return { decks, noteTypes };
}

/** Before that: two JSON texts in the one row of `col`. */
function oldLayout(col) {
  const decks = new Map(Object.values(JSON.parse(col.decks)).map((d) => [Number(d.id), String(d.name)]));
  const noteTypes = new Map(Object.values(JSON.parse(col.models)).map((m) => [Number(m.id), {
    cloze: m.type === 1,
    fields: [...m.flds].sort((a, b) => a.ord - b.ord).map((f) => f.name),
    templates: [...m.tmpls].sort((a, b) => a.ord - b.ord).map((t) => ({ front: t.qfmt, back: t.afmt })),
  }]));
  return { decks, noteTypes };
}

function readCollection(bytes) {
  const db = openDatabase(bytes);
  try {
    const col = db.prepare('SELECT crt, models, decks FROM col').get();
    const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((t) => t.name));
    const { decks, noteTypes } = tables.has('notetypes') ? newLayout(db) : oldLayout(col);

    const notes = new Map();
    for (const n of db.prepare('SELECT id, guid, mid, tags, flds FROM notes').iterate()) {
      notes.set(n.id, { id: n.id, guid: n.guid, type: n.mid, tags: n.tags.split(' ').filter(Boolean), values: String(n.flds).split(SEPARATOR) });
    }
    const lastReviews = new Map();
    if (tables.has('revlog')) {
      // Rescheduling by hand is written there too, with no answer (ease 0).
      for (const r of db.prepare('SELECT cid, max(id) AS at FROM revlog WHERE ease > 0 GROUP BY cid').iterate()) lastReviews.set(r.cid, r.at);
    }
    const cards = db.prepare('SELECT id, nid, did, ord, type, queue, due, ivl, reps, lapses, odue, odid, data FROM cards ORDER BY did, due, id').all()
      .map((c) => ({ ...c, deck: c.odid || c.did, lastReview: lastReviews.get(c.id) || 0 }));
    return { decks, noteTypes, notes, cards, day0: col.crt };
  } catch (err) {
    throw new Error(UNREADABLE, { cause: err });
  } finally {
    db.close();
  }
}

module.exports = { readCollection, SEPARATOR };
