#!/usr/bin/env python3
"""Prova dell'interfaccia del Passo 19 (foto prima/dopo per l'animazione) in Chrome headless, service worker bloccato.

  python3 tests/ui-foto-test.py [cartella_screenshot]

La condivisione vera di Android non si puo' provare qui: navigator.share e' sostituito e se ne controllano gli argomenti.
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
SHOTS = sys.argv[1] if len(sys.argv) > 1 else '/tmp/shots-foto'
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


def add_photo(page, slot, data):
    with page.expect_file_chooser() as fc:
        page.locator(f'[data-pick="{slot}"]').click()
    fc.value.set_files({'name': 'foto.png', 'mimeType': 'image/png', 'buffer': data})


def images(page):
    return js(page, "async (m) => (await m.db.images.toArray()).filter((i) => i.kind === 'photo').map((i) => ({ w: i.width, h: i.height, t: i.blob.type, thumb: !!i.thumb }))")


with sync_playwright() as pw:
    browser = pw.chromium.launch()
    ctx = browser.new_context(viewport={'width': 412, 'height': 900}, device_scale_factor=2, service_workers='block', accept_downloads=True)
    ctx.add_init_script("""window.__shared = []; window.__clip = [];
      navigator.canShare = () => true;
      navigator.share = async (d) => { window.__shared.push({ text: d.text, active: navigator.userActivation.isActive, files: d.files.map((f) => [f.name, f.type, f.size]) }); };
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t) => { window.__clip.push(t); } } });""")
    page = ctx.new_page()
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
    page.goto(BASE + '#/log')
    page.wait_for_selector('h1')
    ids = js(page, """async (m) => {
      const kt = (await m.db.games.toArray()).find((g) => g.name === 'Kill Team');
      const mid = await m.createMatch({ gameId: kt.id, name: 'Prova Foto', sides: [{ player: 'Vando', factionName: 'A' }, { player: 'Manu', factionName: 'B' }] });
      const a = await m.addMatchUnit(mid, { side: 0, name: 'Sergeant', maxWounds: 10 }), b = await m.addMatchUnit(mid, { side: 1, name: 'Boss', maxWounds: 12 });
      const add = (e) => m.addMatchEvent(mid, e);
      await add({ type: 'turn-start', data: {} });
      const act = await add({ type: 'activation', unitRef: a });
      const mv = await add({ type: 'action', unitRef: a, data: { actionName: 'Reposition', source: act } });
      const sh = await add({ type: 'action', unitRef: a, data: { actionName: 'Shoot', source: act } });
      const at = await add({ type: 'attack', unitRef: a, targetRef: b, data: { weaponName: 'Bolt rifle', source: sh } });
      await add({ type: 'damage', unitRef: a, targetRef: b, data: { amount: 3, source: at } });
      return { mid, mv, sh };
    }""")

    def open_sheet(i):
        page.locator(f'[data-ev="{i}"]').click()
        page.locator('.sheet-menu button', has_text='Foto e animazione').click()
        page.wait_for_selector('[data-prompt]')

    def toggle(label):
        page.locator('[data-act="match-menu"]').click()
        page.locator('.sheet-menu button', has_text=label).click()
        page.wait_for_selector('.sheet-backdrop', state='detached')
        page.wait_for_timeout(300)
    print('0) Kill Team: foto spente in partenza (v30), come prima del Passo 19; foto gia\' salvate intatte')
    js(page, "async (m, a) => { await m.setEventPhoto(a.mv, 'before', { blob: new Blob(['x']), width: 1, height: 1 }); }", ids)
    page.goto(BASE + f'#/log?m={ids["mid"]}&v=cron')
    page.wait_for_selector('.lg-ev')
    check(page.locator('.lg-photos').count() == 0, 'nessun segno delle foto')
    page.locator('[data-ev="2"]').click()
    page.wait_for_selector('.sheet-menu')
    check(page.locator('.sheet-menu button').all_inner_texts() == ['Crea sticker', 'Modifica', 'Elimina'], 'menu della voce come una volta')
    page.locator('.sheet-cancel').click()
    page.wait_for_selector('.sheet-backdrop', state='detached')
    page.locator('[data-view="tavolo"]').click()
    page.locator('[data-recent] [data-ev="2"]').click()
    page.wait_for_selector('.sheet-menu')
    check(page.locator('.sheet-menu button').all_inner_texts() == ['Crea sticker', 'Modifica', 'Elimina'], 'ultime voci toccabili, senza foto')
    page.screenshot(path=f'{SHOTS}/00-kill-team-spento.png')
    page.locator('.sheet-cancel').click()
    page.wait_for_selector('.sheet-backdrop', state='detached')
    toggle('Attiva foto e animazione per Kill Team')
    page.locator('[data-view="cron"]').click()
    check(page.locator('.lg-photos').count() == 1, 'attivando, la foto salvata prima ricompare')
    js(page, "async (m, a) => { await m.setEventPhoto(a.mv, 'before', null); }", ids)

    print('1) voci e pannello')
    page.goto(BASE + f'#/log?m={ids["mid"]}&v=cron')
    page.wait_for_selector('.lg-ev')
    page.locator('[data-ev="1"]').click()
    page.wait_for_selector('.sheet-menu')
    check(page.locator('.sheet-menu button', has_text='Foto').count() == 0, 'attivazione: niente foto')
    page.locator('.sheet-cancel').click()
    open_sheet(2)
    check(page.locator('[data-share]').is_disabled() and page.locator('[data-save]').is_disabled(), 'senza foto: Condividi e Salva spenti')

    print('2) due foto, testo e condivisione')
    add_photo(page, 'before', png(2400, 1350, .1))
    page.wait_for_selector('[data-slot="before"] img')
    check('questa immagine come fotogramma iniziale' in page.locator('[data-prompt]').input_value(), 'solo Prima: testo per una foto')
    add_photo(page, 'after', png(2400, 1350, .7))
    page.wait_for_selector('[data-slot="after"] img')
    page.wait_for_function("[...document.querySelectorAll('.ph-img img')].every((i) => i.naturalWidth > 0)")
    text = page.locator('[data-prompt]').input_value()
    check('fotogramma finale' in text and '«Sergeant» si sposta' in text, 'Reposition: ' + text[:90])
    im = images(page)
    check(len(im) == 2 and all(i == {'w': 2400, 'h': 1350, 't': 'image/png', 'thumb': True} for i in im), f'foto originali, non ridotte: {im}')
    same = page.evaluate("async (n) => { const D = await import('./js/db.js'); const r = (await D.db.images.toArray()).filter((i) => i.kind === 'photo'); return r[0].blob.size === n; }", len(png(2400, 1350, .1)))
    check(same, 'byte della foto identici al file scelto')
    page.screenshot(path=f'{SHOTS}/01-foto-reposition.png')
    page.locator('[data-share]').click()
    page.wait_for_function('window.__shared.length === 1')
    sh = page.evaluate('window.__shared[0]')
    check([f[0] for f in sh['files']] == ['BR_Prova-Foto_003_1-prima.png', 'BR_Prova-Foto_003_2-dopo.png'], f'due file nell\'ordine: {sh["files"]}')
    check(sh['text'] == text and page.evaluate('window.__clip[0]') == text and sh['active'], 'testo condiviso e copiato, tocco ancora valido')
    got = []
    page.on('download', lambda d: got.append(d.suggested_filename))
    page.locator('[data-save]').click()
    page.wait_for_timeout(1500)
    check(got == ['BR_Prova-Foto_003_1-prima.png', 'BR_Prova-Foto_003_2-dopo.png'], f'Salva: due file in Download {got}')
    check(page.evaluate('window.__clip') == [text, text], 'Salva copia anche il testo')
    check('testo copiato' in page.locator('body').inner_text(), 'avviso: foto salvate, testo copiato')
    site = page.locator('[data-site]')
    check(site.get_attribute('href') == 'https://higgsfield.ai/' and site.get_attribute('target') == '_blank', 'Apri Higgsfield in una scheda a parte')

    print('3) testo modificato, resta dopo la chiusura; Riscrivi testo')
    page.locator('[data-prompt]').fill('Testo mio')
    page.locator('.sheet-cancel').click()
    page.wait_for_selector('.sheet-backdrop', state='detached')
    page.wait_for_selector('.lg-photos')
    check('2' in page.locator('[data-ev="2"] .lg-photos').inner_text(), 'la voce mostra 2 foto')
    page.screenshot(path=f'{SHOTS}/02-cronologia.png')
    page.reload()
    page.wait_for_selector('.lg-ev')
    open_sheet(2)
    check(page.locator('[data-prompt]').input_value() == 'Testo mio' and page.locator('.ph-img img').count() == 2, 'testo e foto ritrovati dopo il ricaricamento')
    page.locator('[data-auto]').click()
    check(page.locator('[data-prompt]').input_value() == text, 'Riscrivi testo: torna quello automatico')
    page.locator('[data-drop="after"]').click()
    page.wait_for_function("document.querySelectorAll('.ph-img img').length === 1")
    check(len(images(page)) == 1, 'Togli elimina la foto dal database')
    add_photo(page, 'before', png(800, 600, .5))
    page.wait_for_timeout(500)
    check([i['w'] for i in images(page)] == [800], 'Cambia sostituisce, foto piccola non ingrandita')
    page.locator('.sheet-cancel').click()
    page.wait_for_selector('.sheet-backdrop', state='detached')

    print('3b) interruttore per gioco: nasconde senza cancellare')
    n_ev = js(page, "async (m) => m.db.matchEvents.count()")
    toggle('Disattiva foto e animazione per Kill Team')
    check(page.locator('.lg-photos').count() == 0, 'disattivate: nessun segno nella cronologia')
    page.locator('[data-ev="2"]').click()
    page.wait_for_selector('.sheet-menu')
    check(page.locator('.sheet-menu button').all_inner_texts() == ['Crea sticker', 'Modifica', 'Elimina'], 'menu della voce come prima')
    page.locator('.sheet-cancel').click()
    page.wait_for_selector('.sheet-backdrop', state='detached')
    check(len(images(page)) == 1 and js(page, "async (m) => m.db.matchEvents.count()") == n_ev, 'foto e voci intatte')
    check(js(page, "async (m) => { const g = (await m.listGames()).find((x) => x.name !== 'Kill Team'); return m.photosEnabled(g.id, g.name); }"), 'gli altri giochi restano attivi')
    toggle('Attiva foto e animazione per Kill Team')
    check(page.locator('.lg-photos').count() == 1, 'riattivate: la foto ricompare')

    print('3c) le ultime voci del Tavolo aprono lo stesso menu')
    page.locator('[data-view="tavolo"]').click()
    page.locator('[data-recent] [data-ev="2"]').click()
    page.wait_for_selector('.sheet-menu')
    check(page.locator('.sheet-menu button').all_inner_texts() == ['Crea sticker', 'Foto e animazione…', 'Modifica', 'Elimina'], 'menu completo dal Tavolo')
    page.locator('.sheet-cancel').click()
    page.wait_for_selector('.sheet-backdrop', state='detached')
    page.screenshot(path=f'{SHOTS}/04-tavolo.png')
    page.locator('[data-view="cron"]').click()

    print('4) tiro, modifica della voce, backup ed eliminazione')
    open_sheet(3)
    add_photo(page, 'before', png(1600, 900, .2))
    page.wait_for_selector('[data-slot="before"] img')
    add_photo(page, 'after', png(1600, 900, .2))
    page.wait_for_selector('[data-slot="after"] img')
    t = page.locator('[data-prompt]').input_value()
    check('spara a «Boss» con Bolt rifle' in t and '3 ferite' in t, 'Shoot: bersaglio, arma, danni')
    page.screenshot(path=f'{SHOTS}/03-foto-shoot.png')
    page.locator('.sheet-cancel').click()
    page.wait_for_selector('.sheet-backdrop', state='detached')
    js(page, "async (m, a) => { await m.updateMatchEvent(a.sh, { note: 'x' }); }", ids)
    check(js(page, "async (m, a) => Object.keys((await m.getMatchEvent(a.sh)).photos).length", ids) == 2, 'modificare la voce non perde le foto')
    back = page.evaluate("""async () => { const B = await import('./js/backup.js'); const D = await import('./js/db.js');
      const r = await B.exportBackup(); const p = await B.readBackup(r.blob); const ph = p.tables.images.filter((i) => i.kind === 'photo');
      const e = p.tables.matchEvents.find((x) => x.photos && x.photos.after); return { n: ph.length, blob: ph.every((i) => i.blob instanceof Blob && i.blob.size > 0), ok: ph.some((i) => i.id === e.photos.after) }; }""")
    check(back == {'n': 3, 'blob': True, 'ok': True}, f'backup riletto con foto e collegamenti: {back}')
    js(page, "async (m, a) => { await m.deleteMatchEvent(a.sh); }", ids)
    check(len(images(page)) == 1, 'eliminare l\'azione elimina le sue foto')
    js(page, "async (m, a) => { await m.undoMatchEvent(a.mid); }", ids)
    check(len(images(page)) == 0, 'Annulla ultima voce elimina le sue foto')
    js(page, """async (m, a) => { const s = await m.getMatchState(a.mid); const e = await m.addMatchEvent(a.mid, { type: 'action', unitRef: s.units[0].id, data: { actionName: 'Dash' } });
      await m.setEventPhoto(e, 'before', { blob: new Blob(['x']), width: 1, height: 1 }); await m.deleteMatch(a.mid); }""", ids)
    check(len(images(page)) == 0, 'eliminare la partita elimina le foto')
    check(not errors, f'nessun errore in console: {errors[:3]}')
    browser.close()

print(f'\n{len(fails)} controlli falliti: {fails}' if fails else '\nTutti i controlli passati')
sys.exit(1 if fails else 0)
