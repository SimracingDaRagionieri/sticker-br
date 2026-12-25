#!/usr/bin/env python3
"""Prova dell'interfaccia del Passo 23 (importa lista, armi e azioni pronte al Tavolo di 40k e The Old World) in Chrome headless.

  python3 tests/ui-lista-test.py [cartella_screenshot]
"""
import http.server
import os
import re
import socketserver
import subprocess
import sys
import threading

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SHOTS = sys.argv[1] if len(sys.argv) > 1 else '/tmp/shots-lista'
os.makedirs(SHOTS, exist_ok=True)
sample = lambda k: subprocess.run(['node', os.path.join(ROOT, 'tests/listsample.mjs'), k], capture_output=True, text=True, check=True).stdout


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
    ids = js(page, """async (m) => { const out = {}; for (const g of await m.listGames())
      out[g.name] = await m.createMatch({ gameId: g.id, name: 'Prova', sides: [{ player: 'Manu' }, { player: 'Luca' }] }); return out; }""")
    m40, tow = ids['Warhammer 40,000'], ids['The Old World']

    def go(mid):
        page.goto(BASE + f'#/log?m={mid}')
        page.wait_for_selector('.lg-score')

    def closed():
        page.wait_for_selector('.sheet-backdrop', state='detached')
        page.wait_for_timeout(250)

    def paste(side, text):
        page.locator(f'.lg-roster-side [data-act="roster-import"][data-side="{side}"]').click()
        page.locator('.sheet textarea').fill(text)
        page.locator('.sheet [type="submit"]').click()
        page.wait_for_selector('.sheet [data-units]')
        page.wait_for_timeout(300)

    units = lambda mid: js(page, "async (m, id) => (await m.listMatchUnits(id)).map((u) => ({ side: u.side, name: u.name, note: u.note, weapons: u.weapons || [] }))", mid)
    moments = lambda mid: js(page, "async (m, id) => (await m.listMatchEvents(id)).filter((e) => e.type === 'moment')", mid)
    act = lambda t: page.locator('[data-qaction]', has_text=t).first
    gun = lambda t: page.locator('[data-qweapon]', has_text=t).first
    tile = lambda f, t: page.locator(f'[data-tiles="{f}"] [data-quick]', has_text=re.compile('^' + t)).first

    print('1) importa e correggi')
    go(m40)
    paste(0, sample('40k'))
    check(page.locator('.li-unit').count() == 6, 'sei unita\' lette')
    page.screenshot(path=f'{SHOTS}/01-controlla.png')
    cam = page.locator('.li-unit').nth(5)
    cam.locator('.chip', has_text='Piedi').click()
    cam.locator('[data-new]').fill('Lama')
    cam.locator('[data-new]').press('Enter')
    page.wait_for_selector('.li-unit .chip:has-text("Lama")')
    page.locator('.li-unit').nth(5).locator('[data-name]').fill('Robot')
    page.locator('.li-unit').nth(4).locator('[data-use]').click()
    page.locator('.sheet [data-ok]').click()
    closed()
    u = units(m40)
    check([x['name'] for x in u] == ['Capo Corazzato', 'Picchiatori 1', 'Meccanico', 'Truppa', 'Robot'], f'unita\' tolta e rinominata: {[x["name"] for x in u]}')
    check(u[4]['weapons'] == ['Cannone', 'Lama'] and u[0]['note'] == 'con Picchiatori', 'arma spenta, arma aggiunta, nota delle aggregate')
    check(js(page, "async (m, id) => (await m.getMatch(id)).sides[0].factionName", m40) == 'Esercito Finto', 'fazione presa dalla lista')
    paste(0, sample('40k'))
    page.locator('[data-replace]').check()
    page.locator('.sheet [data-ok]').click()
    closed()
    check(len(units(m40)) == 6, 'reimportata al posto di quella di prima')
    paste(1, 'Nemico A: spada\nNemico B')
    page.locator('.sheet [data-ok]').click()
    closed()

    print('1b) lista da PDF')
    maker = ctx.new_page()
    def pdf(html):
        maker.set_content(html)
        return {'name': 'lista.pdf', 'mimeType': 'application/pdf', 'buffer': maker.pdf(format='A4')}
    mpdf = js(page, "async (m, id) => { const g = (await m.getMatch(id)).gameId; return m.createMatch({ gameId: g, name: 'Pdf', sides: [{ player: 'Manu' }, { player: 'Luca' }] }); }", m40)
    go(mpdf)
    check(page.locator('.lg-grid [data-act="roster-import"]').all_inner_texts() == ['Importa lista di Manu', 'Importa lista di Luca'], 'tasti delle liste in cima')
    page.wait_for_timeout(300)
    page.screenshot(path=f'{SHOTS}/06-dove.png')
    page.locator('.lg-grid [data-act="roster-import"][data-side="0"]').click()
    page.wait_for_selector('.sheet [data-pdf]')
    page.wait_for_timeout(300)
    page.screenshot(path=f'{SHOTS}/07-incolla.png')

    def load(f):
        with page.expect_file_chooser() as fc:
            page.locator('.sheet [data-pdf]').click()
        fc.value.set_files(f)
    load(pdf('<svg width=200 height=200><rect width=200 height=200 fill=red /></svg>'))
    page.wait_for_function("document.querySelector('.sheet [data-status]').textContent.includes('non c\\'è testo')")
    load({'name': 'finto.pdf', 'mimeType': 'application/pdf', 'buffer': b'non sono un pdf'})
    page.wait_for_function("document.querySelector('.sheet [data-status]').textContent.includes('Non riesco')")
    check(page.locator('.sheet [data-pdf]').is_enabled(), 'PDF senza testo o rotto: lo dice e si riprova')
    load(pdf('<body style="font-family:Georgia"><h1>La mia lista (300 points)</h1><h2>CHARACTERS</h2><h3>Capo Corazzato (100 points)</h3><ul><li>1x Pistolone</li><li>1x Ascia Grande</li></ul><h2>BATTLELINE</h2><h3>Truppa (200 points)</h3><ul><li>9x Soldato<ul><li>9x Mannaia</li><li>1x Lanciarazzi</li></ul></li></ul>'))
    page.wait_for_selector('.sheet [data-units]')
    page.locator('.sheet [data-ok]').click()
    closed()
    u = units(mpdf)
    check([(x['name'], x['weapons']) for x in u] == [('Capo Corazzato', ['Pistolone', 'Ascia Grande']), ('Truppa', ['Mannaia', 'Lanciarazzi'])], f'lista letta dal PDF: {u}')
    check(page.locator('.lg-grid [data-act="roster-import"]').all_inner_texts() == ['Importa lista di Luca'], 'in cima resta solo la lista che manca')
    maker.close()
    go(m40)

    print('2) al tavolo: unita\', azione, armi, appunto')
    page.locator('[data-act="start"][data-side="0"]').click()
    page.wait_for_selector('[data-quick-panel]')
    check(page.locator('[data-qaction]').count() == 0, 'azioni solo dopo aver scelto chi agisce')
    tile('unit', 'Truppa').click()
    check(page.locator('[data-qaction]').all_inner_texts()[:5] == ['Movimento', 'Avanzata', 'Ripiegamento', 'Arrivo dalle riserve', 'Tiro'], 'azioni pronte in ordine di fase')
    act('Avanzata').click()
    page.locator('[data-result="only"]').click()
    page.wait_for_selector('[data-phase="move"][aria-pressed="true"]')
    page.wait_for_selector('[data-quick-panel] .on', state='detached')
    tile('unit', 'Truppa').click()
    act('Tiro').click()
    gun('Pistola').click()
    gun('Lanciarazzi').click()
    page.locator('[data-quick-text]').fill('Che mira!')
    tile('target', 'Nemico A').click()
    check(page.locator('[data-quick-text]').input_value() == 'Che mira!', 'l\'appunto resta mentre si scelgono le altre cose')
    page.evaluate('scrollTo(0, 0)')
    page.screenshot(path=f'{SHOTS}/02-tavolo.png', full_page=True)
    page.locator('[data-result="4"]').click()
    page.wait_for_selector('[data-phase="shoot"][aria-pressed="true"]')
    page.wait_for_selector('[data-quick-panel] .on', state='detached')
    e = moments(m40)
    check(e[0]['data']['actionName'] == 'Avanzata' and e[0]['data']['phase'] == 'move' and e[0]['actionId'], 'azione senza bersaglio')
    check(e[1]['data']['weapons'] == ['Pistola', 'Lanciarazzi'] and e[1]['data']['result'] == {'models': 4} and e[1]['note'] == 'Che mira!', f'azione completa: {e[1]["data"]}')
    check('Truppa con Pistola, Lanciarazzi contro Nemico A' in page.locator('.mo-item').inner_text(), 'testo dell\'ultimo momento')

    print('3) salvarne altre')
    tile('unit', 'Camminatore').click()
    page.locator('[data-act="action-new"]').click()
    page.locator('.sheet [name="name"]').fill('Calpesta')
    page.locator('.sheet [type="submit"]').click()
    closed()
    check(act('Calpesta').get_attribute('aria-pressed') == 'true', 'azione nuova gia\' scelta')
    page.locator('[data-act="weapons"]').click()
    page.locator('.sheet textarea').press('Control+End')
    page.locator('.sheet textarea').type('Coda')
    page.locator('.sheet [type="submit"]').click()
    closed()
    check(gun('Coda').get_attribute('aria-pressed') == 'true', 'arma nuova gia\' scelta')
    page.locator('[data-result="only"]').click()
    page.wait_for_selector('[data-quick-panel] .on', state='detached')
    e = moments(m40)[2]
    check(e['data']['phase'] == 'shoot' and e['data']['actionName'] == 'Calpesta' and e['data']['weapons'] == ['Coda'], 'azione senza fase: vale la fase scelta')
    m2 = js(page, "async (m, id) => m.duplicateMatchRoster(id)", m40)
    go(m2)
    page.locator('[data-act="start"][data-side="0"]').click()
    tile('unit', 'Camminatore').click()
    check(act('Calpesta').count() == 1 and gun('Coda').count() == 1, 'nella partita dopo: azione e armi ci sono ancora')

    print('4) correggere dopo, sticker, riepilogo')
    page.goto(BASE + f'#/log?m={m40}&v=mom')
    page.locator('.mo-item').nth(1).click()
    page.wait_for_selector('.sheet [data-what]')
    page.locator('.sheet [data-weapon="Pistola"]').click()
    page.locator('.sheet [data-action]', has_text='Overwatch').click()
    page.wait_for_timeout(300)
    page.locator('.sheet [data-what]').scroll_into_view_if_needed()
    page.screenshot(path=f'{SHOTS}/03-pannello.png')
    page.locator('.sheet [data-end="save"]').click()
    closed()
    e = moments(m40)[1]
    check(e['data']['actionName'] == 'Overwatch' and e['data']['weapons'] == ['Lanciarazzi'] and e['data']['result']['models'] == 4, 'azione e armi corrette dal pannello')
    page.locator('[data-act="outline"]').click()
    check('Overwatch: Truppa con Lanciarazzi contro Nemico A, 4 modelli persi. «Che mira!»' in page.locator('[data-copy-area]').input_value(), 'scaletta')
    page.locator('.sheet [data-cancel]').click()
    closed()
    page.locator('.mo-item').first.click()
    page.locator('[data-end="sticker"]').click()
    page.wait_for_function("location.hash.startsWith('#/anteprima')")
    page.wait_for_timeout(900)
    page.screenshot(path=f'{SHOTS}/04-sticker.png')

    print('5) The Old World e Kill Team')
    go(tow)
    paste(0, sample('tow'))
    page.screenshot(path=f'{SHOTS}/05-old-world.png')
    page.locator('.sheet [data-ok]').click()
    closed()
    u = units(tow)
    check([x['name'] for x in u] == ['Capo Finto', 'Guerrieri Finti 1', 'Guerrieri Finti 2'] and u[1]['weapons'] == ['Hand weapons', 'Thrusting spears'], f'lista di The Old World: {u}')
    page.locator('[data-act="start"][data-side="0"]').click()
    tile('unit', 'Capo Finto').click()
    check(act('Magia').count() == 1 and act('Marcia').count() == 1 and act('Overwatch').count() == 0, 'azioni di The Old World')
    page.locator('.lg-roster-side [data-act="roster-import"][data-side="1"]').click()
    page.locator('.sheet textarea').fill('---')
    page.locator('.sheet [type="submit"]').click()
    page.wait_for_selector('.sheet [data-units]', state='attached')
    check('Non ho trovato' in page.locator('[data-count]').inner_text() and page.locator('.sheet [data-ok]').is_disabled(), 'testo che non e\' una lista')
    page.locator('.sheet [data-cancel]').click()
    closed()
    go(ids['Kill Team'])
    n = js(page, "async (m, id) => (await m.listActions((await m.getMatch(id)).gameId)).length", ids['Kill Team'])
    check(page.locator('[data-act="roster-import"]').count() == 0 and n == 8, 'Kill Team: tutto come prima')
    check(not errors, f'nessun errore in console: {errors}')
    browser.close()
srv.shutdown()
print(f'\n{len(fails)} controlli falliti: {fails}' if fails else '\nTutti i controlli passati')
sys.exit(1 if fails else 0)
