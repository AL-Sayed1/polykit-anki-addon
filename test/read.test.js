'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { DatabaseSync } = require('node:sqlite');
const { openPackage } = require('../lib/package');
const { readCollection } = require('../lib/collection');
const { makeCards, progress } = require('../lib/cards');
const { render, parseClozes } = require('../lib/templates');
const { toText } = require('../lib/text');
const { writeZip, openZip } = require('../lib/zip');

const file = (name) => fs.readFileSync(path.join(__dirname, 'files', name));
function read(bytes) {
  const { database, media } = openPackage(bytes);
  return { ...makeCards(readCollection(database), { hasPicture: (n) => media.has(n) }), media };
}
const find = (made, prompt) => made.decks.flatMap((d) => d.cards).find((c) => c.prompt === prompt);

for (const name of ['new.apkg', 'older.apkg', 'new.colpkg', 'older.colpkg']) {
  test(`${name}, written by Anki itself, has every deck, card, picture and review`, () => {
    const made = read(file(name));
    assert.deepStrictEqual(made.decks.map((d) => [d.title, d.cards.length]), [['Biology', 2], ['Biology · Cells & tissue', 5], ['Languages', 7]]);
    assert.strictEqual(made.counts.withProgress, 8);
    assert.strictEqual(made.counts.sound, 1);

    const heart = find(made, 'What does the heart do?');
    assert.strictEqual(heart.answerText, 'Pumps blood\naround the body & back');
    assert.deepStrictEqual([...heart.tags].sort(), ['exam::week1', 'organs']);
    assert.strictEqual(heart.fsrs.state, 2);
    assert.ok(Math.abs(heart.fsrs.stability - 8.2956) < 1e-6);
    assert.ok(Date.parse(heart.fsrs.due) > Date.parse(heart.fsrs.last_review) + 5 * 86400000);

    const picture = find(made, 'What does this picture show?');
    assert.deepStrictEqual([picture.promptImage, picture.answerImage], ['red square.png', 'blue.png']);
    assert.strictEqual(made.media.get('grün.png')().subarray(1, 4).toString(), 'PNG');

    const gaps = made.decks[1].cards.filter((c) => c.type === 'cloze').sort((a, b) => a.key.localeCompare(b.key));
    assert.strictEqual(gaps[0].template, 'The {{1}} (which part?) is found in plants, and {{2}} is in it.');
    assert.deepStrictEqual(gaps[0].blanks.map((b) => b.answer), ['cell wall', 'cellulose']);
    assert.strictEqual(gaps[1].template, 'The cell wall is found in {{1}}, and cellulose is in it.');
    assert.strictEqual(gaps[1].explanation, 'Fungi have one too.');

    assert.strictEqual(find(made, 'Area of a circle?').answerText, '$A = \\pi r^2$ and $x^2$', 'formulas stay, the script does not');
    assert.strictEqual(find(made, 'Haus').explanation, 'Hint: you live in it');
    assert.strictEqual(find(made, 'Baum').answerText, 'tree\nno example');
    assert.strictEqual(find(made, 'house').answerText, 'Haus');
  });
}

test('templates: sections, special fields and unknown filters', () => {
  const values = { Front: 'A', Empty: '<br>&nbsp;', Kanji: ' 漢字[かんじ]' };
  const r = (t, extra = {}) => render(t, { values, special: { Tags: 'x y' }, ...extra });
  assert.strictEqual(r('{{#Front}}yes{{#Empty}}no{{/Empty}}{{^Empty}}!{{/Empty}}{{/Front}}{{^Front}}no{{/Front}}'), 'yes!');
  assert.strictEqual(r('{{Nope}}{{odd filter:Front}} {{Tags}}<!-- {{Front}} -->'), 'A x y');
  assert.strictEqual(r('{{kana:Kanji}}|{{kanji:Kanji}}|{{furigana:Kanji}}'), 'かんじ|漢字|漢字(かんじ)');
  assert.strictEqual(r('{{type:Front}}'), '');
  assert.strictEqual(r('{{type:Front}}', { back: true }), 'A');
  assert.strictEqual(r('{{tts en_US:Front}}'), '');
});

test('gaps inside gaps, and a formula with braces', () => {
  const tree = parseClozes('a {{c1::b {{c2::c::why}} d}} e');
  assert.deepStrictEqual(tree[1].numbers, [1]);
  assert.strictEqual(tree[1].parts[1].hint, 'why');
  assert.strictEqual(tree[1].parts[2], ' d');
  assert.deepStrictEqual(parseClozes('no gaps }} here').join(''), 'no gaps }} here');
});

test('HTML becomes text, and nothing in it survives as code', () => {
  assert.strictEqual(toText('<div>one</div><div>two<br></div><p>three</p>').text, 'one\ntwo\nthree');
  assert.strictEqual(toText('H<sub>2</sub>O, 10<sup>-3</sup>, 2<sup>k/2</sup>').text, 'H₂O, 10⁻³, 2^(k/2)');
  assert.strictEqual(toText('5 < 6 &lt;b&gt; &amp;amp; &alpha;&#8364;&#x1F600;').text, '5 < 6 <b> &amp; α€😀');
  assert.strictEqual(toText('a<script>alert(1)</script>b<style>x</style><img src=x onerror="alert(1)">').text, 'ab');
  assert.strictEqual(toText('left<script>never closed').text, 'left');
  assert.strictEqual(toText('<pre>if x:\n    go()</pre>').text, 'if x:\n    go()');
  assert.deepStrictEqual(toText('<img src="https://example.com/a.png"><img src="a&amp;b.png"><img src=\'c%20d.png\'>').pictures, [null, 'a&b.png', 'c d.png']);
  assert.strictEqual(toText('[sound:a.mp3]').sounds, 1);
  assert.strictEqual(toText('\\(x\\) and \\[y\\]').text, '$x$ and $$y$$');
});

test('a very long field with unclosed tags stays quick', () => {
  const started = Date.now();
  toText('<script'.repeat(50000) + '<sup>'.repeat(50000) + '\\('.repeat(20000));
  assert.ok(Date.now() - started < 2000, `${Date.now() - started} ms`);
});

test('a package that names files outside itself, is damaged or is something else is refused', () => {
  assert.throws(() => openPackage(writeZip([{ name: '../collection.anki2', data: Buffer.from('x') }])), /outside itself/);
  assert.throws(() => openPackage(writeZip([{ name: 'a\\..\\..\\b', data: Buffer.from('x') }])), /outside itself/);
  assert.throws(() => openPackage(Buffer.from('not a zip at all, just some text')), /not an Anki package/);
  assert.throws(() => openPackage(writeZip([{ name: 'notes.txt', data: Buffer.from('x') }])), /not an Anki package/);
  assert.throws(() => openPackage(file('new.apkg').subarray(0, 30000)), /not an Anki package/);
  const damaged = Buffer.concat([Buffer.from('SQLite format 3\0'), Buffer.alloc(8000, 7)]);
  assert.throws(() => readCollection(openPackage(writeZip([{ name: 'collection.anki2', data: damaged }])).database), /cannot be read/);
});

test('a file that unpacks to far more than it says is stopped', () => {
  const data = zlib.zstdCompressSync(Buffer.alloc(4 * 1024 * 1024));
  const bomb = writeZip([{ name: 'collection.anki21b', data }]);
  assert.throws(() => openPackage(bomb, { limit: 1024 * 1024 }), /more than 1 GB/);
  assert.strictEqual(openZip(bomb).unzstd(data).length, 4 * 1024 * 1024);
});

/** An older package with the notes a test needs. */
function handmade({ type = 0, notes, front = '{{Front}}', back = '{{FrontSide}}<hr id=answer>{{Back}}', card = () => ({}) }) {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE col (crt, models, decks); CREATE TABLE notes (id INTEGER PRIMARY KEY, guid, mid, tags, flds); CREATE TABLE cards (id INTEGER PRIMARY KEY, nid, did, ord, type, queue, due, ivl, reps, lapses, odue, odid, data);');
  const models = { 5: { id: 5, type, flds: [{ name: 'Front', ord: 0 }, { name: 'Back', ord: 1 }], tmpls: [{ ord: 0, qfmt: front, afmt: back }] } };
  db.prepare('INSERT INTO col VALUES (?, ?, ?)').run(1700000000, JSON.stringify(models), JSON.stringify({ 9: { id: 9, name: 'Home' }, 10: { id: 10, name: 'Cram' } }));
  notes.forEach((fields, i) => {
    const c = { did: 9, ord: 0, type: 0, queue: 0, due: i, ivl: 0, reps: 0, lapses: 0, odue: 0, odid: 0, data: '{}', ...card(i) };
    db.prepare('INSERT INTO notes VALUES (?, ?, 5, ?, ?)').run(i + 1, `g${i}`, '', fields.join('\x1f'));
    db.prepare('INSERT INTO cards VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(i + 1, i + 1, c.did, c.ord, c.type, c.queue, c.due, c.ivl, c.reps, c.lapses, c.odue, c.odid, c.data);
  });
  const bytes = Buffer.from(db.serialize());
  db.close();
  return writeZip([{ name: 'collection.anki2', data: bytes }, { name: 'media', data: Buffer.from('{"0":"here.png"}') }, { name: '0', data: Buffer.from('x') }]);
}

test('what cannot be shown is counted, and the rest of the card still comes', () => {
  const made = read(handmade({ notes: [
    ['<img src="gone.png">Name it', 'x'],
    ['<img src="here.png"><img src="here.png">', 'same'],
    ['[sound:a.mp3]', 'heard'],
    ['', 'nothing in front'],
    ['drawing', '<img src="here.png"><img src="b.tiff">'],
  ] }));
  assert.strictEqual(made.counts.cards, 3);
  assert.strictEqual(made.counts.missingPictures, 2);
  assert.strictEqual(made.counts.onlySound, 1);
  assert.strictEqual(made.counts.empty, 1);
  assert.strictEqual(made.counts.extraPictures, 0);
  assert.deepStrictEqual(made.pictures, ['here.png']);
});

test('a long gap or a formula is a flashcard, and image occlusion is left out', () => {
  const long = 'the powerhouse of the cell, as every school book says';
  const made = read(handmade({ type: 1, front: '{{cloze:Front}}', back: '{{cloze:Front}}<br>{{Back}}', notes: [
    [`It is {{c1::${long}}}.`, 'More'],
    ['Area {{c1::\\(\\pi r^2\\)}}', ''],
    ['{{c1::image-occlusion:rect:left=.1}}', ''],
    ['no gap any more', ''],
  ] }));
  const [first, second] = made.decks[0].cards;
  assert.deepStrictEqual([first.type, first.prompt, first.answerText, first.explanation], ['flashcard', 'It is […].', long, 'More']);
  assert.deepStrictEqual([second.type, second.answerText], ['flashcard', '$\\pi r^2$']);
  assert.strictEqual(made.counts.occlusion, 1);
  assert.strictEqual(made.counts.empty, 1);
});

test('progress: learning cards, filtered decks, old reviews without FSRS and odd values', () => {
  const now = Date.UTC(2026, 11, 26);
  const memory = '{"s":12.5,"d":6.1}';
  const base = { type: 2, reps: 4, lapses: 1, ivl: 10, due: 1100, odue: 0, data: memory, lastReview: 0 };
  const review = progress(base, 1700000000, now);
  assert.strictEqual(review.due, new Date((1700000000 + 1100 * 86400) * 1000).toISOString());
  assert.strictEqual(review.last_review, new Date((1700000000 + 1090 * 86400) * 1000).toISOString());
  assert.strictEqual(progress({ ...base, due: -5, odue: 1100 }, 1700000000, now).due, review.due, 'a card in a filtered deck keeps its real date');
  assert.strictEqual(progress({ ...base, type: 1, due: now / 1000 + 600 }, 1700000000, now).due, new Date(now + 600000).toISOString());
  assert.strictEqual(progress({ ...base, data: '' }, 1700000000, now), null);
  assert.strictEqual(progress({ ...base, type: 0, reps: 0 }, 1700000000, now), undefined);
  const odd = progress({ ...base, due: 5000, ivl: 1, lapses: 9, data: '{"s":1e9,"d":44}' }, 1700000000, now);
  assert.deepStrictEqual([odd.stability, odd.difficulty, odd.lapses, odd.last_review], [36500, 10, 4, new Date(now).toISOString()]);

  const made = read(handmade({ notes: [['a', 'b']], card: () => ({ did: 10, odid: 9, type: 2, reps: 2, due: 3, data: '{}' }) }));
  assert.strictEqual(made.decks[0].title, 'Home');
  assert.strictEqual(made.counts.noProgress, 1);
});
