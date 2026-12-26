// Help for the Anki entries in the Study Hub's Import and Export menus.
PolyKitAddons.register('anki', (api) => {
  api.help.addPages([{
    id: 'anki-decks',
    title: 'Anki decks',
    summary: 'Bring decks over from Anki, and take PolyKit decks to Anki on your phone or computer.',
    icon: 'book',
    keywords: ['anki', 'apkg', 'colpkg', 'flashcards', 'import', 'export', 'fsrs', 'ankidroid'],
    sections: [
      { id: 'in', title: 'From Anki to PolyKit', blocks: [
        ['steps', [
          'In Anki, choose File, then Export. Pick a deck and leave the format on Anki Deck Package.',
          'Tick “Include media”. To keep your progress, tick “Include scheduling information” too.',
          'In PolyKit, open the Study Hub, press {ui:Import}, choose {ui:Anki deck} and pick the file.',
        ]],
        ['p', 'A deck inside another one becomes a deck of its own, such as Biology · Cells. Fill-in cards become fill-in-the-blank questions; a long sentence or a formula becomes a flashcard instead, so you do not have to type it.'],
        ['p', 'Import the same deck again and only its new cards are added. The cards you already have, and your progress on them, stay as they are.'],
      ] },
      { id: 'progress', title: 'Your progress', blocks: [
        ['p', 'PolyKit and Anki can plan reviews the same way, with FSRS. When FSRS is on in Anki and the file includes scheduling, every card is due on the same day as before. Without it, cards start as new. To start over on purpose, export without scheduling.'],
      ] },
      { id: 'left', title: 'What stays behind', blocks: [
        ['p', 'Sound, image occlusion cards, and colours or layout. A card shows one picture with the question and one with the answer. Formulas stay as LaTeX text. PolyKit tells you after the import what it left out.'],
      ] },
      { id: 'out', title: 'From PolyKit to Anki', blocks: [
        ['p', 'Open a deck’s menu, choose {ui:Export} and then {ui:Anki deck}. Open the file with Anki on a computer, or with an app that reads Anki decks on your phone. Your progress in PolyKit is not part of the file.'],
        ['p', 'Export the deck again later and Anki updates the cards it has instead of adding them twice. Calculated questions are left out, because their numbers change every time.'],
      ] },
    ],
  }]);
});
