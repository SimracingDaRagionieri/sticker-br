#!/usr/bin/env python3
"""Prova dell'interfaccia dei Passi 20 e 21 (Tavolo a 3 tocchi, "Scatta" e foto della partita per 40k e The Old World) in Chrome headless, service worker bloccato.

  python3 tests/ui-scatta-test.py [cartella_screenshot]

La fotocamera vera non si puo' provare qui: si controlla che il selettore la chieda (capture) e gli si passa una foto finta.
"""
import base64
import datetime
import http.server
import os
import socketserver
import struct
import sys
import threading
import zlib

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SHOTS = sys.argv[1] if len(sys.argv) > 1 else '/tmp/shots-scatta'
os.makedirs(SHOTS, exist_ok=True)


class Quiet(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=ROOT, **k)

    def log_message(self, *a):
        pass

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()


srv = socketserver.ThreadingTCPServer(('127.0.0.1', 0), Quiet)
BASE = f'http://127.0.0.1:{srv.server_address[1]}/'
threading.Thread(target=srv.serve_forever, daemon=True).start()
fails = []


def check(cond, msg):
    print(('  ok   ' if cond else '  FAIL ') + msg)
    if not cond:
        fails.append(msg)


def js(page, code, arg=None):
    return page.evaluate("async (arg) => { const m = await import('./js/db.js'); await m.ready(); return await (" + code + ")(m, arg); }", arg)


def png(w, h, x):
    """Foto finta: tavolo verde con una 'miniatura' rossa in posizione x (0-1)."""
    a, b = int(w * x), int(w * x) + w // 10
    row = b'\x00' + b''.join(b'\xc8\x28\x28' if a <= i < b else b'\x3c\x5a\x3c' for i in range(w))
    chunk = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d))
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(row * h)) + chunk(b'IEND', b'')


def photo(i=0):
    return {'name': f'foto{i}.png', 'mimeType': 'image/png', 'buffer': png(1600, 1200, .2 + .2 * i)}


def exif_app1(ms):
    """Blocco EXIF con DateTimeOriginal (ora locale), come lo scrive la fotocamera."""
    date = datetime.datetime.fromtimestamp(ms / 1000).strftime('%Y:%m:%d %H:%M:%S').encode() + b'\x00'
    entry = lambda tag, typ, n, v: struct.pack('<HHHIII', 1, tag, typ, n, v, 0)
    tiff = b'II*\x00\x08\x00\x00\x00' + entry(0x8769, 4, 1, 26) + entry(0x9003, 2, 20, 44) + date
    body = b'Exif\x00\x00' + tiff
    return b'\xff\xe1' + struct.pack('>H', len(body) + 2) + body


def camera_photo(page, i, ms):
    """JPEG vero disegnato dal browser, con l'ora dello scatto; il nome e' quello anonimo del selettore di Android."""
    b64 = page.evaluate("""(i) => { const c = document.createElement('canvas'); c.width = 1600; c.height = 1200; const g = c.getContext('2d');
      g.fillStyle = '#3c5a3c'; g.fillRect(0, 0, 1600, 1200); g.fillStyle = `hsl(${i * 47}, 70%, 50%)`; g.fillRect(200 + i * 120, 400, 220, 420);
      return c.toDataURL('image/jpeg', .8).split(',')[1]; }""", i)
    raw = base64.b64decode(b64)
    return {'name': f'100000{i}.jpg', 'mimeType': 'image/jpeg', 'buffer': raw[:2] + (exif_app1(ms) if ms else b'') + raw[2:]}


with sync_playwright() as pw:
    browser = pw.chromium.launch()
    ctx = browser.new_context(viewport={'width': 412, 'height': 900}, device_scale_factor=2, service_workers='block')
    page = ctx.new_page()
    page.set_default_timeout(8000)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
    page.goto(BASE + '#/log')
    page.wait_for_selector('h1')
    ids = js(page, """async (m) => {
      const out = {};
      for (const g of await m.listGames()) {
        const mid = await m.createMatch({ gameId: g.id, name: 'Prova ' + g.name, sides: [{ player: 'Manu', factionName: 'A' }, { player: 'Luca', factionName: 'B' }] });
        for (const n of ['Intercessors', 'Dreadnought', 'Captain']) await m.addMatchUnit(mid, { side: 0, name: n });
        for (const n of ['Boyz', 'Warboss', 'Nobz']) await m.addMatchUnit(mid, { side: 1, name: n });
        out[g.name] = mid;
      }
      return out;
    }""")
    m40 = ids['Warhammer 40,000']

    def go(mid, v=''):
        page.goto(BASE + f'#/log?m={mid}{v}')
        page.wait_for_selector('.lg-score')

    def closed():
        page.wait_for_selector('.sheet-backdrop', state='detached')
        page.wait_for_timeout(250)

    def moments(mid=m40):
        return js(page, "async (m, id) => (await m.listMatchEvents(id)).filter((e) => e.type === 'moment')", mid)

    def shoot(sel, files):
        with page.expect_file_chooser() as fc:
            page.locator(sel).click()
        cap = fc.value.element.get_attribute('capture')
        fc.value.set_files(files)
        return cap, fc.value.is_multiple()

    chip = lambda t: page.locator('.sheet .chip', has_text=t).first

    print('1) giochi: Kill Team invariato, fasi giuste')
    go(ids['Kill Team'])
    check(page.locator('[data-shot]').count() == 0 and page.locator('[data-view]').count() == 2 and page.locator('[data-act="next-turn"]').count() == 1, 'Kill Team: tavolo di prima')
    go(ids['The Old World'])
    page.locator('[data-act="start"]').first.click()
    page.wait_for_selector('[data-phases]')
    check(page.locator('[data-phases] .chip').all_inner_texts() == ['Strategia', 'Movimento', 'Tiro', 'Combattimento'], 'The Old World: 4 fasi')
    go(m40)
    page.locator('[data-act="start"][data-side="0"]').click()
    page.wait_for_selector('[data-phases]')
    check(page.locator('[data-phases] .chip').all_inner_texts() == ['Comando', 'Movimento', 'Tiro', 'Carica', 'Combattimento'], '40k: 5 fasi')
    check(page.locator('h2.mo-turn').inner_text() == 'Round 1 · turno di Manu', 'round e turno del giocatore')

    print('2) Scatta e dettagli')
    page.locator('[data-phase="shoot"]').click()
    page.wait_for_selector('[data-phase="shoot"][aria-pressed="true"]')
    cap = shoot('[data-shot="camera"]', photo())
    check(cap == ('environment', False), f'Scatta apre la fotocamera: {cap}')
    page.wait_for_selector('.sheet [data-slot="before"] img')
    check(len(moments()) == 1, 'la foto e\' salvata prima dei dettagli')
    chip('Intercessors').click()
    chip('Boyz').click()
    chip('Modelli persi').click()
    for _ in range(4):
        page.locator('[data-step="models"][data-by="1"]').click()
    page.locator('[data-note]').fill('Fuoco concentrato dalla rovina')
    shoot('[data-cam="after"]', photo(1))
    page.wait_for_selector('.sheet [data-slot="after"] img')
    page.wait_for_function("[...document.querySelectorAll('.ph-img img')].every((i) => i.naturalWidth > 0)")
    page.screenshot(path=f'{SHOTS}/02-dettagli.png')
    page.locator('[data-end="save"]').click()
    closed()
    e = moments()[0]
    check(e['data']['done'] and e['data']['phase'] == 'shoot' and e['data']['result']['models'] == 5 and e['unitRef'] and e['targetRef'] and len(e['photos']) == 2, 'momento completo salvato')
    check(page.locator('[data-phase="shoot"][aria-pressed="true"]').count() == 1, 'la fase resta scelta')

    print('3) Completa dopo, galleria, solo appunto')
    shoot('[data-shot="camera"]', photo(2))
    page.wait_for_selector('.sheet [data-end="later"]')
    chip('Dreadnought').click()
    page.locator('[data-end="later"]').click()
    closed()
    check(not moments()[1]['data']['done'] and moments()[1]['unitRef'], 'Completa dopo tiene foto e quanto gia\' segnato')
    got = shoot('[data-shot="gallery"]', [photo(0), photo(1), photo(2)])
    check(got == (None, True), f'galleria: scelta multipla, niente fotocamera: {got}')
    page.wait_for_selector('[data-act="photos-all"]')
    check('in 0 foto su 3' in page.locator('[data-times]').inner_text() and len(moments()) == 2, 'foto senza ora: senza posto, niente salvato')
    page.locator('[data-act="photos-all"]').click()
    page.locator('.sheet .pick', has_text='Round 1').click()
    page.wait_for_selector('[data-act="photos-all"]', state='detached')
    page.locator('[data-act="photos-save"]').click()
    page.wait_for_function("document.querySelector('[data-view=mom]').textContent.includes('(4)')")
    check(len(moments()) == 5, 'tutte nel turno scelto = tre momenti da completare')
    page.locator('[data-view="tavolo"]').click()
    page.locator('[data-act="moment-note"]').click()
    page.wait_for_selector('.sheet [data-note]')
    page.locator('[data-end="later"]').click()
    closed()
    check(len(moments()) == 5, 'appunto vuoto: nessuna voce')
    page.locator('[data-act="moment-note"]').click()
    page.locator('[data-note]').fill('Luca tiene il centro')
    page.locator('[data-end="save"]').click()
    closed()
    check(len(moments()) == 6 and moments()[5]['note'] == 'Luca tiene il centro', 'solo appunto')
    page.evaluate('scrollTo(0, 0)')
    page.screenshot(path=f'{SHOTS}/01-tavolo.png')

    print('4) turni e rosa')
    page.locator('[data-act="pass"]').click()
    page.wait_for_function("document.querySelector('h2.mo-turn').textContent === 'Round 1 · turno di Luca'")
    page.wait_for_selector('[data-phase="command"][aria-pressed="true"]')
    check(True, 'Passa il turno: tocca a Luca, si riparte da Comando')
    page.locator('[data-act="moment-note"]').click()
    page.wait_for_selector('.sheet [data-add]')
    check('Luca' in page.locator('.sheet .mo-chi').inner_text(), 'Chi = unita\' di chi e\' di turno')
    page.locator('[data-swap]').click()
    check('Manu' in page.locator('.sheet .mo-chi').inner_text(), 'Scambia: agisce l\'altro lato')
    page.locator('[data-add="target"]').click()
    page.locator('.mo-new input').fill('Trukk')
    page.locator('.mo-new button').click()
    page.wait_for_selector('.chip[aria-pressed="true"]:has-text("Trukk")')
    chip('Distrutta').click()
    page.locator('[data-end="save"]').click()
    closed()
    check(page.locator('.lg-unit.out').inner_text().startswith('Trukk') and 'distrutta' in page.locator('.lg-unit.out').inner_text(), 'unita\' aggiunta al volo e segnata distrutta')
    check('5 modelli persi' in page.locator('.lg-unit', has_text='Boyz').inner_text(), 'rosa: modelli persi')
    page.locator('[data-act="pass"]').click()
    page.wait_for_function("document.querySelector('h2.mo-turn').textContent === 'Round 2 · turno di Manu'")
    page.locator('[data-act="undo"]').click()
    page.wait_for_function("document.querySelector('h2.mo-turn').textContent === 'Round 1 · turno di Luca'")
    check(True, 'nuovo round e Annulla')

    print('5) a casa: elenco, completare, riepilogo, sticker, animazione')
    page.locator('[data-view="mom"]').click()
    page.locator('[data-act="show-todo"]').click()
    page.wait_for_selector('[data-act="show-todo"][aria-pressed="true"]')
    check(page.locator('.mo-item').count() == 4, 'filtro Da completare')
    page.locator('.mo-item').first.click()
    page.wait_for_selector('.sheet [data-end="save"]')
    page.locator('[data-end="save"]').click()
    closed()
    check(page.locator('.mo-item').count() == 3, 'completato: esce dall\'elenco')
    page.locator('[data-act="show-all"]').click()
    page.wait_for_function("document.querySelectorAll('.mo-item').length === 7 && [...document.querySelectorAll('.mo-thumb img')].length === 5 && [...document.querySelectorAll('.mo-thumb img')].every((i) => i.naturalWidth > 0)")
    page.screenshot(path=f'{SHOTS}/03-momenti.png')
    page.locator('[data-act="summary"]').click()
    t = page.locator('[data-copy-area]').input_value()
    check('Tiro: Intercessors contro Boyz, 5 modelli persi. Fuoco concentrato' in t and 'Round 1' in t, 'riepilogo')
    page.locator('.sheet [data-cancel]').click()
    page.locator('.mo-item').first.click()
    page.locator('[data-end="anim"]').click()
    page.wait_for_selector('[data-prompt]')
    check('«Intercessors» spara a «Boyz»' in page.locator('[data-prompt]').input_value() and page.locator('.ph-img img').count() == 2, 'foto da animare: due foto e testo')
    page.locator('.sheet-cancel').click()
    closed()
    page.locator('[data-act="generate"]').click()
    page.locator('.sheet button', has_text='Genera').click()
    page.wait_for_selector('[data-open-queue]', timeout=30000)
    q = js(page, "async (m) => (await m.queueList()).map((x) => x.label)")
    check(any('Boyz -5 modelli' in x for x in q) and any('Dreadnought · Tiro' in x for x in q) and any('DISTRUTTA' in x for x in q), f'sticker in coda: {q}')
    page.locator('[data-open-queue]').click()
    page.wait_for_timeout(700)
    page.screenshot(path=f'{SHOTS}/04-coda.png')

    print('6) annulla con conferma, eliminazione, tavolo classico')
    go(m40, '&v=mom')
    page.locator('.mo-item').nth(1).click()
    page.locator('[data-end="sticker"]').click()
    page.wait_for_function("location.hash.startsWith('#/anteprima')")
    page.wait_for_timeout(700)
    page.screenshot(path=f'{SHOTS}/05-anteprima.png')
    go(m40, '&v=mom')
    n = js(page, "async (m) => (await m.db.images.toArray()).filter((i) => i.kind === 'photo').length")
    page.locator('.mo-item').first.click()
    page.locator('[data-end="delete"]').click()
    page.locator('.sheet .danger-solid').click()
    page.wait_for_function("document.querySelectorAll('.mo-item').length === 6")
    check(js(page, "async (m) => (await m.db.images.toArray()).filter((i) => i.kind === 'photo').length") == n - 2, 'eliminare il momento elimina le sue foto')
    page.locator('[data-act="match-menu"]').click()
    page.locator('.sheet-menu button', has_text='Usa il Tavolo classico').click()
    page.wait_for_selector('[data-act="activate"]')
    check(page.locator('[data-shot]').count() == 0 and len(moments()) == 6, 'tavolo classico: momenti conservati')
    page.locator('[data-act="match-menu"]').click()
    page.locator('.sheet-menu button', has_text='Usa il Tavolo con').click()
    page.wait_for_selector('[data-shot="camera"]')
    shoot('[data-shot="camera"]', photo())
    page.locator('[data-end="later"]').click()
    closed()
    page.locator('[data-act="undo"]').click()
    page.wait_for_selector('.sheet .danger-solid')
    page.locator('.sheet [data-cancel]').click()
    closed()
    check(len(moments()) == 7, 'Annulla su una foto chiede conferma')

    print('7) tre tocchi')
    m2 = js(page, """async (m) => {
      const g = (await m.listGames()).find((x) => /40/.test(x.name));
      return m.createMatch({ gameId: g.id, name: 'Veloce', sides: [{ player: 'Manu' }, { player: 'Luca' }] });
    }""")
    go(m2)
    page.locator('[data-act="start"][data-side="0"]').click()
    page.wait_for_selector('[data-quick-panel]')
    for side, names in ((0, 'Fanteria A\nFanteria B\n\nCarro\nEroe'), (1, 'Guerrieri\nCavalleria\nMostro\nCapo')):
        page.locator(f'[data-quick-panel] [data-act="roster-many"][data-side="{side}"]').click()
        page.locator('.sheet textarea').fill(names)
        page.locator('.sheet [type="submit"]').click()
        closed()
    check(page.locator('[data-tiles="unit"] [data-quick]').count() == 4 and page.locator('[data-tiles="target"] [data-quick]').count() == 4, 'elenco di unita\' incollato, una per riga')
    tile = lambda f, t: page.locator(f'[data-tiles="{f}"] [data-quick]', has_text=t)

    def quick(a, b, res):
        n = len(moments(m2))
        if a:
            tile('unit', a).click()
        if b:
            tile('target', b).click()
        page.locator(f'[data-result="{res}"]').click()
        if res != 'other':
            page.wait_for_function("document.querySelectorAll('[data-quick-panel] .on').length === 0")
            check(len(moments(m2)) == n + 1, f'salvato: {a} / {b} / {res}')

    page.locator('[data-phase="move"]').click()
    page.wait_for_selector('[data-phase="move"][aria-pressed="true"]')
    quick('Eroe', None, 'only')
    page.locator('[data-phase="shoot"]').click()
    page.wait_for_selector('[data-phase="shoot"][aria-pressed="true"]')
    page.evaluate('scrollTo(0, 0)')
    page.screenshot(path=f'{SHOTS}/06-tre-tocchi-a.png')
    tile('unit', 'Fanteria A').click()
    tile('target', 'Guerrieri').click()
    page.screenshot(path=f'{SHOTS}/07-tre-tocchi-b.png')
    quick(None, None, '5')
    page.locator('[data-act="quick-note"]').click()
    page.locator('.sheet textarea').fill('Tiri incredibili')
    page.locator('.sheet [type="submit"]').click()
    closed()
    quick('Carro', 'Mostro', 'other')
    for k in '12':
        page.locator(f'.keypad [data-key="{k}"]').click()
    page.locator('.sheet [data-ok]').click()
    closed()
    tile('target', 'Mostro').click()
    page.locator('[data-act="quick-kind"]').click()
    page.wait_for_function("document.querySelector('[data-quick-panel]').textContent.includes('Ferite: il tocco salva')")
    quick('Carro', None, '3')
    quick('Carro', 'Capo', 'destroyed')
    check(tile('target', 'Capo').count() == 0, 'unita\' distrutta: non si propone piu\'')
    page.locator('[data-act="pass"]').click()
    page.wait_for_function("document.querySelector('h2.mo-turn').textContent.includes('Luca')")
    page.locator('[data-act="quick-swap"]').click()
    page.wait_for_function("document.querySelector('.mo-chi').textContent.includes('Manu')")
    quick('Fanteria B', 'Cavalleria', '0')
    e = moments(m2)
    r = [x['data']['result'] for x in e]
    check([x['data']['phase'] for x in e] == ['move'] + ['shoot'] * 4 + ['command'] and r == [{}, {'models': 5}, {'models': 12}, {'wounds': 3}, {'destroyed': True}, {'none': True}], f'fasi ed esiti: {r}')
    check(e[1]['note'] == 'Tiri incredibili' and all(x['data']['done'] and x['at'] for x in e), 'appunto sull\'ultimo momento, tutti completi e con l\'ora')
    log = js(page, "async (m, id) => (await m.getMatch(id)).phaseLog.map((x) => x.phase)", m2)
    check(log == ['command', 'move', 'shoot', 'command'], f'ore dei cambi di fase: {log}')

    print('8) foto della partita, abbinate con l\'ora')
    # la partita e' durata pochi secondi: si allargano le ore come in una partita vera (10 minuti tra una voce e l'altra)
    base = js(page, """async (m, id) => {
      const ev = await m.listMatchEvents(id), base = Math.floor(Date.now() / 1000) * 1000 - 3 * 3600e3;
      for (const [i, e] of ev.entries()) await m.db.matchEvents.update(e.id, { at: base + i * 600e3 });
      const M = 60e3; // turno 0', Eroe 10', Fanteria 20', Carro 30' 40' 50', turno di Luca 60', Fanteria B 70'
      await m.db.matches.update(id, { phaseLog: [{ at: base, phase: 'command' }, { at: base + 5 * M, phase: 'move' }, { at: base + 14 * M, phase: 'shoot' }, { at: base + 60 * M, phase: 'command' }] });
      return base;
    }""", m2)
    M = 60000
    times = [-20 * M, 9 * M, 19 * M, 21 * M, 22 * M, 24.5 * M, 69 * M, 5000 * M, None]
    pics = [camera_photo(page, i, None if t is None else base + t) for i, t in enumerate(times)]
    page.goto(BASE + '#/log')  # cambia schermata: la partita si rilegge dal database
    page.wait_for_selector('h1')
    go(m2)
    shoot('[data-shot="gallery"]', pics)
    page.wait_for_selector('[data-act="photos-save"]')
    check('9 foto · 5 abbinate' in page.locator('.mo-sum').inner_text() and 'in 8 foto su 9' in page.locator('[data-times]').inner_text(), page.locator('.mo-sum').inner_text())
    card = lambda t: page.locator('.mo-card', has_text=t)
    check(card('Fanteria A contro Guerrieri').locator('[data-photo]').count() == 3 and card('Eroe').locator('[data-photo]').count() == 1 and card('Fanteria B contro Cavalleria').locator('[data-photo]').count() == 1, 'ogni foto accanto al suo momento')
    check(card('Non so in che turno').locator('[data-photo]').count() == 2 and page.locator('.mo-alone').count() == 2, 'senza posto e senza momento vicino')
    page.wait_for_function("[...document.querySelectorAll('.mo-ph img')].every((i) => i.naturalWidth > 0)")
    page.evaluate('scrollTo(0, 0)')
    page.screenshot(path=f'{SHOTS}/08-foto-abbinate.png', full_page=True)
    card('Non so in che turno').locator('[data-photo]').first.click()
    page.locator('.sheet .pick', has_text='Carro contro Capo').click()
    page.wait_for_function("document.querySelector('.mo-sum').textContent.includes('6 abbinate')")
    card('Non so in che turno').locator('[data-photo]').first.click()
    page.locator('.sheet .pick', has_text='Non usare').click()
    page.wait_for_function("document.body.textContent.includes('Da non usare (1)')")
    page.locator('[data-act="photos-save"]').click()
    page.wait_for_selector('[data-view="mom"][aria-pressed="true"]')
    e = moments(m2)
    kinds = [(len(x.get('photos') or {}), x['data']['phase'], x['data']['done']) for x in e]
    check(kinds == [(1, None, False), (1, 'move', True), (3, 'shoot', True), (1, 'shoot', False), (0, 'shoot', True), (0, 'shoot', True), (1, 'shoot', True), (1, 'command', True)], f'salvate nell\'ordine della partita: {kinds}')
    page.wait_for_function("[...document.querySelectorAll('.mo-thumb img')].length === 6")
    page.locator('.mo-item', has_text='Fanteria A contro Guerrieri').click()
    page.wait_for_selector('.sheet [data-slot="x1"] img')
    check(page.locator('.sheet .ph-img img').count() == 3, 'pannello del momento: anche la terza foto')
    page.locator('.sheet [data-end="cancel"]').click()
    closed()
    shoot('[data-shot="gallery"]', pics[:3])
    page.wait_for_timeout(1500)
    check(page.locator('[data-view="foto"]').count() == 0 and len(moments(m2)) == 8, 'stesse foto scelte di nuovo: nessun doppione')

    print('9) pacchetto per il video')
    js(page, "async (m, id) => { await m.addMatchEvent(id, { type: 'score', side: 0, data: { points: 10 } }); await m.endMatch(id); }", m2)
    page.goto(BASE + '#/log')
    page.wait_for_selector('h1')
    go(m2, '&v=mom')
    page.locator('[data-act="outline"]').click()
    t = page.locator('[data-copy-area]').input_value()
    check('RISULTATO FINALE: Manu 10, Luca 0' in t and '[foto 001]' in t, 'scaletta')
    page.locator('.sheet [data-cancel]').click()
    page.locator('[data-act="ai-text"]').click()
    check('copione parlato' in page.locator('[data-copy-area]').input_value(), 'testo per l\'IA')
    page.locator('.sheet [data-cancel]').click()
    page.evaluate('scrollTo(0, document.body.scrollHeight)')
    page.screenshot(path=f'{SHOTS}/09-per-il-video.png')
    got = []
    page.on('download', lambda d: got.append(d))
    page.locator('[data-act="pack"]').click()
    page.wait_for_selector('.sheet .check')
    page.screenshot(path=f'{SHOTS}/10-pacchetto.png')
    page.locator('.sheet [type="submit"]').click()
    page.wait_for_function("(document.querySelector('.sheet [data-st]') || {}).textContent?.includes('Salvo i file')", timeout=20000)
    page.wait_for_selector('.sheet-backdrop', state='detached', timeout=30000)
    page.wait_for_timeout(500)
    names = [d.suggested_filename for d in got]
    want = js(page, "async (m, id) => { const R = await import('./js/report.js'); const s = await m.getMatchState(id); return R.packItems(s.match, s.units, s.events, s.rep).map((f) => f.name); }", m2)
    check(names[:-1] == want and names[-1] == 'BR_Veloce_scaletta.txt' and sum('_foto' in n for n in names) == 8, f'{len(names)} file salvati in ordine')
    for d in got:
        if 'finale' in d.suggested_filename or 'Guerrieri_mod5' in d.suggested_filename:
            d.save_as(f'{SHOTS}/{d.suggested_filename}')
    check(not errors, f'nessun errore in console: {errors[:3]}')
    browser.close()

print(f'\n{len(fails)} controlli falliti: {fails}' if fails else '\nTutti i controlli passati')
sys.exit(1 if fails else 0)
