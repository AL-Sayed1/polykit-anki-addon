'use strict';

// Anki decks in the Study Hub's Import and Export menus. The packages are read and written in a worker (lib/worker.js);
// this file only talks to PolyKit.
const path = require('node:path');
const { Worker } = require('node:worker_threads');

const ID = 'anki';
const pause = () => new Promise((resolve) => { setImmediate(resolve); });
const plural = (n, one, many = `${one}s`) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;

function inWorker(job, input) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, 'lib', 'worker.js'), { workerData: { job, input }, resourceLimits: { maxOldGenerationSizeMb: 2048 } });
    worker.once('message', (message) => {
      if (message.error) reject(new Error(message.error));
      else resolve(message.result);
      worker.terminate();
    });
    worker.once('error', reject);
    worker.once('exit', () => reject(new Error('This deck could not be read.')));
  });
}

/** Stores the pictures and gives name -> reference. One that PolyKit refuses is counted, not fatal. */
async function storePictures(api, pictures, counts) {
  const refs = new Map();
  for (const { name, bytes } of pictures) {
    try {
      refs.set(name, (await api.attachments.add({ name: path.basename(name), bytes, target: 'deck' })).ref);
    } catch (err) {
      api.log.warn(`picture not stored: ${err.message}`);
      counts.missingPictures += 1;
    }
    await pause();
  }
  return refs;
}

/** The deck an earlier import of the same Anki deck made, if it still has its name. */
function madeEarlier(api, name, title) {
  for (const { id } of api.study.decks().filter((d) => d.title.toLowerCase() === title.toLowerCase())) {
    const deck = api.decks.read(id);
    if (deck?.ext?.[ID]?.deck === name) return deck;
  }
  return null;
}

async function saveDeck(api, deck, refs) {
  const cards = deck.cards.map(({ key, tags, promptImage, answerImage, ...card }) => ({
    ...card,
    ...(refs.has(promptImage) ? { promptImage: refs.get(promptImage) } : {}),
    ...(refs.has(answerImage) ? { answerImage: refs.get(answerImage) } : {}),
    ext: { note: key, ...(tags.length ? { tags } : {}) },
  }));
  const before = madeEarlier(api, deck.name, deck.title);
  if (!before) {
    await api.decks.create({ title: deck.title, tags: deck.tags, cards, ext: { deck: deck.name } });
    return { added: cards.length, there: 0 };
  }
  const known = new Set(before.cards.map((c) => c.ext?.[ID]?.note).filter(Boolean));
  const fresh = cards.filter((c) => !known.has(c.ext.note));
  if (fresh.length) await api.decks.importCards({ deckId: before.id, cards: fresh, dedupe: false });
  return { added: fresh.length, there: cards.length - fresh.length };
}

/** One plain sentence or two: what came in, and what did not and why. */
function summary({ added, there, decks, pictures, counts }) {
  const parts = [];
  if (added) parts.push(`Imported ${plural(added, 'card')} into ${plural(decks, 'deck')}${pictures ? ` with ${plural(pictures, 'picture')}` : ''}.`);
  if (there) parts.push(added ? `${plural(there, 'card was', 'cards were')} already here.` : `Nothing new: ${there === 1 ? 'the card is' : `all ${there.toLocaleString('en')} cards are`} already here.`);
  const lost = [
    counts.sound - counts.onlySound > 0 && `sound on ${plural(counts.sound - counts.onlySound, 'card')}`,
    counts.onlySound && plural(counts.onlySound, 'card that is only sound', 'cards that are only sound'),
    counts.occlusion && plural(counts.occlusion, 'image occlusion card'),
    counts.missingPictures && plural(counts.missingPictures, 'picture that is missing or in another format', 'pictures that are missing or in another format'),
    counts.extraPictures && `${plural(counts.extraPictures, 'extra picture')} (a card shows one on each side)`,
    counts.empty && plural(counts.empty, 'empty card'),
  ].filter(Boolean);
  if (lost.length) parts.push(`Left out: ${lost.join(', ')}.`);
  if (added && counts.noProgress) parts.push(`${plural(counts.noProgress, 'card starts', 'cards start')} as new, because Anki had no FSRS progress for ${counts.noProgress === 1 ? 'it' : 'them'}.`);
  return parts.join(' ');
}

exports.activate = (api) => {
  api.content.addImporter({
    id: 'package',
    label: 'Anki deck (.apkg, .colpkg)',
    for: 'deck',
    extensions: ['apkg', 'colpkg'],
    async run({ files }) {
      const total = { added: 0, there: 0, decks: 0, pictures: 0, counts: {} };
      try {
        for (const { bytes } of files) {
          const read = await inWorker('read', { bytes });
          for (const [key, n] of Object.entries(read.counts)) total.counts[key] = (total.counts[key] || 0) + n;
          const refs = await storePictures(api, read.pictures, total.counts);
          total.pictures += refs.size;
          for (const deck of read.decks) {
            const saved = await saveDeck(api, deck, refs);
            total.added += saved.added;
            total.there += saved.there;
            if (saved.added) total.decks += 1;
            await pause();
          }
        }
      } catch (err) {
        api.log.warn(`import failed: ${err.message}`);
        const kept = total.added ? ` ${plural(total.added, 'card')} from before that are saved.` : '';
        return { success: false, message: `${err.message}${kept}` };
      }
      if (!total.added && !total.there) return { success: false, message: summary(total) || 'There are no cards in this file.' };
      return { success: true, message: summary(total) };
    },
  });

  api.content.addExporter({
    id: 'package',
    label: 'Anki deck (.apkg)',
    for: 'deck',
    extension: 'apkg',
    async run({ ids }) {
      const decks = ids.map((id) => api.decks.read(id)).filter(Boolean).map((d) => ({
        id: d.id,
        title: d.title,
        name: d.ext?.[ID]?.deck,
        tags: d.tags,
        cards: d.cards.map((c) => ({ ...c, tags: c.ext?.[ID]?.tags })),
      }));
      const pictures = {};
      for (const ref of new Set(decks.flatMap((d) => d.cards.flatMap((c) => [c.promptImage, c.answerImage, c.backgroundImage])).filter(Boolean))) {
        const file = api.attachments.read(ref);
        if (file) pictures[ref] = { name: `polykit-${path.basename(ref)}`, bytes: file.bytes };
        await pause();
      }
      const made = await inWorker('write', { decks, pictures });
      if (!made.exported) return { name: 'deck.apkg', bytes: null, message: 'None of these questions can be asked in Anki.' };
      return {
        name: `${decks.length === 1 ? decks[0].title : 'PolyKit decks'}.apkg`,
        bytes: made.bytes,
        message: made.leftOut ? `${plural(made.leftOut, 'question')} left out: Anki has no way to ask ${made.leftOut === 1 ? 'it' : 'them'}.` : '',
      };
    },
  });
};

// PolyKit takes back the importer and the exporter, so nothing is left to stop here. Having this tells PolyKit 4.4 that
// the addon can be updated, switched off or removed while PolyKit is open.
exports.deactivate = () => {};

exports._summary = summary;
