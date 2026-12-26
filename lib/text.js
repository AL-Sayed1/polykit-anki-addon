'use strict';

// Anki fields are HTML; PolyKit's cards are plain text. One pass over the HTML, so a long or odd field stays quick, and
// nothing of it (scripts, styles, handlers, links) can reach the page.

const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ensp: ' ', emsp: ' ', thinsp: ' ', shy: '', zwnj: '', zwj: '',
  hellip: '…', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', laquo: '«', raquo: '»', bull: '•', middot: '·',
  larr: '←', rarr: '→', uarr: '↑', darr: '↓', harr: '↔', rArr: '⇒', lArr: '⇐', hArr: '⇔',
  times: '×', divide: '÷', plusmn: '±', minus: '−', deg: '°', micro: 'µ', infin: '∞', ne: '≠', le: '≤', ge: '≥', asymp: '≈', equiv: '≡',
  sum: '∑', prod: '∏', int: '∫', radic: '√', part: '∂', nabla: '∇', isin: '∈', cap: '∩', cup: '∪', sub: '⊂', sup: '⊃', forall: '∀', exist: '∃', empty: '∅',
  frac12: '½', frac14: '¼', frac34: '¾', sup1: '¹', sup2: '²', sup3: '³', euro: '€', pound: '£', yen: '¥', cent: '¢', copy: '©', reg: '®', trade: '™', sect: '§',
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ', iota: 'ι', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', phi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
};
const SUPER = Object.fromEntries([...'0123456789+-=()ni'].map((c, i) => [c, [...'⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿⁱ'][i]]));
const LOWER = Object.fromEntries([...'0123456789+-=()'].map((c, i) => [c, [...'₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎'][i]]));
const BLOCKS = new Set(['div', 'p', 'ul', 'ol', 'tr', 'table', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'section', 'header', 'footer', 'article', 'details', 'summary', 'hr', 'dl', 'dt', 'dd']);
// Their contents are never text a person reads.
const SKIPPED = new Set(['script', 'style', 'audio', 'video', 'iframe', 'object', 'svg', 'template', 'noscript', 'title']);

function decode(value) {
  return value.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z][a-z0-9]{1,8});?/gi, (whole, name) => {
    if (name[0] !== '#') return ENTITIES[name] ?? ENTITIES[name.toLowerCase()] ?? whole;
    const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    return code > 31 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : ' ';
  });
}

/** The name of the file a picture shows, or null for one on the internet or inside the HTML itself. */
function pictureName(tag) {
  const m = /\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
  if (!m) return null;
  const src = decode(m[1] ?? m[2] ?? m[3] ?? '').trim();
  if (!src || /^[a-z][a-z0-9+.-]*:|^\/\//i.test(src)) return null;
  try { return decodeURIComponent(src).normalize('NFC'); } catch { return src.normalize('NFC'); }
}

/** Raised and lowered text keeps its meaning: 10⁻³ and H₂O, or 2^(n+k) when there is no such character. */
function shifted(value, table, mark) {
  const inner = value.trim();
  if (!inner) return '';
  return [...inner].every((c) => table[c]) ? [...inner].map((c) => table[c]).join('') : `${mark}(${inner})`;
}

/** { text, pictures: [name | null], sounds } */
function toText(html) {
  const source = String(html ?? '')
    .replace(/\[(\$\$?)\]/g, '$1').replace(/\[\/(\$\$?)\]/g, '$1')
    .replace(/\[\/?latex\]/gi, '');
  const lower = source.toLowerCase();
  const pictures = [];
  let sounds = 0;
  let out = '';
  let pre = 0;
  const shifts = []; // where a <sup> or <sub> began in `out`
  const newline = () => { if (out && !out.endsWith('\n')) out += '\n'; };
  const add = (raw) => {
    const plain = decode(raw.replace(/\[sound:[^\]]*\]|\[anki:[^\]]*\]/g, () => { sounds += 1; return ''; }));
    out += pre ? plain : plain.replace(/[\s\u00a0]+/g, ' ');
  };

  let at = 0;
  while (at < source.length) {
    const open = source.indexOf('<', at);
    if (open < 0) { add(source.slice(at)); break; }
    if (open > at) add(source.slice(at, open));
    if (source.startsWith('<!--', open)) {
      const close = source.indexOf('-->', open + 4);
      at = close < 0 ? source.length : close + 3;
      continue;
    }
    const m = /^<(\/?)([a-z][a-z0-9-]*)/i.exec(source.slice(open, open + 40));
    if (!m) { add('<'); at = open + 1; continue; } // a bare "<", as in "5 < 6"
    const end = source.indexOf('>', open);
    const tag = source.slice(open, end < 0 ? source.length : end + 1);
    at = open + tag.length;
    const name = m[2].toLowerCase();
    const closing = m[1] === '/';

    if (SKIPPED.has(name)) {
      if (closing) continue;
      if (name === 'audio' || name === 'video') sounds += 1;
      const close = lower.indexOf(`</${name}`, at);
      if (close < 0) { at = name === 'audio' || name === 'video' ? at : source.length; continue; }
      const after = source.indexOf('>', close);
      at = after < 0 ? source.length : after + 1;
    } else if (name === 'img') pictures.push(pictureName(tag));
    else if (name === 'br') out += '\n';
    else if (name === 'li') { newline(); if (!closing) out += '• '; } else if (name === 'td' || name === 'th') { if (closing) out += '  '; } else if (name === 'sup' || name === 'sub') {
      if (!closing) shifts.push(out.length);
      else if (shifts.length) {
        const from = shifts.pop();
        out = out.slice(0, from) + shifted(out.slice(from), name === 'sup' ? SUPER : LOWER, name === 'sup' ? '^' : '_');
      }
    } else if (name === 'anki-mathjax') out += /\sblock\s*=\s*"?true/i.test(tag) ? '$$' : '$';
    else if (BLOCKS.has(name)) {
      newline();
      if (name === 'pre') pre = Math.max(0, pre + (closing ? -1 : 1));
    }
  }
  const text = out
    .replace(/\\\((.+?)\\\)/gs, (_, x) => `$${x.trim()}$`).replace(/\\\[(.+?)\\\]/gs, (_, x) => `$$${x.trim()}$$`)
    .replace(/[ \t]+\n/g, '\n').replace(/\n[ ]+(?=\S)/g, (gap) => (gap.length > 2 ? gap : '\n')).replace(/\n{3,}/g, '\n\n')
    .trim();
  return { text, pictures, sounds };
}

module.exports = { toText, decode };
