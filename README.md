# Anki decks for PolyKit

An official addon for **PolyKit 4.2+**. It adds one entry to the Study Hub's Import menu and one to its Export menu.

- **Import** `.apkg` and `.colpkg` files: decks, pictures, fill-in cards, tags and, when the file has FSRS values, review progress. Import the same deck again and only its new cards are added.
- **Export** any PolyKit deck as an `.apkg` file for Anki on a computer or phone. Export it again and Anki updates its cards instead of adding them twice.

Left out: sound, image occlusion cards, colours and layout, and more than one picture on a side. PolyKit says what it left out after each import. No template code runs, and nothing is fetched from the internet.

This addon is not made by or connected to the Anki project.

## Tested with

Files written by Anki 26.09.3, in both of its package formats (`test/files`, made by `test/files/make.py`), and exports opened again with that version's own library.

## Files

| File | What it does |
| --- | --- |
| `main.js` | The two menu entries; talks to PolyKit |
| `lib/worker.js` | Reads and writes packages outside PolyKit's main thread |
| `lib/zip.js`, `lib/package.js`, `lib/protobuf.js` | The package: its ZIP, database and media list |
| `lib/collection.js` | The database, in both layouts |
| `lib/templates.js`, `lib/text.js`, `lib/cards.js` | Anki's templates and HTML into PolyKit cards |
| `lib/writer.js` | PolyKit cards into an Anki package |
| `app/help.js` | The Help page |

## Development

```bash
npm test
node <polykit>/ai-skill/skills/polykit-addon/scripts/pkaddon.js check .
node <polykit>/ai-skill/skills/polykit-addon/scripts/pkaddon.js pack .
```

Raise `version` in `addon.json` with every change. Pushing to `main` releases it.
