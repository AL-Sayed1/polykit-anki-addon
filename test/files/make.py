# How the packages in this folder were made: with Anki 26.09.3's own library, in a throwaway collection. Made-up content only.
# Usage: python -S make.py <Anki's app_packages folder> <output folder>
import sys, os, time, shutil, struct, zlib
sys.path.insert(0, sys.argv[1])
from anki.collection import Collection, ExportAnkiPackageOptions, DeckIdLimit
import anki.buildinfo
from anki import cards_pb2
out = sys.argv[2]
work = os.path.join(out, 'work'); shutil.rmtree(work, ignore_errors=True); os.makedirs(work)

def png(path, rgb, w=60, h=40):
    row = b'\0' + bytes(rgb) * w
    def chunk(t, d): return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d))
    open(path, 'wb').write(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(row * h)) + chunk(b'IEND', b''))

col = Collection(os.path.join(work, 'collection.anki2'))
col.set_config('fsrs', True)
for name, rgb in (('red square.png', (200, 40, 40)), ('blue.png', (40, 60, 200)), ('grün.png', (40, 160, 80))):
    p = os.path.join(work, name); png(p, rgb); col.media.add_file(p)
snd = os.path.join(work, 'tone.mp3'); open(snd, 'wb').write(b'ID3\x03\0\0\0\0\0\0' + b'\0' * 64); col.media.add_file(snd)

bio = col.decks.id('Biology')
cell = col.decks.id('Biology::Cells & tissue')
lang = col.decks.id('Languages')
def add(model, deck, fields, tags=()):
    m = col.models.by_name(model); n = col.new_note(m)
    for k, v in fields.items(): n[k] = v
    n.tags = list(tags); col.add_note(n, deck); return n

n1 = add('Basic', bio, {'Front': 'What does the <b>heart</b> do?', 'Back': 'Pumps blood<br>around the body &amp; back'}, ['organs', 'exam::week1'])
n2 = add('Basic', bio, {'Front': '<img src="red square.png">', 'Back': 'A red square<div><img src="blue.png"></div>'})
n3 = add('Basic (and reversed card)', cell, {'Front': 'Mitochondrion', 'Back': 'Makes energy'}, ['organs'])
n4 = add('Basic (optional reversed card)', cell, {'Front': 'Nucleus', 'Back': 'Holds DNA', 'Add Reverse': ''})
n5 = add('Cloze', cell, {'Text': 'The {{c1::cell wall::which part?}} is found in {{c2::plants}}, and {{c1::cellulose}} is in it.', 'Back Extra': 'Fungi have one too.'})
n6 = add('Basic (type in the answer)', lang, {'Front': 'green (German)', 'Back': 'grün'})
n7 = add('Basic', lang, {'Front': 'Listen: [sound:tone.mp3]', 'Back': 'a tone <img src="grün.png">'})
n8 = add('Basic', lang, {'Front': 'Area of a circle?', 'Back': r'\(A = \pi r^2\) and [$]x^2[/$] <script>alert(1)</script>'})
n9 = add('Basic', lang, {'Front': 'Two<ul><li>one</li><li>two</li></ul>', 'Back': '<a href="https://example.com">link</a> 5 &lt; 6'})
# a note type of the person's own, with sections, a hint and its own FrontSide use
mm = col.models; m = mm.new('Word card')
for f in ('Word', 'Meaning', 'Example', 'Hint'): mm.add_field(m, mm.new_field(f))
t = mm.new_template('Word to meaning'); t['qfmt'] = '{{Word}}{{#Hint}}<br>{{hint:Hint}}{{/Hint}}<script>document.write("x")</script>'; t['afmt'] = '{{FrontSide}}<hr id=answer>{{Meaning}}{{#Example}}<p>e.g. {{Example}}</p>{{/Example}}{{^Example}}<p>no example</p>{{/Example}}'
mm.add_template(m, t)
t = mm.new_template('Meaning to word'); t['qfmt'] = '{{#Example}}{{Meaning}}{{/Example}}'; t['afmt'] = '{{Meaning}}<hr id="answer">{{Word}}'
mm.add_template(m, t); mm.add(m)
n10 = add('Word card', lang, {'Word': 'Haus', 'Meaning': 'house', 'Example': 'Das Haus ist alt.', 'Hint': 'you live in it'})
n11 = add('Word card', lang, {'Word': 'Baum', 'Meaning': 'tree', 'Example': '', 'Hint': ''})

# review some cards with Anki's own scheduler, then set known memory states through the real answer path
for name in ('Biology', 'Languages'):
    col.decks.select(col.decks.id(name))
    for i in range(4):
        q = col.sched.get_queued_cards(fetch_limit=1)
        if not q.cards: break
        c = col.get_card(q.cards[0].card.id); c.start_timer()
        ans = col.sched.build_answer(card=c, states=q.cards[0].states, rating=(3 if i % 2 == 0 else 2))
        col.sched.answer_card(ans)
if col.find_cards('deck:Languages is:new'):
    col.sched.suspend_cards([col.find_cards('deck:Languages is:new')[-1]])

print('anki', anki.buildinfo.version, 'cards', col.card_count(), 'notes', col.note_count())
for r in col.db.all("select c.id, c.nid, c.ord, c.did, c.type, c.queue, c.due, c.ivl, c.reps, c.lapses, c.data from cards c order by c.id"): print(r)
print('crt', col.db.scalar('select crt from col'))

def export(name, legacy, scheduling=True, media=True, limit=None):
    p = os.path.join(out, name)
    if os.path.exists(p): os.remove(p)
    col.export_anki_package(out_path=p, options=ExportAnkiPackageOptions(with_scheduling=scheduling, with_deck_configs=False, with_media=media, legacy=legacy), limit=limit)
    print(name, os.path.getsize(p))
export('new.apkg', False)
export('older.apkg', True)
export('no-progress.apkg', False, scheduling=False)
export('biology.apkg', False, limit=DeckIdLimit(deck_id=bio))
# what Anki itself shows, to compare with
import json
seen = []
for cid in col.find_cards(''):
    c = col.get_card(cid); o = c.render_output()
    seen.append({'id': cid, 'nid': c.nid, 'ord': c.ord, 'deck': col.decks.name(c.did), 'question': o.question_text, 'answer': o.answer_text})
json.dump(seen, open(os.path.join(out, 'shown.json'), 'w', encoding='utf8'), ensure_ascii=False, indent=1)
col.export_collection_package(os.path.join(out, 'new.colpkg'), include_media=True, legacy=False)
col = Collection(os.path.join(work, 'collection.anki2'))
col.export_collection_package(os.path.join(out, 'older.colpkg'), include_media=True, legacy=True)
