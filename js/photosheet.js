// Pannello "Foto e animazione" di un'azione del log (Passo 19): foto Prima e Dopo, testo per l'animazione, "Salva
// foto e copia testo" (per caricarle a mano su un sito: Higgsfield non ha un'app, quindi non sta nel menu Condividi) e
// "Condividi…" (foto e testo a un'app scelta nel menu di Android, es. Gemini).

import * as D from './db.js';
import * as AP from './animprompt.js';
import { pickImage } from './crop.js';
import { esc, openSheet, closeSheet } from './ui.js';
import { shareBlobs, saveBlob, logStickerFilename, photoFilename } from './export.js';
import { toast } from './app.js';

const THUMB = 320;
const ANIM_SITE = { name: 'Higgsfield', url: 'https://higgsfield.ai/' }; // quello che usa Manu

function scaled(bmp, side) {
  const k = Math.min(1, side / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bmp.width * k));
  c.height = Math.max(1, Math.round(bmp.height * k));
  const g = c.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(bmp, 0, 0, c.width, c.height);
  return c;
}
const jpeg = (c, q) => new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('foto non salvabile'))), 'image/jpeg', q));

// La foto resta l'originale, byte per byte (qualita' piena, chiesta il 25/12/2026); si crea solo la miniatura per gli elenchi.
export async function preparePhoto(file) {
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (err) { console.error(err); throw new Error('foto non leggibile'); }
  try {
    // copia dei byte: il file scelto dalla galleria puo' non essere piu' leggibile quando si salva
    return { blob: new Blob([await file.arrayBuffer()], { type: file.type || 'image/jpeg' }), width: bmp.width, height: bmp.height, thumb: await jpeg(scaled(bmp, THUMB), 0.8) };
  } finally { bmp.close(); }
}

// La Promise si risolve alla chiusura del pannello.
export async function photoSheet({ match, events, units, eventId, title }) {
  const seq = events.find((e) => e.id === eventId).seq;
  let ev, photos; // photos[slot] = riga di images, letta prima del tocco su "Condividi" (la condivisione vuole un tocco recente)
  const load = async () => {
    ev = await D.getMatchEvent(eventId);
    photos = await D.getEventPhotos(ev);
  };
  await load();

  return new Promise((resolve) => {
    const urls = [];
    const freeUrls = () => urls.splice(0).forEach((u) => URL.revokeObjectURL(u));
    let busy = false;
    const sheet = openSheet(`
      <h3 class="sheet-title">Foto e animazione</h3>
      <p class="meta">${esc(title)}</p>
      <div class="ph-grid" data-slots></div>
      <label class="ph-label" for="ph-text">Testo per l'animazione</label>
      <textarea id="ph-text" class="copy-area ph-text" rows="7" data-prompt></textarea>
      <button type="button" class="ph-auto" data-auto>Riscrivi testo</button>
      <button type="button" class="primary ph-main" data-save>Salva foto e copia testo</button>
      <div class="row">
        <a class="btn btn-link" href="${ANIM_SITE.url}" target="_blank" rel="noopener" data-site>Apri ${ANIM_SITE.name}</a>
        <button type="button" data-share>Condividi…</button>
      </div>
      <p class="meta">Su ${ANIM_SITE.name} carica Prima come fotogramma iniziale e Dopo come finale (le trovi in Download), poi incolla il testo. Condividi serve per le app, come Gemini.</p>
      <button type="button" class="sheet-cancel" data-cancel>Chiudi</button>`, {
      onClose: () => { freeUrls(); keepText().catch((err) => console.error(err)).finally(resolve); }
    });
    const area = sheet.querySelector('[data-prompt]');
    const autoText = () => AP.buildPrompt(events, eventId, units, { before: !!photos.before, after: !!photos.after });

    const paint = () => {
      freeUrls();
      sheet.querySelector('[data-slots]').innerHTML = AP.PHOTO_SLOTS.map((s) => {
        const p = photos[s];
        let img = '<span class="ph-empty">Nessuna foto</span>';
        if (p) { const u = URL.createObjectURL(p.thumb || p.blob); urls.push(u); img = `<img src="${u}" alt="Foto ${AP.SLOT_LABELS[s]}">`; }
        return `<div class="ph-slot" data-slot="${s}"><b>${AP.SLOT_LABELS[s]}</b><div class="ph-img">${img}</div>
          <button type="button" data-pick="${s}">${p ? 'Cambia' : 'Aggiungi'}</button>
          ${p ? `<button type="button" class="danger" data-drop="${s}">Togli</button>` : ''}</div>`;
      }).join('');
      area.value = ev.animText || autoText();
      const none = !photos.before && !photos.after;
      sheet.querySelector('[data-share]').disabled = none;
      sheet.querySelector('[data-save]').disabled = none;
    };
    const guard = async (fn) => {
      if (busy) return;
      busy = true;
      try { await fn(); } catch (err) { console.error(err); toast('Errore: ' + err.message); }
      busy = false;
    };
    const change = async (slot, img) => { await D.setEventPhoto(eventId, slot, img); await load(); if (sheet.isConnected) paint(); };
    // Il testo si salva solo se e' diverso da quello automatico, cosi' quest'ultimo segue foto e danni.
    const keepText = async () => {
      const t = area.value.trim();
      const next = t && t !== autoText() ? t : '';
      if (next === (ev.animText || '')) return;
      ev.animText = next;
      await D.setEventAnimText(eventId, ev.animText);
    };
    const copyText = async () => {
      try { await navigator.clipboard.writeText(area.value.trim()); return true; } catch (err) { console.warn('Testo non copiato', err); return false; }
    };
    const files = () => AP.PHOTO_SLOTS.map((s, i) => [photos[s], photoFilename(logStickerFilename(match.name, seq, [`${i + 1}-${AP.SLOT_LABELS[s].toLowerCase()}`]), photos[s] && photos[s].blob)])
      .filter(([p]) => p);

    area.addEventListener('change', () => keepText().catch((err) => { console.error(err); toast('Testo non salvato'); }));
    sheet.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b || b.disabled) return;
      if (b.dataset.pick) {
        guard(async () => {
          const file = await pickImage();
          if (file) await change(b.dataset.pick, await preparePhoto(file));
        });
      } else if (b.dataset.drop) guard(() => change(b.dataset.drop, null));
      else if ('auto' in b.dataset) guard(async () => { area.value = autoText(); await keepText(); });
      else if ('save' in b.dataset) guard(async () => {
        const copied = await copyText();
        const list = files();
        for (let i = 0; i < list.length; i++) {
          if (i) await new Promise((r) => setTimeout(r, 400));
          saveBlob(list[i][0].blob, list[i][1]);
        }
        toast(`${list.length > 1 ? 'Foto salvate' : 'Foto salvata'} in Download${copied ? ', testo copiato' : '. Testo non copiato: copialo a mano'}`);
      });
      else if ('share' in b.dataset) guard(async () => {
        const text = area.value.trim();
        const list = files();
        await copyText(); // l'app che riceve puo' ignorare il testo: cosi' si incolla
        const r = await shareBlobs(list.map(([p]) => p.blob), list.map(([, n]) => n), { text });
        if (r === 'saved') toast('Condivisione non disponibile: foto salvate in Download');
      });
      else if ('cancel' in b.dataset) closeSheet();
    });
    paint();
  });
}
