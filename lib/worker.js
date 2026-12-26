'use strict';

// Reads and writes packages away from PolyKit's main thread, so a deck of 20,000 cards does not freeze the window.
const { parentPort, workerData } = require('node:worker_threads');

const JOBS = {
  read({ bytes }) {
    const { openPackage } = require('./package');
    const { readCollection } = require('./collection');
    const { makeCards } = require('./cards');
    const { database, media } = openPackage(bytes);
    const made = makeCards(readCollection(database), { hasPicture: (name) => media.has(name) });
    const pictures = [];
    let lost = 0;
    for (const name of made.pictures) {
      const data = media.get(name)();
      if (data?.length) pictures.push({ name, bytes: new Uint8Array(data) });
      else lost += 1;
    }
    made.counts.missingPictures += lost;
    return { ...made, pictures };
  },
  write(request) {
    return require('./writer').writePackage(request);
  },
};

try {
  parentPort.postMessage({ result: JOBS[workerData.job](workerData.input) });
} catch (err) {
  parentPort.postMessage({ error: err.message });
}
