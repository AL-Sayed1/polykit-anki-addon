'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { writePackage, noteFor } = require('../lib/writer');
const { openPackage } = require('../lib/package');
const { readCollection } = require('../lib/collection');

const none = () => '';
const read = (made) => readCollection(openPackage(made.bytes).database);

test('the same card always has the same ids, so Anki updates it', () => {
  const deck = (answerText) => [{ id: 'd1', title: 'Net', cards: [{ id: 'c1', type: 'flashcard', prompt: 'q', answerText }] }];
  const a = read(writePackage({ decks: deck('one') }));
  const b = read(writePackage({ decks: deck('two'), now: Date.now() + 5000 }));
  assert.deepStrictEqual([...a.notes.keys()], [...b.notes.keys()]);
  assert.deepStrictEqual(a.cards.map((c) => c.id), b.cards.map((c) => c.id));
  assert.strictEqual([...b.notes.values()][0].values[1], 'two');
  assert.ok([...a.notes.keys()].every((id) => id > 1300000000000 && id < 1700000000000));
});

test('every question type is asked in a way Anki can, or left out', () => {
  const ask = (card) => noteFor(card, none)?.fields;
  assert.deepStrictEqual(ask({ type: 'mcq', prompt: 'Pick', options: ['a', '<b>'], correctIndices: [1] }), ['Pick<br><br>A. a<br>B. &lt;b&gt;', 'B. &lt;b&gt;']);
  assert.deepStrictEqual(ask({ type: 'ordering', prompt: 'Sort', items: ['z', 'a'] }), ['Sort<br><br>Put these in order:<br>• a<br>• z', '1. z<br>2. a']);
  assert.deepStrictEqual(ask({ type: 'numerical', prompt: '2+2', numericAnswer: 4, unit: 'm' }), ['2+2', '4 m']);
  assert.deepStrictEqual(ask({ type: 'cloze', prompt: 'Use [___]', template: 'Use {{1}}', blanks: [{ index: 1, answer: 'f{x}' }], explanation: 'why' }), ['Use {{c1::f{x} }}', 'why']);
  assert.deepStrictEqual(ask({ type: 'flashcard', prompt: '$x^2$ costs $5 or $6', answerText: '$$y$$' }), ['\\(x^2\\) costs $5 or $6', '\\[y\\]']);
  for (const card of [{ type: 'calculated', prompt: '{a}' }, { type: 'a:b', prompt: 'x', data: {} }, { type: 'flashcard', prompt: 'no answer' }]) assert.strictEqual(ask(card), undefined);
});

test('tags have no spaces, the course title is the deck, and what is left out is counted', () => {
  const made = writePackage({ decks: [{ id: 'd', title: 'A "B"', tags: ['two words'], cards: [{ id: '1', type: 'flashcard', prompt: 'q', answerText: 'a' }, { id: '2', type: 'calculated', prompt: 'x' }] }] });
  assert.deepStrictEqual([made.exported, made.leftOut], [1, 1]);
  const c = read(made);
  assert.deepStrictEqual([...c.notes.values()][0].tags, ['two_words']);
  assert.ok([...c.decks.values()].includes('A  B '));
});
