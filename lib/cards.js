'use strict';

// Turns a read collection into PolyKit decks. Pictures are still names here; main.js stores them.
const { render, clozeSlots, SLOT_RE } = require('./templates');
const { toText } = require('./text');

const DAY = 86400;
const PICTURE = /\.(png|jpe?g|gif|webp|svg)$/i;
// Longer blanks, and formulas, are for thinking about, not for typing.
const MAX_TYPED = 40;

/** Anki's own review progress, when the file has FSRS values for the card. */
function progress(card, day0, now) {
  if (!card.type || !card.reps) return undefined;
  let saved = null;
  try { saved = JSON.parse(card.data || '{}'); } catch { /* no values */ }
  if (!(saved?.s > 0) || !(saved?.d > 0)) return null;
  const waiting = card.odue || card.due;
  // Learning steps within a day are due at a time; everything else on a day counted from the collection's first.
  const due = waiting > 1e9 ? waiting : day0 + waiting * DAY;
  const nowSeconds = Math.floor(now / 1000);
  const last = Math.min(nowSeconds, Math.floor(saved.lrt || card.lastReview / 1000 || due - card.ivl * DAY));
  const iso = (seconds) => new Date(seconds * 1000).toISOString();
  return {
    state: Math.min(3, card.type),
    due: iso(Math.max(last, due)),
    last_review: iso(last),
    stability: Math.min(36500, Math.max(0.001, saved.s)),
    difficulty: Math.min(10, Math.max(1, saved.d)),
    reps: card.reps,
    lapses: Math.min(card.lapses, card.reps),
  };
}

const answerPart = (html) => {
  const line = /<hr[^>]*\bid\s*=\s*["']?answer\b[^>]*>/i.exec(html);
  return line ? html.slice(line.index + line[0].length) : html;
};
const blankText = (slot) => `[${slot.hintText || '…'}]`;

function makeCards(collection, { now = Date.now(), hasPicture = () => true } = {}) {
  const decks = new Map();
  const counts = { cards: 0, sound: 0, onlySound: 0, occlusion: 0, empty: 0, extraPictures: 0, missingPictures: 0, noProgress: 0, withProgress: 0 };
  const names = new Set();

  /** The first picture a side can show. The others are counted. */
  function choose(pictures) {
    let chosen = '';
    for (const name of pictures) {
      if (!name || !PICTURE.test(name) || !hasPicture(name)) counts.missingPictures += 1;
      else if (!chosen) chosen = name;
      else if (name !== chosen) counts.extraPictures += 1;
    }
    if (chosen) names.add(chosen);
    return chosen;
  }

  for (const card of collection.cards) {
    const note = collection.notes.get(card.nid);
    const type = note && collection.noteTypes.get(note.type);
    const template = type?.templates[type.cloze ? 0 : card.ord];
    if (!template) { counts.empty += 1; continue; }
    if (type.cloze && /\{\{c\d+::image-occlusion:/.test(note.values.join(' '))) { counts.occlusion += 1; continue; }

    const values = Object.fromEntries(type.fields.map((name, i) => [name, note.values[i] ?? '']));
    const deckName = collection.decks.get(card.deck) || 'Anki';
    const special = { FrontSide: '', Tags: note.tags.join(' '), Deck: deckName, Subdeck: deckName.split('::').at(-1), CardFlag: '' };
    const hints = [];
    const slots = [];
    const number = card.ord + 1;
    const common = { values, special, clozeNumber: number };
    const front = toText(render(template.front, { ...common, onHint: (html) => hints.push(html), cloze: (html) => clozeSlots(html, number, slots) }));
    // On the back of a gap card only what is new counts: the sentence itself is already on the front.
    const back = toText(answerPart(render(template.back, { ...common, back: true, cloze: () => '' })));

    if (front.sounds + back.sounds) counts.sound += 1;
    if (type.cloze && !slots.length) { counts.empty += 1; continue; }
    if (!front.text && !front.pictures.length) {
      if (front.sounds) counts.onlySound += 1;
      else counts.empty += 1;
      continue;
    }

    const promptImage = choose(front.pictures);
    const shownOnFront = new Set(front.pictures);
    const answers = slots.map((s) => {
      const a = toText(s.answer);
      return { text: a.text, pictures: a.pictures, hintText: toText(s.hint).text };
    });
    const answerImage = choose([...answers.flatMap((a) => a.pictures), ...back.pictures].filter((p) => !shownOnFront.has(p)));
    const made = {
      type: 'flashcard',
      prompt: front.text || 'What does this picture show?',
      answerText: back.text,
      key: `${note.guid}:${card.ord}`,
      tags: note.tags,
      promptImage,
      answerImage,
    };
    const hintText = hints.map((h) => toText(h).text).filter(Boolean).join('\n');
    if (hintText) made.explanation = `Hint: ${hintText}`;

    if (slots.length) {
      if (back.text) made.explanation = [made.explanation, back.text].filter(Boolean).join('\n\n');
      const typed = answers.every((a) => a.text && a.text.length <= MAX_TYPED && !/[\n$]/.test(a.text) && !a.pictures.length);
      made.answerText = answers.map((a) => a.text).filter(Boolean).join('\n');
      if (typed) {
        made.type = 'cloze';
        // Two braces with a number are a blank in PolyKit, so a text that has them already is spaced out.
        made.template = front.text.replace(/\{\{(\d+)\}\}/g, '{ {$1} }')
          .replace(SLOT_RE, (_, i) => `{{${i}}}${answers[i - 1].hintText ? ` (${answers[i - 1].hintText})` : ''}`);
        made.prompt = made.template.replace(/\{\{\d+\}\}/g, '[___]');
        made.blanks = answers.map((a, i) => ({ index: i + 1, kind: 'shortanswer', answer: a.text, acceptedAnswers: [a.text] }));
        delete made.answerText;
      } else {
        made.prompt = front.text.replace(SLOT_RE, (_, i) => blankText(answers[i - 1]));
      }
    }

    const fsrs = progress(card, collection.day0, now);
    if (fsrs) { made.fsrs = fsrs; counts.withProgress += 1; } else if (fsrs === null) counts.noProgress += 1;

    if (!decks.has(deckName)) decks.set(deckName, { name: deckName, title: deckName.split('::').join(' · '), tags: new Map(), cards: [] });
    const deck = decks.get(deckName);
    deck.cards.push(made);
    for (const tag of note.tags) deck.tags.set(tag, (deck.tags.get(tag) || 0) + 1);
    counts.cards += 1;
  }

  return {
    counts,
    pictures: [...names],
    decks: [...decks.values()]
      .sort((a, b) => a.name.localeCompare(b.name))
      // A deck shows its most used tags; each card keeps all of its own.
      .map((d) => ({ ...d, tags: [...d.tags].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([tag]) => tag) })),
  };
}

module.exports = { makeCards, progress };
