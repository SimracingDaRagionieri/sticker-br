// Pannello di un momento (Passo 20, 40k e The Old World): foto, chi, contro chi, cosa succede, appunto. Tutto facoltativo.
// La foto e' gia' nel database quando il pannello si apre: chiuderlo in qualunque modo non la perde.
//
// momentSheet(opts) -> Promise<'save'|'later'|'cancel'|'delete'|'sticker'|'anim'>. Salva da solo i campi; 'delete', 'sticker'
// e 'anim' li esegue chi chiama.

import * as D from './db.js';
import * as ML from './matchlog.js';
import * as MO from './moments.js';
import { pickImage } from './crop.js';
import { preparePhoto } from './photosheet.js';
import { esc, openSheet, closeSheet } from './ui.js';
import { toast } from './app.js';

const SLOTS = [['before', 'Foto'], ['after', 'Foto dopo']];

// phases: [{ key, label }]; sideName(i); saveLabel; animOn = mostra "Foto da animare"
export async function momentSheet({ match, eventId, phases, sideName, roundLabel, saveLabel = 'Salva', animOn = true, actions = [] }) {
  const st = await D.getMatchState(match.id);
  const index = st.events.findIndex((e) => e.id === eventId);
  if (index < 0) throw new Error('Il momento non esiste più');
  const ev = st.events[index];
  const here = ML.stateAt(st.units, st.events, index);
  const todo = MO.isTodo(ev);
  const active = here.active ?? 0;
  const units = [...st.units];
  const r0 = MO.resultOf(ev);
  const sideOf = (id) => (units.find((u) => u.id === id) || {}).side;
  const d = { // bozza dei campi
    phase: (ev.data || {}).phase || phases[0].key, unit: ev.unitRef, target: ev.targetRef,
    // lato di chi agisce: di norma quello di turno, si scambia per le reazioni e i combattimenti
    actor: ev.unitRef != null ? sideOf(ev.unitRef) : ev.targetRef != null ? 1 - sideOf(ev.targetRef) : active,
    actionId: ev.actionId ?? null, actionName: (ev.data || {}).actionName || '', actionPhase: (ev.data || {}).actionPhase ?? null, weapons: [...((ev.data || {}).weapons || [])],
    none: r0.none, models: r0.models, wounds: r0.wounds, destroyed: r0.destroyed
  };
  let photos = await D.getEventPhotos(ev);

  return new Promise((resolve) => {
    let outcome = todo ? 'later' : 'cancel';
    let busy = false;
    let adding = null; // 'unit' | 'target': campo aperto per aggiungere un'unita' alla rosa
    const urls = [];
    const freeUrls = () => urls.splice(0).forEach((u) => URL.revokeObjectURL(u));

    const sheet = openSheet(`
      <div class="mo-head"><b>${esc(`${roundLabel} ${here.turn} · turno di ${sideName(active)}`)}</b>
        <select data-phase aria-label="Fase">${phases.map((p) => `<option value="${p.key}"${p.key === d.phase ? ' selected' : ''}>${esc(p.label)}</option>`).join('')}</select></div>
      <div class="ph-grid" data-slots></div>
      <div data-who></div>
      <div data-what></div>
      <div data-result></div>
      <label class="ph-label mo-label" for="mo-note">Appunto (anche a voce, col microfono della tastiera)</label>
      <textarea id="mo-note" class="copy-area mo-note" rows="3" autocapitalize="sentences" data-note>${esc(ev.note || '')}</textarea>
      <button type="button" class="primary ph-main" data-end="save">${esc(saveLabel)}</button>
      ${todo ? '<button type="button" class="mo-wide" data-end="later">Completa dopo</button>' : ''}
      <div class="row">
        <button type="button" data-end="sticker">Crea sticker</button>
        ${animOn ? '<button type="button" data-end="anim">Foto da animare…</button>' : ''}
      </div>
      <div class="row">
        <button type="button" class="danger" data-end="delete">Elimina</button>
        ${todo ? '' : '<button type="button" data-end="cancel">Annulla</button>'}
      </div>`, { onClose: finish });
    const note = sheet.querySelector('[data-note]');

    const row = (done) => ({
      unitRef: d.unit, targetRef: d.target, actionId: d.actionId, note: note.value.trim(),
      data: { ...(ev.data || {}), phase: d.phase, actionName: d.actionName, actionPhase: d.actionPhase, weapons: d.weapons, done, result: { none: d.none, models: d.models, wounds: d.wounds, destroyed: d.destroyed } }
    });

    // Chiusura (anche col tasto indietro): un momento da completare tiene quello che e' gia' stato segnato.
    async function finish() {
      freeUrls();
      try {
        if (outcome === 'later') await D.updateMatchEvent(eventId, row(false));
        else if (outcome !== 'cancel' && outcome !== 'delete') await D.updateMatchEvent(eventId, row(outcome === 'save' || !todo));
      } catch (err) { console.error(err); toast('Errore: ' + err.message); }
      resolve(outcome);
    }

    function paintPhotos() {
      freeUrls();
      sheet.querySelector('[data-slots]').innerHTML = [...SLOTS, ...Object.keys(photos).filter((s) => /^x\d+$/.test(s)).map((s) => [s, 'Altra foto'])].map(([s, label]) => {
        const p = photos[s];
        if (p) {
          const u = URL.createObjectURL(p.thumb || p.blob);
          urls.push(u);
          return `<div class="ph-slot" data-slot="${s}"><div class="ph-img"><img src="${u}" alt="${label}"></div><button type="button" data-drop="${s}">Togli</button></div>`;
        }
        return `<div class="ph-slot" data-slot="${s}"><button type="button" class="mo-add" data-cam="${s}">📷 ${label}</button><button type="button" data-gal="${s}">Galleria</button></div>`;
      }).join('');
    }

    function chipsHTML(field, side) {
      const list = units.filter((u) => u.side === side && (d[field] === u.id || !(here.units.get(u.id) || {}).incapacitated));
      return `<div class="chips tm${side}">${list.map((u) => `<button type="button" class="chip" data-set="${field}" data-id="${u.id}" aria-pressed="${d[field] === u.id}">${esc(u.name)}</button>`).join('')}
        ${adding === field ? `<form class="mo-new" data-new="${field}"><input type="text" aria-label="Nome dell'unità" placeholder="Nome dell'unità" autocomplete="off" autocapitalize="words"><button type="submit">OK</button></form>`
    : `<button type="button" class="chip" data-add="${field}">+ Unità</button>`}</div>`;
    }

    function paintWho() {
      sheet.querySelector('[data-who]').innerHTML = `
        <div class="mo-label mo-chi"><span>Chi (${esc(sideName(d.actor))})</span><button type="button" data-swap>⇄ Scambia</button></div>${chipsHTML('unit', d.actor)}
        <div class="mo-label">Contro (${esc(sideName(1 - d.actor))})</div>${chipsHTML('target', 1 - d.actor)}`;
      const input = sheet.querySelector('.mo-new input');
      if (input) input.focus();
    }

    // Azione e armi dell'unita' che agisce (Passo 23). Un'azione tolta dalla Libreria resta col nome scritto nel log.
    function paintWhat() {
      const own = (units.find((u) => u.id === d.unit) || {}).weapons || [];
      const weapons = [...new Set([...own, ...d.weapons])];
      const list = actions.filter((a) => a.id !== d.actionId && a.name !== d.actionName);
      const chosen = d.actionName ? `<button type="button" class="chip" data-action="" aria-pressed="true">${esc(d.actionName)}</button>` : '';
      sheet.querySelector('[data-what]').innerHTML = `
        ${list.length || chosen ? `<div class="mo-label">Azione</div><div class="chips">${chosen}${list.map((a) => `<button type="button" class="chip" data-action="${a.id}" aria-pressed="false">${esc(a.name)}</button>`).join('')}</div>` : ''}
        ${weapons.length ? `<div class="mo-label">Con cosa</div><div class="chips">${weapons.map((w) => `<button type="button" class="chip" data-weapon="${esc(w)}" aria-pressed="${d.weapons.includes(w)}">${esc(w)}</button>`).join('')}</div>` : ''}`;
    }

    function paintResult() {
      const chip = (k, label) => `<button type="button" class="chip" data-res="${k}" aria-pressed="${!!d[k]}">${label}</button>`;
      const step = (k, label) => (d[k] ? `<div class="mo-step"><span>${label}</span><button type="button" data-step="${k}" data-by="-1" aria-label="${label}: uno in meno">−</button><b data-val="${k}">${d[k]}</b><button type="button" data-step="${k}" data-by="1" aria-label="${label}: uno in più">+</button></div>` : '');
      sheet.querySelector('[data-result]').innerHTML = `<div class="mo-label">Cosa succede</div>
        <div class="chips">${chip('none', 'Nessun effetto')}${chip('models', 'Modelli persi')}${chip('wounds', 'Ferite')}${chip('destroyed', 'Distrutta')}</div>
        ${step('models', 'Modelli persi')}${step('wounds', 'Ferite')}`;
    }

    const guard = async (fn) => {
      if (busy) return;
      busy = true;
      try { await fn(); } catch (err) { console.error(err); toast('Errore: ' + err.message); }
      busy = false;
    };
    const setPhoto = async (slot, img) => {
      await D.setEventPhoto(eventId, slot, img);
      photos = await D.getEventPhotos(await D.getMatchEvent(eventId));
      if (sheet.isConnected) paintPhotos();
    };

    sheet.querySelector('[data-phase]').addEventListener('change', (e) => { d.phase = e.target.value; });
    sheet.addEventListener('submit', (e) => {
      e.preventDefault();
      const field = e.target.dataset.new;
      const name = e.target.querySelector('input').value.trim();
      guard(async () => {
        if (name) {
          const id = await D.addMatchUnit(match.id, { side: field === 'unit' ? d.actor : 1 - d.actor, name });
          units.push((await D.listMatchUnits(match.id)).find((u) => u.id === id));
          d[field] = id;
          if (field === 'unit') d.weapons = [];
        }
        adding = null;
        paintWho();
        paintWhat();
      });
    });
    sheet.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      const x = b.dataset;
      if (x.end) { if (!busy) { outcome = x.end; closeSheet(); } return; }
      if (x.cam || x.gal) {
        // fuori da guard: se Android non avvisa dell'annullamento, il pannello non resta bloccato
        pickImage({ camera: !!x.cam }).then((file) => { if (file) guard(async () => setPhoto(x.cam || x.gal, await preparePhoto(file))); });
      } else if (x.drop) guard(() => setPhoto(x.drop, null));
      else if (x.set) { const id = Number(x.id); d[x.set] = d[x.set] === id ? null : id; if (x.set === 'unit') d.weapons = []; paintWho(); paintWhat(); }
      else if ('action' in x) {
        const a = actions.find((y) => String(y.id) === x.action);
        Object.assign(d, a ? { actionId: a.id, actionName: a.name, actionPhase: a.phase ?? null } : { actionId: null, actionName: '', actionPhase: null });
        if (a && phases.some((p) => p.key === a.phase)) { d.phase = a.phase; sheet.querySelector('[data-phase]').value = a.phase; }
        paintWhat();
      } else if ('weapon' in x) { d.weapons = d.weapons.includes(x.weapon) ? d.weapons.filter((w) => w !== x.weapon) : [...d.weapons, x.weapon]; paintWhat(); }
      else if (x.add) { adding = x.add; paintWho(); }
      else if ('swap' in x) { d.actor = 1 - d.actor; [d.unit, d.target] = [d.target, d.unit]; d.weapons = []; adding = null; paintWho(); paintWhat(); }
      else if (x.res) {
        const on = !d[x.res];
        if (x.res === 'none') Object.assign(d, { none: on, models: 0, wounds: 0, destroyed: false });
        else { d.none = false; d[x.res] = x.res === 'destroyed' ? on : on ? 1 : 0; }
        paintResult();
      } else if (x.step) { d[x.step] = Math.max(0, Math.min(999, d[x.step] + Number(x.by))); paintResult(); }
    });
    paintPhotos();
    paintWho();
    paintWhat();
    paintResult();
  });
}
