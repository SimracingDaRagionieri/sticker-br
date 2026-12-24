#!/usr/bin/env python3
"""Prova dell'interfaccia del Passo 20 ("Scatta" per 40k e The Old World) in Chrome headless, service worker bloccato.

  python3 tests/ui-scatta-test.py [cartella_screenshot]

La fotocamera vera non si puo' provare qui: si controlla che il selettore la chieda (capture) e gli si passa una foto finta.
"""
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
    page.wait_for_function("document.querySelector('[data-view=mom]').textContent.includes('(4)')")
    check(len(moments()) == 5, 'tre foto insieme = tre momenti da completare')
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
    check('Luca' in page.locator('.mo-chi').inner_text(), 'Chi = unita\' di chi e\' di turno')
    page.locator('[data-swap]').click()
    check('Manu' in page.locator('.mo-chi').inner_text(), 'Scambia: agisce l\'altro lato')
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
    check(not errors, f'nessun errore in console: {errors[:3]}')
    browser.close()

print(f'\n{len(fails)} controlli falliti: {fails}' if fails else '\nTutti i controlli passati')
sys.exit(1 if fails else 0)
