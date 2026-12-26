'use strict';

// The addon inside PolyKit's own test harness: menu entries in, decks and files out.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const HARNESS = process.env.PKADDON_HARNESS || path.join(__dirname, '../../polykit/ai-skill/skills/polykit-addon/scripts/lib/harness.js');
const skip = fs.existsSync(HARNESS) ? false : 'needs PolyKit beside this folder, or pkaddon test';
const file = (name) => ({ name, path: name, bytes: new Uint8Array(fs.readFileSync(path.join(__dirname, 'files', name))) });

async function withAddon(run) {
  const { loadAddon } = require(HARNESS);
  const h = await loadAddon(path.join(__dirname, '..'));
  h.deckList.length = 0; // the harness starts with two sample decks
  try {
    await run(h, (...names) => h.main.importers.get('package').run({ files: names.map(file), target: { notebookId: null } }));
    assert.deepStrictEqual(h.problems.filter((p) => p.level === 'error'), []);
  } finally {
    await h.close();
  }
}

test('an Anki file becomes decks, with progress, pictures and a plain message', { skip }, () => withAddon(async (h, importFiles) => {
  const res = await importFiles('new.apkg');
  assert.strictEqual(res.success, true, res.message);
  assert.strictEqual(res.message, 'Imported 14 cards into 3 decks with 3 pictures. Left out: sound on 1 card.');
  assert.deepStrictEqual(h.deckList.map((d) => d.title), ['Biology', 'Biology · Cells & tissue', 'Languages']);
  const cards = h.deckList.flatMap((d) => d.cards);
  assert.strictEqual(cards.filter((c) => c.fsrs).length, 8);
  const picture = cards.find((c) => c.prompt === 'What does this picture show?');
  assert.ok(picture.promptImage && picture.answerImage && picture.promptImage !== picture.answerImage);
  assert.ok(picture.ext.anki.note);
}));

test('the same file again adds nothing, and a deck of the person\'s own with that name is left alone', { skip }, () => withAddon(async (h, importFiles) => {
  h.deckList.push({ id: 'mine', title: 'Biology', courseCode: 'GENERAL', tags: [], cards: [], ext: {} });
  await importFiles('new.apkg');
  assert.strictEqual(h.deckList.find((d) => d.id === 'mine').cards.length, 0);
  const again = await importFiles('older.apkg');
  assert.strictEqual(again.message, 'Nothing new: all 14 cards are already here. Left out: sound on 1 card.');
  assert.strictEqual(h.deckList.length, 4);

  const biology = h.deckList.find((d) => d.title === 'Biology' && d.id !== 'mine');
  biology.cards.pop();
  const third = await importFiles('new.apkg');
  assert.match(third.message, /^Imported 1 card into 1 deck with 3 pictures\. 13 cards were already here\./);
}));

test('a file that is not from Anki says so', { skip }, () => withAddon(async (h) => {
  const res = await h.main.importers.get('package').run({ files: [{ name: 'x.apkg', path: 'x.apkg', bytes: new Uint8Array(50) }], target: {} });
  assert.deepStrictEqual(res, { success: false, message: 'This file is not an Anki package, or it is damaged.' });
}));

test('exporting an imported deck and importing it again gives the same cards', { skip }, () => withAddon(async (h, importFiles) => {
  await importFiles('new.apkg');
  const made = await h.main.exporters.get('package').run({ ids: h.deckList.map((d) => d.id) });
  assert.strictEqual(made.name, 'PolyKit decks.apkg');
  assert.strictEqual(made.message, '');
  const { openPackage } = require('../lib/package');
  const { readCollection } = require('../lib/collection');
  const { makeCards } = require('../lib/cards');
  const { database, media } = openPackage(made.bytes);
  const back = makeCards(readCollection(database), { hasPicture: (n) => media.has(n) });
  assert.deepStrictEqual(back.decks.map((d) => d.name), ['Biology', 'Biology::Cells & tissue', 'Languages']);
  assert.strictEqual(media.size, 3);
  // A hint has no place of its own in Anki's plain cards, so it goes under the answer.
  const plain = (cards) => cards.filter((c) => c.type === 'flashcard' && c.prompt !== 'Haus').map((c) => `${c.prompt} = ${c.answerText}`).sort();
  assert.deepStrictEqual(plain(back.decks.flatMap((d) => d.cards)), plain(h.deckList.flatMap((d) => d.cards)));
}));
