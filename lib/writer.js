'use strict';

// Writes decks as an Anki package in the older layout (collection.anki2, media list as JSON), which every Anki opens,
// on phones too. Ids come from PolyKit's own ids, so exporting a deck again updates its cards in Anki.
const { createHash } = require('node:crypto');
const { writeZip } = require('./zip');
const { SEPARATOR } = require('./collection');

const BASIC = 1700000000001;
const CLOZE = 1700000000002;
const CSS = '.card { font-family: arial; font-size: 20px; text-align: center; color: black; background-color: white; }\n.cloze { font-weight: bold; color: blue; }\n.nightMode .cloze { color: lightblue; }';

const sha1 = (value) => createHash('sha1').update(value).digest('hex');
/** A stable id in the range Anki uses (milliseconds since 1970). */
const idFrom = (value) => 1300000000000 + (parseInt(sha1(value).slice(0, 12), 16) % 390000000000);

const SCHEMA = `
CREATE TABLE col (id integer PRIMARY KEY, crt integer NOT NULL, mod integer NOT NULL, scm integer NOT NULL, ver integer NOT NULL, dty integer NOT NULL, usn integer NOT NULL, ls integer NOT NULL, conf text NOT NULL, models text NOT NULL, decks text NOT NULL, dconf text NOT NULL, tags text NOT NULL);
CREATE TABLE notes (id integer PRIMARY KEY, guid text NOT NULL, mid integer NOT NULL, mod integer NOT NULL, usn integer NOT NULL, tags text NOT NULL, flds text NOT NULL, sfld integer NOT NULL, csum integer NOT NULL, flags integer NOT NULL, data text NOT NULL);
CREATE TABLE cards (id integer PRIMARY KEY, nid integer NOT NULL, did integer NOT NULL, ord integer NOT NULL, mod integer NOT NULL, usn integer NOT NULL, type integer NOT NULL, queue integer NOT NULL, due integer NOT NULL, ivl integer NOT NULL, factor integer NOT NULL, reps integer NOT NULL, lapses integer NOT NULL, left integer NOT NULL, odue integer NOT NULL, odid integer NOT NULL, flags integer NOT NULL, data text NOT NULL);
CREATE TABLE revlog (id integer PRIMARY KEY, cid integer NOT NULL, usn integer NOT NULL, ease integer NOT NULL, ivl integer NOT NULL, lastIvl integer NOT NULL, factor integer NOT NULL, time integer NOT NULL, type integer NOT NULL);
CREATE TABLE graves (usn integer NOT NULL, oid integer NOT NULL, type integer NOT NULL);
CREATE INDEX ix_notes_usn ON notes (usn);
CREATE INDEX ix_cards_usn ON cards (usn);
CREATE INDEX ix_revlog_usn ON revlog (usn);
CREATE INDEX ix_cards_nid ON cards (nid);
CREATE INDEX ix_cards_sched ON cards (did, queue, due);
CREATE INDEX ix_revlog_cid ON revlog (cid);
CREATE INDEX ix_notes_csum ON notes (csum);`;

const field = (name, ord) => ({ name, ord, sticky: false, rtl: false, font: 'Arial', size: 20, media: [] });
function noteType(id, name, cloze, template) {
  return {
    id, name, type: cloze ? 1 : 0, mod: 1700000000, usn: -1, sortf: 0, did: 1, vers: [], tags: [], css: CSS,
    latexPre: '\\documentclass[12pt]{article}\n\\special{papersize=3in,5in}\n\\usepackage[utf8]{inputenc}\n\\usepackage{amssymb,amsmath}\n\\pagestyle{empty}\n\\setlength{\\parindent}{0in}\n\\begin{document}\n',
    latexPost: '\\end{document}',
    flds: (cloze ? ['Text', 'Extra'] : ['Front', 'Back']).map(field),
    tmpls: [{ name: 'Card 1', ord: 0, did: null, bqfmt: '', bafmt: '', ...template }],
    ...(cloze ? {} : { req: [[0, 'any', [0]]] }),
  };
}
const NOTE_TYPES = {
  [BASIC]: noteType(BASIC, 'PolyKit Basic', false, { qfmt: '{{Front}}', afmt: '{{FrontSide}}\n\n<hr id=answer>\n\n{{Back}}' }),
  [CLOZE]: noteType(CLOZE, 'PolyKit Cloze', true, { qfmt: '{{cloze:Text}}', afmt: '{{cloze:Text}}<br>\n{{Extra}}' }),
};
const deckEntry = (id, name) => ({ id, name, mod: 1700000000, usn: -1, desc: '', dyn: 0, conf: 1, collapsed: false, browserCollapsed: false, extendNew: 0, extendRev: 0, newToday: [0, 0], revToday: [0, 0], lrnToday: [0, 0], timeToday: [0, 0] });
const OPTIONS = {
  1: {
    id: 1, name: 'Default', mod: 0, usn: 0, maxTaken: 60, autoplay: true, timer: 0, replayq: true, dyn: false,
    new: { bury: false, delays: [1, 10], initialFactor: 2500, ints: [1, 4, 0], order: 1, perDay: 20 },
    rev: { bury: false, ease4: 1.3, ivlFct: 1, maxIvl: 36500, perDay: 200, hardFactor: 1.2 },
    lapse: { delays: [10], leechAction: 1, leechFails: 8, minInt: 1, mult: 0 },
  },
};

const escape = (value) => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** Plain text as Anki HTML; $…$ becomes the maths Anki draws. */
const html = (value) => escape(value)
  .replace(/\$\$([^$]+)\$\$/g, (_, x) => `\\[${x}\\]`)
  .replace(/\$([^\s$](?:[^$\n]*[^\s$])?)\$(?!\d)/g, (_, x) => `\\(${x}\\)`)
  .replace(/\n/g, '<br>');
/** Text inside a deletion may not close it, and "::" would start a hint. */
const inGap = (value) => html(value).replace(/\}(?=\})/g, '} ').replace(/\}$/, '} ').replace(/::/g, ':&#58;');
const letter = (i) => (i < 26 ? String.fromCharCode(65 + i) : String(i + 1));
const joined = (parts) => parts.filter(Boolean).join('<br><br>');
const lines = (list) => list.join('<br>');

/** What a question shows and what its answer is, beyond the prompt. Null when Anki cannot ask it. */
function sides(card) {
  const options = card.options || [];
  switch (card.type) {
    case 'mcq':
      return { show: lines(options.map((o, i) => `${letter(i)}. ${html(o)}`)), answer: lines((card.correctIndices || []).map((i) => `${letter(i)}. ${html(options[i])}`)) || html(card.answerText) };
    case 'truefalse':
      return { show: 'True or false?', answer: html(card.answerText) };
    case 'match': {
      const pairs = card.pairs || [];
      const right = [...new Set([...pairs.map((p) => p.match), ...options])].sort((a, b) => a.localeCompare(b));
      return { show: joined([lines(pairs.map((p) => html(p.prompt))), lines(right.map((r) => `• ${html(r)}`))]), answer: lines(pairs.map((p) => `${html(p.prompt)} → ${html(p.match)}`)) };
    }
    case 'ordering': {
      const items = card.items || [];
      if (!items.length || card.answerKnown === false) return null;
      return { show: `Put these in order:<br>${lines([...items].sort((a, b) => a.localeCompare(b)).map((item) => `• ${html(item)}`))}`, answer: lines(items.map((item, i) => `${i + 1}. ${html(item)}`)) };
    }
    case 'gapselect':
    case 'ddwtos': {
      const text = html(card.template).replace(/\{\{(\d+)\}\}/g, '[$1]');
      return { show: joined([text, lines((card.choices || []).map((c) => `• ${html(c.text)}`))]), answer: lines((card.gaps || []).map((g) => `[${g.index}] ${html(g.answer)}`)), ownPrompt: true };
    }
    case 'ddimageortext':
    case 'ddmarker':
      return { show: lines([...(card.dragItems || []).map((d) => d.text), ...(card.markers || []).map((m) => m.label)].filter(Boolean).map((t) => `• ${html(t)}`)), answer: html(card.answerText) };
    case 'numerical':
      return { show: '', answer: html(card.answerText || `${card.numericAnswer ?? ''}${card.unit ? ` ${card.unit}` : ''}`) };
    case 'calculated':
      return null; // its numbers change every time, which Anki has no way to do
    default:
      // Flashcards, essays, short answers. An addon's own type only when it has a written answer.
      if (String(card.type).includes(':') && !card.answerText) return null;
      return { show: '', answer: html(card.answerText || (card.acceptedAnswers || []).join(', ')) };
  }
}

/** { type, fields } of the note for a card, or null when it is left out. picture(ref) gives an <img> or ''. */
function noteFor(card, picture) {
  const front = picture(card.promptImage);
  const back = picture(card.answerImage);
  if (card.type === 'cloze' && card.template && (card.blanks || []).some((b) => b.answer)) {
    const answers = new Map((card.blanks || []).map((b) => [Number(b.index), b.answer]));
    const text = html(card.template).replace(/\{\{(\d+)\}\}/g, (_, i) => (answers.get(Number(i)) ? `{{c1::${inGap(answers.get(Number(i)))}}}` : '[…]'));
    const bare = (value) => String(value || '').replace(/\{\{\d+\}\}|\[_+\]|\[Blank \d+\]/g, '').replace(/\s+/g, ' ').trim();
    const heading = card.prompt && bare(card.prompt) !== bare(card.template) ? html(card.prompt) : '';
    return { type: CLOZE, fields: [joined([heading, text, front]), joined([html(card.explanation), back])] };
  }
  const s = sides(card);
  if (!s || (!s.answer && !back && !card.explanation)) return null;
  return {
    type: BASIC,
    fields: [
      joined([s.ownPrompt && !card.prompt ? '' : html(card.prompt), front, picture(card.backgroundImage), s.show]),
      joined([s.answer, back, html(card.explanation)]),
    ],
  };
}

/**
 * decks: [{ id, title, name?, tags?, cards }]; pictures: { ref: { name, bytes } }.
 * Gives { bytes, exported, leftOut }.
 */
function writePackage({ decks, pictures = {}, now = Date.now() }) {
  const { DatabaseSync } = require('node:sqlite');
  const used = new Map();
  const picture = (ref) => {
    if (!ref || !pictures[ref]) return '';
    used.set(ref, pictures[ref]);
    return `<img src="${escape(pictures[ref].name)}">`;
  };
  const seconds = Math.floor(now / 1000);
  const deckEntries = { 1: deckEntry(1, 'Default') };
  const db = new DatabaseSync(':memory:');
  let exported = 0;
  let leftOut = 0;
  try {
    db.exec(SCHEMA);
    const addNote = db.prepare("INSERT OR IGNORE INTO notes VALUES (?, ?, ?, ?, -1, ?, ?, ?, ?, 0, '')");
    const addCard = db.prepare("INSERT OR IGNORE INTO cards VALUES (?, ?, ?, 0, ?, -1, 0, 0, ?, 0, 0, 0, 0, 0, 0, 0, 0, '{}')");
    db.exec('BEGIN');
    for (const deck of decks) {
      const deckId = idFrom(`deck:${deck.id}`);
      deckEntries[deckId] = deckEntry(deckId, String(deck.name || deck.title || 'PolyKit').replace(/["\x1f]/g, ' '));
      for (const card of deck.cards) {
        const note = noteFor(card, picture);
        if (!note) { leftOut += 1; continue; }
        const noteId = idFrom(`note:${card.id}`);
        const sort = note.fields[0].replace(/<[^>]*>/g, '');
        const tags = [...new Set([...(deck.tags || []), ...(card.tags || [])].map((t) => String(t).trim().replace(/\s+/g, '_')).filter(Boolean))];
        addNote.run(noteId, `polykit-${card.id}`, note.type, seconds, tags.length ? ` ${tags.join(' ')} ` : '', note.fields.map((f) => f.replaceAll(SEPARATOR, ' ')).join(SEPARATOR), sort, parseInt(sha1(sort).slice(0, 8), 16));
        exported += 1;
        addCard.run(idFrom(`card:${card.id}`), noteId, deckId, seconds, exported);
      }
    }
    const conf = { activeDecks: [1], curDeck: 1, newSpread: 0, collapseTime: 1200, timeLim: 0, estTimes: true, dueCounts: true, curModel: BASIC, nextPos: exported + 1, sortType: 'noteFld', sortBackwards: false, addToCur: true, schedVer: 2 };
    db.prepare("INSERT INTO col VALUES (1, ?, ?, ?, 11, 0, 0, 0, ?, ?, ?, ?, '{}')")
      .run(seconds - (seconds % 86400), now, now, JSON.stringify(conf), JSON.stringify(NOTE_TYPES), JSON.stringify(deckEntries), JSON.stringify(OPTIONS));
    db.exec('COMMIT');
    const list = [...used.values()];
    return {
      bytes: new Uint8Array(writeZip([
        { name: 'collection.anki2', data: Buffer.from(db.serialize()) },
        { name: 'media', data: Buffer.from(JSON.stringify(Object.fromEntries(list.map((p, i) => [i, p.name])))) },
        ...list.map((p, i) => ({ name: String(i), data: Buffer.from(p.bytes) })),
      ])),
      exported,
      leftOut,
    };
  } finally {
    db.close();
  }
}

module.exports = { writePackage, noteFor };
