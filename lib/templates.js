'use strict';

// Anki's card templates: {{Field}}, {{filter:Field}}, {{#Field}}…{{/Field}}, {{^Field}}…{{/Field}}. Gives HTML, which
// text.js turns into text; nothing in a template runs.

const TAG_RE = /\{\{([^{}]*)\}\}/g;
const SLOT = (i) => `\uE000${i}\uE001`;

/** Whether a field counts as filled, as Anki decides it: a picture or a sound is something, an empty line is not. */
const filled = (html) => /<img|<audio|<video|\[sound:/i.test(html) || html.replace(/<[^>]*>|&nbsp;/gi, '').trim() !== '';

const KANA_RE = / ?([^ >]+?)\[(.+?)\]/g;
const FILTERS = {
  text: (html) => html.replace(/<[^>]*>/g, ''),
  furigana: (html) => html.replace(KANA_RE, (whole, base, kana) => (/^sound:/.test(kana) ? whole : `${base}(${kana})`)),
  kanji: (html) => html.replace(KANA_RE, (whole, base, kana) => (/^sound:/.test(kana) ? whole : base)),
  kana: (html) => html.replace(KANA_RE, (whole, _base, kana) => (/^sound:/.test(kana) ? whole : kana)),
};

/**
 * One side as HTML. values: field name -> HTML. special: FrontSide, Tags, Deck and so on.
 * cloze(html): what a {{cloze:Field}} shows. onHint(html): receives {{hint:Field}}. back: this is the answer side.
 */
function render(template, { values, special = {}, cloze = null, clozeNumber = 0, onHint = null, back = false }) {
  const source = String(template || '').replace(/<!--[\s\S]*?-->/g, '');
  const value = (name) => (Object.hasOwn(values, name) ? values[name] : special[name] ?? '');
  const stack = []; // open sections: { name, shown }
  let out = '';
  let last = 0;
  const shown = () => stack.every((s) => s.shown);
  const put = (html) => { if (shown()) out += html; };

  for (const m of source.matchAll(TAG_RE)) {
    put(source.slice(last, m.index));
    last = m.index + m[0].length;
    const inner = m[1].trim();
    if (inner[0] === '#' || inner[0] === '^') {
      const name = inner.slice(1).trim();
      const n = /^c(\d+)$/.exec(name);
      const has = n && !Object.hasOwn(values, name) ? Number(n[1]) === clozeNumber : filled(value(name));
      stack.push({ name, shown: inner[0] === '#' ? has : !has });
    } else if (inner[0] === '/') {
      const name = inner.slice(1).trim();
      if (stack.at(-1)?.name === name) stack.pop();
    } else if (shown()) out += field(inner);
  }
  put(source.slice(last));
  return out;

  function field(inner) {
    const parts = inner.split(':').map((p) => p.trim());
    let html = value(parts.pop());
    for (const filter of parts.reverse()) {
      if (filter === 'cloze' && cloze) html = cloze(html);
      else if (filter === 'hint') { if (filled(html)) onHint?.(html); html = ''; } else if (filter === 'type') { if (!back && !parts.includes('cloze')) html = ''; } else if (/^tts\b/.test(filter)) html = '';
      else if (FILTERS[filter]) html = FILTERS[filter](html);
    }
    return html;
  }
}

/** {{c1::text::hint}}, also inside one another, as a tree: strings and { numbers, hint, parts }. */
function parseClozes(html) {
  const root = { parts: [] };
  const open = [root];
  let at = 0;
  const TOKEN = /\{\{c([\d,]+)::|\}\}/g;
  for (const m of html.matchAll(TOKEN)) {
    if (m[0] === '}}' && open.length === 1) continue;
    open.at(-1).parts.push(html.slice(at, m.index));
    at = m.index + m[0].length;
    if (m[0] !== '}}') {
      const node = { numbers: m[1].split(',').map(Number), hint: '', parts: [] };
      open.at(-1).parts.push(node);
      open.push(node);
    } else {
      const node = open.pop();
      const i = node.parts.findLastIndex((p) => typeof p === 'string' && p.includes('::'));
      if (i >= 0) {
        const cut = node.parts[i].indexOf('::');
        node.hint = node.parts[i].slice(cut + 2);
        node.parts[i] = node.parts[i].slice(0, cut);
      }
    }
  }
  open.at(-1).parts.push(html.slice(at));
  return root.parts;
}

const clozeText = (parts) => parts.map((p) => (typeof p === 'string' ? p : clozeText(p.parts))).join('');

/** The HTML with this card's deletions as slots; each slot's answer and hint are added to `slots`. */
function clozeSlots(html, number, slots) {
  const walk = (parts) => parts.map((p) => {
    if (typeof p === 'string') return p;
    if (!p.numbers.includes(number)) return walk(p.parts);
    slots.push({ answer: clozeText(p.parts), hint: p.hint });
    return SLOT(slots.length);
  }).join('');
  return walk(parseClozes(html));
}

module.exports = { render, clozeSlots, parseClozes, SLOT_RE: /\uE000(\d+)\uE001/g };
