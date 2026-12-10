#!/usr/bin/env python3
"""Prova dell'interfaccia del Passo 18 (import dalla KT Companion) in Chrome headless (Playwright), service worker bloccato.

  python3 tests/ui-ktcimport-test.py [cartella_screenshot]

File di prova da tests/ktcsample.mjs (nomi inventati). Controlla: scelta della partita, proposte di squadra e operativi
dai nomi inglesi, riepilogo, partita creata (rosa, voci, ferite, punti, origine), cronologia, sticker, reimport, file sbagliato.
"""
import http.server
import os
import socketserver
import sys
import threading

from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
SHOTS = sys.argv[1] if len(sys.argv) > 1 else '/tmp/shots-ktc'
os.makedirs(SHOTS, exist_ok=True)


class Quiet(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=ROOT, **k)

    def log_message(self, *a):
        pass

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()


class Srv(socketserver.ThreadingTCPServer):
    allow_reuse_address = True


srv = Srv(('127.0.0.1', 0), Quiet)
BASE = f'http://127.0.0.1:{srv.server_address[1]}/'
threading.Thread(target=srv.serve_forever, daemon=True).start()

fails = []


def check(cond, msg):
    print(('  ok   ' if cond else '  FAIL ') + msg)
    if not cond:
        fails.append(msg)


def js(page, code, arg=None):
    return page.evaluate("async (arg) => { const m = await import('./js/db.js'); await m.ready(); return await (" + code + ")(m, arg); }", arg)


def new_page(ctx):
    page = ctx.new_page()
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
    page.errors = errors
    return page


def sheet_wait(page):
    page.wait_for_selector('.sheet', state='visible')


def sheet_gone(page):
    page.wait_for_selector('.sheet-backdrop', state='detached')


def pick(page, value):
    sheet_wait(page)
    page.locator(f'.sheet [data-pick="{value}"]').click()


def keypad(page, n):
    sheet_wait(page)
    for ch in str(n):
        page.locator(f'.sheet [data-key="{ch}"]').click()
    page.locator('.sheet [data-ok]').click()


def form(page, wait=True, **vals):
    sheet_wait(page)
    for name, v in vals.items():
        el = page.locator(f'.sheet [name="{name}"]')
        if el.evaluate('e => e.tagName') == 'SELECT':
            el.select_option(str(v))
        else:
            el.fill(str(v))
    page.locator('.sheet button[type=submit]').click()
    if wait:
        sheet_gone(page)


def checks(page, labels):
    sheet_wait(page)
    for lb in labels:
        page.locator('.sheet .check', has_text=lb).locator('input').check()
    page.locator('.sheet button[type=submit]').click()
    sheet_gone(page)


def tap(page, act, **attrs):
    sel = f'[data-act="{act}"]' + ''.join(f'[data-{k}="{v}"]' for k, v in attrs.items())
    page.locator(sel).first.click()


def menu_item(page, label):
    sheet_wait(page)
    page.locator('.sheet-menu button', has_text=label).first.click()


def settle(page):
    """Aspetta che la schermata abbia finito di ridisegnarsi dopo un'azione."""
    page.wait_for_function("document.querySelector('.lg-top') !== null")
    page.wait_for_timeout(120)



import json
import subprocess
import tempfile

SAMPLE = os.path.join(tempfile.mkdtemp(), 'sticker-br-partita.json')
with open(SAMPLE, 'w') as fh:
    fh.write(subprocess.check_output(['node', os.path.join(HERE, 'ktcsample.mjs')], text=True))


def evs(page, mid):
    return js(page, """async (m, id) => {
      const st = await m.getMatchState(id);
      const nm = (i) => { const u = st.units.find((x) => x.id === i); return u ? u.name : null; };
      return {
        match: { mode: st.match.mode, status: st.match.status, mission: st.match.mission, sides: st.match.sides, source: st.match.source, turnLabel: st.match.turnLabel, notes: st.match.notes },
        units: st.units.map((u) => [u.side, u.name, u.maxWounds, u.unitId]),
        events: st.events.map((e) => [e.type, nm(e.unitRef), nm(e.targetRef), e.data.amount ?? e.data.points ?? null]),
        left: Object.fromEntries([...st.rep.units.values()].map((u) => [u.name, u.left])),
        score: st.rep.score, turn: st.rep.turn, warnings: st.rep.warnings.map((w) => w.code)
      };
    }""", mid)


def open_import(page):
    page.goto(BASE + '#/log')
    page.wait_for_selector('[data-import]')
    with page.expect_file_chooser() as fc:
        page.locator('[data-import]').click()
    fc.value.set_files(SAMPLE)


with sync_playwright() as pw:
    browser = pw.chromium.launch()
    ctx = browser.new_context(viewport={'width': 412, 'height': 900}, device_scale_factor=2, service_workers='block')
    page = new_page(ctx)
    page.goto(BASE + '#/libreria')
    page.wait_for_selector('h1')

    print('1) Libreria: una squadra con i nomi inglesi del file (nomi inventati)')
    ids = js(page, """async (m) => {
      const kt = (await m.listGames()).find((g) => g.name === 'Kill Team');
      const f = await m.addFaction(kt.id, 'Iron Wardens');
      const cap = await m.addUnit(f, 'Warden Captain');
      const gun = await m.addUnit(f, 'Warden Gunner');
      await m.addUnit(f, 'Warden Medic');
      return { kt: kt.id, f, cap, gun };
    }""")

    print('2) Log > Importa dalla KT Companion: scelta della partita')
    open_import(page)
    sheet_wait(page)
    labels = page.locator('.sheet .pick-label').all_inner_texts()
    check(labels == ['Manu (Iron Wardens) vs Leo (Ash Stalkers)', 'Manu (Iron Wardens) vs Vando (Ash Stalkers)'], f'due partite, nomi inglesi: {labels}')
    page.wait_for_timeout(500)
    page.screenshot(path=os.path.join(SHOTS, 'ktc-1-scelta.png'))
    pick(page, '1')

    print('3) Squadre: proposta automatica dal nome inglese')
    sheet_wait(page)
    check(page.locator('.sheet [name="f0"]').input_value() == str(ids['f']), 'lato A: Iron Wardens proposta')
    check(page.locator('.sheet [name="f1"]').input_value() == '', 'lato B: nessuna squadra in Libreria -> solo il nome')
    page.wait_for_timeout(500)
    page.screenshot(path=os.path.join(SHOTS, 'ktc-2-squadre.png'))
    form(page, wait=False)

    print('4) Operativi: proposte dalla Libreria')
    page.wait_for_selector('.sheet [name="A:a1"]')
    vals = [page.locator(f'.sheet [name="A:{k}"]').input_value() for k in ['a1', 'a2', 'a3']]
    check(vals == [str(ids['cap']), str(ids['gun']), str(ids['gun'])], f'Captain e i due Gunner abbinati: {vals}')
    check(page.locator('.sheet [name="B:b1"]').count() == 0, 'lato B senza squadra: niente domande')
    page.wait_for_timeout(500)
    page.screenshot(path=os.path.join(SHOTS, 'ktc-3-operativi.png'))
    form(page, wait=False)

    print('5) Riepilogo e import')
    sheet_wait(page)
    txt = page.locator('.sheet').inner_text()
    check('5 operativi' in txt and 'dedotto' in txt and 'Azioni e armi' in txt, 'riepilogo con conteggi e avvisi')
    page.wait_for_timeout(500)
    page.screenshot(path=os.path.join(SHOTS, 'ktc-4-riepilogo.png'))
    page.locator('.sheet button.primary').click()
    page.wait_for_function("location.hash.includes('v=cron')")
    settle(page)
    page.wait_for_timeout(300)
    page.screenshot(path=os.path.join(SHOTS, 'ktc-5-cronologia.png'), full_page=True)
    mid = int(page.evaluate("new URLSearchParams(location.hash.split('?')[1]).get('m')"))
    st = evs(page, mid)
    check(st['match']['mode'] == 'rebuild' and st['match']['status'] == 'done', 'partita in ricostruzione, terminata')
    check(st['match']['mission'] == 'Zona Rossa · Prendi il Centro' and st['match']['turnLabel'] == 'Turning Point', f'missione ed etichetta: {st["match"]["mission"]}')
    check([(s['player'], s['factionName'], s['factionId']) for s in st['match']['sides']] == [('Manu', 'Iron Wardens', ids['f']), ('Vando', 'Ash Stalkers', None)], f'lati: {st["match"]["sides"]}')
    check(st['match']['source'] == {'app': 'kill-team-companion', 'id': 'g1'}, 'origine salvata')
    check(st['units'] == [[0, 'Warden Captain', 12, ids['cap']], [0, 'Warden Gunner', 9, ids['gun']], [0, 'Warden Gunner 2', 9, ids['gun']], [1, 'Stalker Chief', 10, None], [1, 'Stalker Blade', 8, None]], f'rosa: {st["units"]}')
    check(len(st['events']) == 19 and st['turn'] == 2, f'19 voci, 2 turni ({len(st["events"])})')
    check(st['events'][4] == ['damage', 'Warden Captain', 'Stalker Blade', 3], f'danno con attaccante dedotto: {st["events"][4]}')
    check(st['left']['Stalker Blade'] == 0 and st['left']['Warden Gunner'] == 5, f'ferite rimaste: {st["left"]}')
    check(st['score'] == [5, 1], f'punti {st["score"]}')
    check(st['warnings'] == [], f'nessun avviso: {st["warnings"]}')
    cron = page.locator('main').first.inner_text()
    check('Warden Captain attacca Stalker Blade' in cron and 'Stalker Blade è incapacitato' in cron, 'cronologia leggibile')

    print('6) Sticker della partita')
    n = js(page, """async (m, id) => {
      const LS = await import('./js/logsticker.js');
      const st = await m.getMatchState(id);
      const items = LS.buildItems(st.match, st.units, st.events, st.rep);
      return { n: items.length, img: items.filter((x) => x.type === 'activation' && x.unitLibId).length };
    }""", mid)
    check(n['n'] == 12, f'12 sticker dal log ({n["n"]})')
    check(n['img'] == 3, 'attivazioni del lato A collegate alle miniature della Libreria (immagini)')

    print('7) Reimport della stessa partita: avviso')
    open_import(page)
    pick(page, '1')
    sheet_wait(page)
    check('già importata' in page.locator('.sheet').inner_text(), 'avviso "Partita già importata"')
    page.locator('.sheet [data-cancel]').first.click()
    sheet_gone(page)

    print('8) File sbagliato')
    bad = os.path.join(os.path.dirname(SAMPLE), 'altro.json')
    with open(bad, 'w') as fh:
        fh.write('{"app":"sticker-br"}')
    page.goto(BASE + '#/log')
    page.wait_for_selector('[data-import]')
    with page.expect_file_chooser() as fc:
        page.locator('[data-import]').click()
    fc.value.set_files(bad)
    sheet_wait(page)
    check('Non è un file della KT Companion' in page.locator('.sheet').inner_text(), 'file di un\'altra app: messaggio chiaro')
    page.screenshot(path=os.path.join(SHOTS, 'ktc-6-lista.png'))

    print('9) errori in console')
    check(not page.errors, f'nessun errore: {page.errors}')
    browser.close()

srv.shutdown()
print('\nTUTTO OK' if not fails else f'\n{len(fails)} FALLITI')
sys.exit(1 if fails else 0)
