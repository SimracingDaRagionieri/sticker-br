// Partita aperta (Passo 10): schermata a tocchi per il tavolo, cronologia, rosa, modifica e inserimento delle voci.
// Lo stato (ferite rimaste, incapacitati, punti, turno) viene SEMPRE dal replay degli eventi (js/matchlog.js).

import * as D from '../db.js';
import * as ML from '../matchlog.js';
import { toast } from '../app.js';
import { esc, menuSheet, confirmSheet, formSheet, pickSheet, keypadSheet, textSheet, openSheet, closeSheet } from '../ui.js';
import * as LS from '../logsticker.js';
import { generateForMatch, renderPack } from '../logsource.js';
import * as RP from '../report.js';
import { saveStickers, savedText } from '../folder.js';
import { buildLogPdf } from '../logexport.js';
import { saveBlob, shareBlobs, logPdfFilename, fmtBytes } from '../export.js';
import { queueButtonHTML, bindQueueButton } from './coda.js';
import { photoSheet, preparePhoto } from '../photosheet.js';
import { pickImage, pickImages } from '../crop.js';
import * as MO from '../moments.js';
import { momentSheet } from '../momentsheet.js';
import * as PM from '../photomatch.js';
import { listSheet } from '../listsheet.js';
import { parseManual } from '../listparse.js';

const emptyQuick = (swap = false) => ({ swap, unit: null, action: null, weapons: [], target: null, note: '' });
let S = null; // stato della schermata aperta
const thumbs = new Map(); // id immagine -> URL della miniatura (Momenti); liberati uscendo dalla schermata

export function cleanup() {
  dropPending();
  S = null;
  thumbs.forEach((u) => URL.revokeObjectURL(u));
  thumbs.clear();
  document.documentElement.style.removeProperty('--t0');
  document.documentElement.style.removeProperty('--t1');
}

// Colori dei team (Passo 14): variabili CSS --t0/--t1 sulla pagina (valgono anche per i pannelli) e segno ●/◆ accanto al nome.
function applyTeamColors() {
  const [c0, c1] = ML.teamColors(S.match);
  document.documentElement.style.setProperty('--t0', c0.hex);
  document.documentElement.style.setProperty('--t1', c1.hex);
}
const mark = (side) => `<span class="tmark tm${side}" aria-hidden="true">${ML.TEAM_MARKS[side] || ''}</span>`;
const sideOfEvent = (i) => {
  const d = S.rep.derived[i];
  const e = S.events[i];
  const v = d && d.side != null ? d.side : e.side;
  return v === 0 || v === 1 ? v : null;
};

export async function renderMatch(el, id, query) {
  await D.ready();
  const match = await D.getMatch(id);
  if (!match) { el.innerHTML = '<p class="empty">Partita non trovata.</p><p><a href="#/log">Torna al Log</a></p>'; return; }
  const game = match.gameId != null ? await D.getGame(match.gameId) : null;
  S = { el, id, game, view: ['cron', 'mom'].includes(query.get('v')) ? query.get('v') : 'tavolo', todoOnly: false, cursor: null, inserted: 0, busy: false, q: emptyQuick(), actions: [], ph: null, match, units: [], events: [], rep: null };
  el.addEventListener('click', onClick);
  el.addEventListener('input', (e) => { if (S && 'quickText' in e.target.dataset) S.q.note = e.target.value; });
  await reload();
  draw();
}

async function reload() {
  if (!S) return;
  const cur = S;
  const st = await D.getMatchState(S.id);
  if (!st.match || S !== cur) return; // nel frattempo si e' lasciata la schermata (cleanup): niente da aggiornare
  if (S.game ? S.game.id !== st.match.gameId : st.match.gameId != null) S.game = st.match.gameId != null ? await D.getGame(st.match.gameId) : null;
  if (S !== cur) return;
  const photosOn = await D.photosEnabled(st.match.gameId, S.game ? S.game.name : st.match.gameName);
  if (S !== cur) return;
  // Tavolo con "Scatta" (Passo 20): solo per 40k e The Old World, salvo interruttore spento.
  const gamePhases = MO.phasesOf(S.game ? S.game.name : st.match.gameName);
  const momentsOn = !!gamePhases && await D.momentsEnabled(st.match.gameId);
  const actions = momentsOn ? await D.tableActions(st.match.gameId, S.game ? S.game.name : st.match.gameName) : [];
  if (S !== cur) return;
  S.actions = actions;
  S.photosOn = photosOn;
  S.gamePhases = gamePhases;
  S.phases = momentsOn ? gamePhases : null;
  if (!S.phases && ['mom', 'foto'].includes(S.view)) S.view = 'tavolo';
  S.match = st.match; S.units = st.units; S.events = st.events; S.rep = st.rep;
  if (S.cursor != null) S.cursor = Math.min(S.cursor, S.events.length);
}

// ---------- utilita' ----------

const sideName = (i) => {
  const s = (S.match.sides || [])[i];
  return (s && (s.player || s.factionName)) || `Lato ${i + 1}`;
};
const unitOf = (id) => S.units.find((u) => u.id === id);
const unitName = (id) => (unitOf(id) ? unitOf(id).name : '?');
// Con i turni dei giocatori "Turno" sarebbe ambiguo: il turno di gioco diventa "Round".
const turnLabel = () => { const l = S.match.turnLabel || 'Turno'; return S.phases && l === 'Turno' ? 'Round' : l; };
const matchForText = () => ({ ...S.match, turnLabel: turnLabel() });
const downText = () => (S.phases ? 'distrutta' : 'incapacitato');
const describeOpts = () => ({ sideName, turnLabel: turnLabel() });
const isDone = () => S.match.status === 'done';
const isRebuild = () => S.match.mode === 'rebuild';

// Stato "qui": alla fine del log oppure, se si sta inserendo in mezzo, al punto di inserimento.
function repHere() {
  if (S.cursor == null) return S.rep;
  return ML.replay(S.units, S.events.slice(0, S.cursor), { dismissed: S.match.dismissed || [] });
}

async function add(ev) {
  if (!S) throw new Error('Schermata chiusa');
  const id = await D.addMatchEvent(S.id, ev, S.cursor);
  if (S.cursor != null) { S.cursor += 1; S.inserted += 1; }
  await reload();
  return id;
}

// Esegue un'azione dell'interfaccia una alla volta e ridisegna.
async function run(fn) {
  if (!S || S.busy) return;
  S.busy = true;
  try { await fn(); } catch (err) { console.error(err); toast('Errore: ' + err.message); }
  if (!S) return;
  S.busy = false;
  await reload();
  draw();
}

const woundsBadge = (u) => (u.max != null ? `${u.left}/${u.max}` : '–');

function unitOption(u, extra = '') {
  const w = u.max != null ? `${u.left}/${u.max} ferite` : 'ferite non tracciate';
  return { value: String(u.id), side: u.side, label: u.name, sub: `${sideName(u.side)} · ${w}${u.incapacitated ? ` · ${downText()}` : ''}${extra}` };
}

const bySideThenName = (a, b) => a.side - b.side || a.name.localeCompare(b.name);

async function pickUnit(title, list, hint = '') {
  if (!list.length) { toast('Nessun operativo disponibile: controlla la rosa'); return null; }
  const v = await pickSheet({ title, hint, options: list.map((u) => unitOption(u)) });
  return v == null ? null : Number(v);
}

// ---------- disegno ----------

function draw() {
  if (!S) return;
  const { match } = S;
  const here = repHere();
  const lastTurn = here.turns[here.turns.length - 1];
  const ini = lastTurn ? lastTurn.initiative : null;
  const title = match.name || [0, 1].map(sideName).join(' vs ');
  const sc = here.score;
  const iniLine = S.phases ? (here.active != null ? `turno di ${esc(sideName(here.active))}` : '') : ini ? `Iniziativa: ${esc(ML.initiativeText(ini, sideName))}` : '';
  const warns = S.rep.warnings.length;
  applyTeamColors();
  const body = S.view === 'cron' ? cronHTML() : S.view === 'mom' ? momentsHTML() : S.view === 'foto' && S.ph ? photosHTML() : tableHTML(here);
  const nTodo = S.events.filter(MO.isTodo).length;

  S.el.innerHTML = `
    <div class="lg-top">
      <a class="lg-back" href="#/log" aria-label="Elenco partite">‹</a>
      <div class="lg-mid">
        <div class="lg-title">${esc(title)}</div>
        <div class="lg-sub" data-turn>${here.turn ? `${esc(turnLabel())} ${here.turn}` : 'Prima del primo turno'}${iniLine ? ' · ' + iniLine : ''}${isRebuild() ? ' · ricostruzione' : ''}${isDone() ? ' · terminata' : ''}</div>
      </div>
      ${queueButtonHTML()}
      <button type="button" class="kebab" data-act="match-menu" aria-label="Menu partita">⋮</button>
    </div>
    <div class="lg-score" data-score>
      <div class="lg-side tm0"><span class="lg-name">${mark(0)} ${esc(sideName(0))}</span><b data-pts="0">${sc[0] ?? 0}</b></div>
      <span class="lg-dash">–</span>
      <div class="lg-side tm1"><b data-pts="1">${sc[1] ?? 0}</b><span class="lg-name">${esc(sideName(1))} ${mark(1)}</span></div>
    </div>
    <div class="chips lg-tabs">
      <button type="button" class="chip" data-view="tavolo" aria-pressed="${S.view === 'tavolo'}">Tavolo</button>
      ${S.phases ? `<button type="button" class="chip" data-view="mom" aria-pressed="${S.view === 'mom'}">Momenti${nTodo ? ` (${nTodo})` : ''}</button>` : ''}
      ${S.ph ? `<button type="button" class="chip" data-view="foto" aria-pressed="${S.view === 'foto'}">Foto (${S.ph.items.length})</button>` : ''}
      <button type="button" class="chip" data-view="cron" aria-pressed="${S.view === 'cron'}">Cronologia${warns ? ` ⚠ ${warns}` : ''}</button>
    </div>
    ${body}`;
  bindQueueButton(S.el);
  fillThumbs().catch((err) => console.error(err));
}

function tableHTML(here) {
  const proposals = here.proposals.map((id) => here.units.get(id)).filter(Boolean);
  const parts = [];
  if (S.cursor != null) {
    parts.push(`<div class="lg-banner"><span>Inserimento: le nuove voci vanno dopo la voce n. ${S.cursor}</span><button type="button" data-act="end-insert">Fine inserimento</button></div>`);
  }
  if (isDone()) {
    parts.push(`<div class="lg-banner"><span>Partita terminata</span><button type="button" data-act="reopen">Riapri</button></div>`);
  }
  for (const u of proposals) {
    parts.push(`<div class="lg-banner lg-alert" data-proposal="${u.id}"><span>${esc(u.name)} è a 0 ferite: ${downText()}?</span>
      <button type="button" class="primary" data-act="incap-yes" data-unit="${u.id}">Sì</button>
      <button type="button" data-act="incap-no" data-unit="${u.id}">No</button></div>`);
  }
  if (S.phases) {
    parts.push(isDone() ? `<button type="button" class="mo-wide" data-shot="gallery">Foto della partita…</button>` : shotHTML(here));
    parts.push(rosterHTML(here));
    return parts.join('');
  }
  if (!isDone()) {
    const first = here.turn === 0;
    parts.push(`<div class="lg-big">
      ${first
        ? `<button type="button" class="primary lg-main" data-act="next-turn">Inizia il ${esc(turnLabel().toLowerCase())} 1</button>`
        : `<button type="button" class="primary lg-main" data-act="activate">Nuova attivazione</button>`}
      <div class="lg-grid">
        ${first ? '' : `<button type="button" data-act="next-turn">Prossimo ${esc(turnLabel().toLowerCase())}</button>`}
        <button type="button" data-act="score">Punti</button>
        <button type="button" data-act="note">Nota</button>
        <button type="button" data-act="undo" ${undoDisabled() ? 'disabled' : ''}>Annulla ultima voce</button>
      </div>
    </div>`);
  }
  parts.push(recentHTML());
  parts.push(rosterHTML(here));
  return parts.join('');
}

// ---------- tavolo con "Scatta" e momenti (Passo 20, 40k e The Old World) ----------

const phaseNow = () => (S.phases.some((p) => p.key === S.match.phase) ? S.match.phase : S.phases[0].key);
// Dopo il turno del secondo giocatore comincia un round nuovo (gioca per primo lo stesso lato).
const roundOver = (here) => here.active !== here.firstSide;

function shotHTML(here) {
  if (!here.turn) {
    // prima di cominciare: le liste, in cima, finche' una rosa e' vuota
    const empty = [0, 1].filter((i) => !S.units.some((u) => u.side === i));
    return `${empty.length ? `<h2 class="mo-turn">Le liste</h2><div class="lg-grid">${empty.map((i) => `<button type="button" data-act="roster-import" data-side="${i}">Importa lista di ${esc(sideName(i))}</button>`).join('')}</div>` : ''}
      <h2 class="mo-turn">Chi gioca per primo?</h2><div class="lg-grid">${[0, 1].map((i) => `<button type="button" class="primary" data-act="start" data-side="${i}">${esc(sideName(i))}</button>`).join('')}</div>`;
  }
  const ph = phaseNow();
  return `<h2 class="mo-turn tm${here.active}">${esc(`${turnLabel()} ${here.turn} · turno di ${sideName(here.active)}`)}</h2>
    <div class="chips" data-phases>${S.phases.map((p) => `<button type="button" class="chip" data-phase="${p.key}" aria-pressed="${p.key === ph}">${esc(p.label)}</button>`).join('')}</div>
    ${quickHTML(here)}
    ${lastMomentHTML()}
    <div class="lg-grid">
      <button type="button" data-act="score">Punti</button>
      <button type="button" data-act="moment-note">Solo appunto</button>
      <button type="button" data-shot="gallery">Foto della partita…</button>
      <button type="button" data-shot="camera">📷 Scatta</button>
      <button type="button" data-act="undo" ${undoDisabled() ? 'disabled' : ''}>Annulla ultima voce</button>
      <button type="button" class="mo-pass" data-act="pass">${roundOver(here) ? `Inizia il ${esc(turnLabel().toLowerCase())} ${here.turn + 1}` : `Passa il turno a ${esc(sideName(1 - here.active))}`}</button>
    </div>`;
}

function momentRow(ev) {
  const i = S.events.indexOf(ev);
  const { title, meta } = MO.momentLines(ev, unitName);
  const img = ev.photos && Object.values(ev.photos).find((x) => x != null);
  const side = sideOfEvent(i);
  return `<li><button type="button" class="mo-item${side != null ? ' tm' + side : ''}" data-moment="${ev.id}">
    <span class="mo-thumb"${img != null ? ` data-img="${img}"` : ''}>${img != null ? '' : '✎'}</span>
    <span class="mo-txt">${esc(title)}${MO.isTodo(ev) ? '<small class="mo-todo">Da completare</small>' : ''}${meta ? `<small>${esc(meta)}</small>` : ''}</span></button></li>`;
}

function lastMoment() {
  const end = S.cursor != null ? S.cursor : S.events.length;
  return S.events.slice(0, end).filter((e) => e.type === 'moment').pop();
}

function lastMomentHTML() {
  const ev = lastMoment();
  return ev ? `<div class="mo-label">Ultimo momento</div><ul class="mo-list">${momentRow(ev)}</ul>
    <button type="button" class="mo-wide" data-act="quick-note">🎤 ${ev.note ? 'Modifica l\'appunto' : 'Aggiungi un appunto'}</button>` : '';
}

// ---------- registrazione a tocchi (Passi 21 e 23): chi, azione, armi, contro chi, appunto, cosa succede ----------
// Serve solo chi agisce (o il bersaglio): tutto il resto e' facoltativo.
// La scelta fatta a meta' vive solo in S.q; si scrive nel log una volta sola, con l'ultimo tocco.

const QUICK_NUMBERS = [0, 1, 2, 3, 4, 5, 6, 8, 10];
const quickKind = () => (S.match.resultKind === 'wounds' ? 'wounds' : 'models');

function quickHTML(here) {
  const { q } = S;
  const actor = q.swap ? 1 - here.active : here.active;
  const alive = (id) => { const u = here.units.get(id); return u && !u.incapacitated ? u : null; };
  if (!alive(q.unit)) { q.unit = null; q.weapons = []; }
  if (!S.actions.some((a) => a.id === q.action)) q.action = null;
  if (!alive(q.target)) q.target = null;
  const pick = (field, side, label, extra = '') => {
    const list = [...here.units.values()].filter((u) => u.side === side && !u.incapacitated);
    const sel = q[field] != null ? list.find((u) => u.id === q[field]) : null;
    return `<div class="mo-label mo-chi"><span>${esc(label)} (${esc(sideName(side))})</span>${extra}</div>
      <div class="mo-tiles tm${side}" data-tiles="${field}">${sel
    ? `<button type="button" class="mo-tile on" data-quick="${field}" data-id="${sel.id}"><b>${esc(sel.name)}</b><small>cambia</small></button>`
    : list.map((u) => `<button type="button" class="mo-tile" data-quick="${field}" data-id="${u.id}">${esc(u.name)}${unitNote(u.id)}</button>`).join('')
      + (list.length ? '' : `<button type="button" class="mo-tile mo-plus" data-act="roster-import" data-side="${side}">Importa lista…</button>`)
      + `<button type="button" class="mo-tile mo-plus" data-act="roster-many" data-side="${side}">+ Unità</button>`}</div>`;
  };
  const chips = (list) => `<div class="chips mo-pick">${list.join('')}</div>`;
  const what = q.unit == null ? '' : `<div class="mo-label">Azione</div>${chips([
    ...S.actions.map((a) => `<button type="button" class="chip" data-qaction="${a.id}" aria-pressed="${a.id === q.action}">${esc(a.name)}</button>`),
    '<button type="button" class="chip mo-plus" data-act="action-new">+ Altra</button>'])}
    <div class="mo-label">Con cosa</div>${chips([
    ...((unitOf(q.unit) || {}).weapons || []).map((w) => `<button type="button" class="chip" data-qweapon="${esc(w)}" aria-pressed="${q.weapons.includes(w)}">${esc(w)}</button>`),
    `<button type="button" class="chip mo-plus" data-act="weapons" data-unit="${q.unit}">+ Arma</button>`])}`;
  const kind = quickKind();
  const save = `<textarea class="copy-area mo-note mo-qnote" rows="2" autocapitalize="sentences" aria-label="Appunto" placeholder="Appunto (facoltativo, anche a voce)" data-quick-text>${esc(q.note)}</textarea>
    <button type="button" class="primary mo-wide" data-result="only">Salva</button>`;
  let end;
  if (q.target != null) {
    end = `${save}<div class="mo-label mo-chi"><span>${kind === 'wounds' ? 'Ferite' : 'Modelli persi'}: il tocco salva</span>
        <button type="button" data-act="quick-kind">⇄ ${kind === 'wounds' ? 'Modelli' : 'Ferite'}</button></div>
      <div class="mo-nums">${QUICK_NUMBERS.map((n) => `<button type="button" data-result="${n}">${n}</button>`).join('')}
        <button type="button" data-result="other">Altro</button><button type="button" class="mo-dead" data-result="destroyed">Distrutta</button></div>`;
  } else if (q.unit != null) {
    end = save;
  } else end = '';
  return `<div data-quick-panel>${pick('unit', actor, 'Chi agisce', '<button type="button" data-act="quick-swap">⇄ Scambia</button>')}
    ${what}
    ${pick('target', 1 - actor, 'Contro')}${end}</div>`;
}

async function quickSave(what) {
  const { q } = S;
  const kind = quickKind();
  const at = isRebuild() ? null : Date.now(); // l'ora del tocco, non quella in cui si chiude il tastierino
  let result = {};
  if (what === 'destroyed') result = { destroyed: true };
  else if (what !== 'only') {
    let n = Number(what);
    if (what === 'other') {
      n = await keypadSheet({ title: kind === 'wounds' ? 'Ferite' : 'Modelli persi', sub: unitName(q.target), okLabel: 'Salva' });
      if (n == null) return;
    }
    result = n ? { [kind]: n } : { none: true };
  }
  const a = S.actions.find((x) => x.id === q.action);
  const keys = S.phases.map((p) => p.key);
  const phase = a && keys.includes(a.phase) ? a.phase : phaseNow();
  // l'azione dice gia' in che fase siamo: si va avanti da soli (mai indietro, ne' per le reazioni dell'avversario)
  if (!q.swap && keys.indexOf(phase) > keys.indexOf(phaseNow())) await phaseChange(phase);
  await add({ type: 'moment', unitRef: q.unit, targetRef: q.target, actionId: a ? a.id : null, note: q.note.trim(), at,
    data: { phase, ...(a ? { actionName: a.name, actionPhase: a.phase ?? null } : {}), ...(q.weapons.length ? { weapons: q.weapons } : {}), result, done: true } });
  S.q = emptyQuick(q.swap);
  toast('Salvato');
}

const unitNote = (id) => { const u = unitOf(id); return u && u.note ? `<small>${esc(u.note)}</small>` : ''; };

async function newAction() {
  const v = await formSheet({ title: 'Altra azione', submitLabel: 'Usa', fields: [
    { name: 'name', label: 'Nome dell\'azione', type: 'text', required: true },
    { name: 'phase', label: 'In che fase?', type: 'select', value: '', options: [{ value: '', label: 'Qualsiasi' }, ...S.phases.map((p) => ({ value: p.key, label: p.label }))] }] });
  if (!v) return;
  const old = S.actions.find((a) => a.name.toLowerCase() === v.name.toLowerCase());
  S.q.action = old ? old.id : await D.addAction(S.match.gameId ?? null, v.name, null, { phase: v.phase || null });
  if (!old) toast('Azione salvata: la ritrovi sempre qui');
}

async function editWeapons(id) {
  const u = unitOf(id);
  const old = u.weapons || [];
  const v = await formSheet({ title: `Armi di ${u.name}`, fields: [{ name: 'w', label: 'Una per riga', type: 'textarea', rows: 6, value: old.join('\n') + (old.length ? '\n' : '') }] });
  if (!v) return;
  const weapons = [...new Set(v.w.split('\n').map((s) => s.trim()).filter(Boolean))];
  await D.updateMatchUnit(id, { weapons });
  if (S.q.unit === id) S.q.weapons = [...S.q.weapons.filter((w) => weapons.includes(w)), ...weapons.filter((w) => !old.includes(w))];
}

async function importFlow(side) {
  const tow = MO.isOldWorld(S.game ? S.game.name : S.match.gameName);
  const r = await listSheet({ sideName: sideName(side), tow, hasUnits: S.units.some((u) => u.side === side) });
  if (!r || !r.units.length) return;
  toast(`${await D.importList(S.id, side, r)} unità nella rosa di ${sideName(side)}`);
}

async function quickNote() {
  const ev = lastMoment();
  if (!ev) return;
  const v = await formSheet({ title: 'Appunto', fields: [{ name: 'note', label: 'Scrivi, o detta col microfono della tastiera', type: 'textarea', value: ev.note || '' }] });
  if (v) await D.updateMatchEvent(ev.id, { note: String(v.note || '').trim() });
}

async function addMany(side) {
  const v = await formSheet({ title: `Unità di ${sideName(side)}`, submitLabel: 'Aggiungi', fields: [{ name: 'names', label: 'Una per riga. Con le armi: «Nome: arma, arma»', type: 'textarea', rows: 7 }] });
  if (!v) return;
  for (const u of parseManual(v.names)) await D.addMatchUnit(S.id, { side, ...u });
}

// La fase scelta si segna anche con l'ora: serve a mettere le foto nella fase giusta.
const phaseChange = (phase) => D.updateMatch(S.id, { phase, ...(S.cursor == null && !isRebuild() ? { phaseLog: [...(S.match.phaseLog || []), { at: Date.now(), phase }] } : {}) });

// ---------- foto della partita (Passo 21): lette dalla galleria, abbinate con l'ora dello scatto, confermate ----------
// S.ph = { items: [{ img, url, t, src, dest }], onlySaved } vive in memoria finche' non si preme "Va bene così".

function dropPending() {
  if (S && S.ph) S.ph.items.forEach((x) => URL.revokeObjectURL(x.url));
  if (S) S.ph = null;
}

async function galleryFlow() {
  const cur = S;
  const files = await pickImages();
  if (!files.length || S !== cur) return;
  let stop = false, bad = 0, dup = 0;
  const items = S.ph ? S.ph.items : [];
  const sheet = openSheet(`<h3 class="sheet-title">Leggo le foto…</h3><p class="sheet-text" data-st></p><progress class="gen-bar" max="${files.length}" value="0"></progress>
    <div class="row"><button type="button" data-cancel>Interrompi</button></div>`, { onClose: () => { stop = true; } });
  sheet.querySelector('[data-cancel]').addEventListener('click', closeSheet);
  const have = await D.listPhotoKeys(S.id);
  items.forEach((x) => have.add(x.img.srcKey));
  const fresh = [];
  for (const [i, f] of files.entries()) {
    if (stop || S !== cur) break;
    sheet.querySelector('[data-st]').textContent = `${i + 1} di ${files.length}`;
    sheet.querySelector('progress').value = i;
    try {
      const { t, src } = await PM.shotTime(f);
      const srcKey = `${src === 'exif' || src === 'name' ? t : f.name}:${f.size}`;
      if (have.has(srcKey)) { dup++; continue; }
      have.add(srcKey);
      const img = { ...await preparePhoto(f), srcKey };
      fresh.push({ img, t, src, dest: null, url: '' });
    } catch (err) { console.warn(err); bad++; }
  }
  const cancelled = stop;
  if (S !== cur) return;
  closeSheet();
  if (cancelled) { toast('Interrotto: nessuna foto aggiunta'); return; }
  const dest = PM.matchPhotos(fresh, S.events, S.rep.derived, S.match.phaseLog || []);
  fresh.forEach((x, i) => { x.dest = dest[i]; x.url = URL.createObjectURL(x.img.thumb); });
  const all = [...items, ...fresh].sort((a, b) => (a.t ?? Infinity) - (b.t ?? Infinity));
  const say = [dup ? `${dup} già presenti` : '', bad ? `${bad} non leggibili` : ''].filter(Boolean).join(', ');
  if (say) toast(`Foto saltate: ${say}`);
  if (!all.length) return;
  S.ph = { items: all };
  setView('foto');
}

const segTitle = (s) => (s.turn ? `${turnLabel()} ${s.turn} · turno di ${sideName(s.active)}` : 'Prima dell\'inizio');
const hhmm = (t) => (t == null ? 'senza ora' : new Date(t).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' }));

function photosHTML() {
  if (!S.ph) return '';
  const { items } = S.ph;
  const segs = PM.segments(S.events, S.rep.derived);
  // voce eliminata mentre le foto aspettavano: la foto torna senza posto
  const gone = (id) => id != null && !S.events.some((e) => e.id === id);
  items.forEach((x) => { if (x.dest && (gone(x.dest.id) || gone(x.dest.afterId))) x.dest = null; });
  const lost = items.filter((x) => !x.dest);
  const used = items.filter((x) => x.dest && x.dest.kind !== 'skip');
  const skipped = items.filter((x) => x.dest && x.dest.kind === 'skip');
  const nTime = items.filter((x) => x.src === 'exif' || x.src === 'name').length;
  const thumb = (x) => `<button type="button" class="mo-ph" data-photo="${items.indexOf(x)}" aria-label="Sposta la foto, ${hhmm(x.t)}"><img src="${x.url}" alt=""><small>${hhmm(x.t)}</small></button>`;
  const card = (list, title, meta, cls = '') => `<li class="mo-card${cls}"><div class="mo-txt">${esc(title)}${meta ? `<small>${esc(meta)}</small>` : ''}</div><div class="mo-phs">${list.map(thumb).join('')}</div></li>`;
  const out = [];
  for (const s of segs) {
    const rows = [];
    const alone = (id) => { const l = used.filter((x) => x.dest.kind === 'new' && x.dest.afterId === id); if (l.length) rows.push(card(l, 'Foto senza un momento vicino', 'Entrano nel racconto a questo punto', ' mo-alone')); };
    if (!s.turn) alone(null);
    for (const id of s.ids) {
      const ev = S.events.find((e) => e.id === id);
      const l = used.filter((x) => x.dest.kind === 'moment' && x.dest.id === id);
      if (l.length) { const m = MO.momentLines(ev, unitName); rows.push(card(l, m.title, m.meta)); }
      alone(id);
    }
    if (rows.length) out.push(`<h2 class="lg-turn-h mo-turn${s.turn ? ' tm' + s.active : ''}">${esc(segTitle(s))}</h2><ul class="mo-list">${rows.join('')}</ul>`);
  }
  return `<p class="mo-sum"><b>${items.length} foto · ${used.filter((x) => x.dest.kind === 'moment').length} abbinate</b><br>
      <small data-times>Ora dello scatto trovata in ${nTime} foto su ${items.length}. Tocca una foto per spostarla.</small></p>
    ${lost.length ? `<h2 class="lg-turn-h">Senza posto (${lost.length})</h2><ul class="mo-list">${card(lost, 'Non so in che turno metterle', 'Manca l\'ora, o sono state fatte fuori dalla partita', ' mo-lost')}</ul>
      <button type="button" class="mo-wide" data-act="photos-all">Mettile tutte in un turno…</button>` : ''}
    ${out.join('')}
    ${skipped.length ? `<h2 class="lg-turn-h">Da non usare (${skipped.length})</h2><ul class="mo-list">${card(skipped, 'Restano solo in galleria', '')}</ul>` : ''}
    <button type="button" class="primary ph-main" data-act="photos-save">Va bene così</button>
    <button type="button" class="mo-wide" data-act="photos-cancel">Annulla</button>`;
}

const segOption = (s, i) => ({ value: 's' + i, side: s.active, label: segTitle(s), sub: 'foto da sola in questo turno' });
const segDest = (s) => ({ kind: 'new', afterId: s.lastId, phase: null });

async function movePhoto(i) {
  const x = S.ph && S.ph.items[i];
  if (!x) return;
  const segs = PM.segments(S.events, S.rep.derived);
  const options = [{ value: 'skip', label: 'Non usare questa foto' }];
  segs.forEach((s, k) => {
    options.push(segOption(s, k));
    for (const id of s.ids) {
      const ev = S.events.find((e) => e.id === id);
      if (ev.type !== 'moment') continue;
      const m = MO.momentLines(ev, unitName);
      options.push({ value: 'm' + id, side: s.active, label: `→ ${m.title}`, sub: [m.meta, ev.at ? hhmm(ev.at) : ''].filter(Boolean).join(' · ') });
    }
  });
  const v = await pickSheet({ title: `Dove va la foto (${hhmm(x.t)})?`, options });
  if (v == null) return;
  x.dest = v === 'skip' ? { kind: 'skip' } : v[0] === 's' ? segDest(segs[Number(v.slice(1))]) : { kind: 'moment', id: Number(v.slice(1)) };
}

async function placeAll() {
  const segs = PM.segments(S.events, S.rep.derived);
  const v = await pickSheet({ title: 'In che turno?', options: segs.map(segOption) });
  if (v != null) S.ph.items.filter((x) => !x.dest).forEach((x) => { x.dest = segDest(segs[Number(v.slice(1))]); });
}

async function savePhotos() {
  const lost = S.ph.items.filter((x) => !x.dest).length;
  if (lost && !await confirmSheet({ title: `${lost} foto senza posto`, lines: ['Se continui restano fuori dalla partita (in galleria ci sono sempre).'], confirmLabel: 'Continua senza' })) return;
  const cur = S;
  const todo = S.ph.items.filter((x) => x.dest && x.dest.kind !== 'skip');
  const tail = new Map(); // dopo quale voce -> ultima voce nuova inserita li': piu' foto nello stesso punto restano in ordine
  for (const x of todo) {
    let id = x.dest.id;
    if (x.dest.kind === 'new') {
      const events = await D.listMatchEvents(cur.id);
      const after = tail.get(x.dest.afterId) ?? x.dest.afterId;
      const pos = after == null ? 0 : events.findIndex((e) => e.id === after) + 1;
      id = await D.addMatchEvent(cur.id, { type: 'moment', at: x.t ?? (pos ? events[pos - 1].at : null) ?? undefined, data: { phase: x.dest.phase, result: {}, done: false } }, pos);
      tail.set(x.dest.afterId, id);
    }
    const ev = await D.getMatchEvent(id);
    if (!ev) continue; // momento eliminato nel frattempo
    await D.setEventPhoto(id, PM.freeSlot(ev.photos), x.img);
    x.dest = { kind: 'skip' }; // gia' salvata: se qualcosa va storto piu' avanti non si ripete
  }
  if (S !== cur) return;
  dropPending();
  S.view = 'mom';
  history.replaceState(null, '', `#/log?m=${S.id}&v=mom`);
  toast(`${todo.length} foto salvate nella partita`);
}

function momentsHTML() {
  const all = S.events.filter((e) => e.type === 'moment');
  if (!all.length) return '<p class="empty">Nessun momento. Nel Tavolo tocca chi agisce, contro chi e cosa succede.</p><button type="button" class="mo-wide" data-shot="gallery">Foto della partita…</button>';
  const nTodo = all.filter(MO.isTodo).length;
  const list = S.todoOnly ? all.filter(MO.isTodo) : all;
  const out = [];
  let head = '';
  for (const ev of list) {
    const d = S.rep.derived[S.events.indexOf(ev)];
    const h = d.turn ? `${turnLabel()} ${d.turn} · turno di ${sideName(d.active)}` : 'Prima dell\'inizio';
    if (h !== head) { if (head) out.push('</ul>'); out.push(`<h2 class="lg-turn-h">${esc(h)}</h2><ul class="mo-list">`); head = h; }
    out.push(momentRow(ev));
  }
  if (head) out.push('</ul>');
  return `<button type="button" class="mo-wide mo-first" data-shot="gallery">Foto della partita…</button>
    <div class="chips"><button type="button" class="chip" data-act="show-all" aria-pressed="${!S.todoOnly}">Tutti (${all.length})</button>
      <button type="button" class="chip" data-act="show-todo" aria-pressed="${S.todoOnly}">Da completare (${nTodo})</button></div>
    ${list.length ? out.join('') : '<p class="empty">Niente da completare.</p>'}
    <h2>Per il video</h2>
    <button type="button" class="primary ph-main" data-act="pack">Pacchetto per il video…</button>
    <div class="row"><button type="button" data-act="outline">Copia scaletta</button><button type="button" data-act="ai-text">Copia per l'IA</button></div>
    <div class="row"><button type="button" data-act="summary">Copia riepilogo</button><button type="button" data-act="generate">Genera sticker…</button></div>`;
}

async function fillThumbs() {
  const cur = S;
  const spans = [...S.el.querySelectorAll('[data-img]')];
  const missing = [...new Set(spans.map((x) => Number(x.dataset.img)))].filter((id) => !thumbs.has(id));
  const rows = await Promise.all(missing.map((id) => D.getImage(id)));
  if (S !== cur) return;
  rows.forEach((row) => { if (row && !thumbs.has(row.id)) thumbs.set(row.id, URL.createObjectURL(row.thumb || row.blob)); });
  for (const x of spans) if (thumbs.has(Number(x.dataset.img))) x.innerHTML = `<img src="${thumbs.get(Number(x.dataset.img))}" alt="">`;
}

async function startFlow(side) {
  await phaseChange(S.phases[0].key);
  S.q = emptyQuick();
  await add({ type: 'turn-start', data: { initiative: { side, how: 'other', rolls: [], text: '' } } });
}

async function passFlow() {
  const here = repHere();
  if (roundOver(here)) await startFlow(here.firstSide);
  else {
    await add({ type: 'player-turn', side: 1 - here.active });
    await phaseChange(S.phases[0].key);
    S.q = emptyQuick();
  }
}

const newMoment = (extra = {}) => add({ type: 'moment', data: { phase: phaseNow(), result: {}, done: false }, ...extra });

// La scelta del file sta fuori da `run`: se Android non avvisa che e' stata annullata, il tavolo non resta bloccato.
async function shotFlow() {
  const cur = S;
  const file = await pickImage({ camera: true });
  if (!file || S !== cur) return;
  await run(async () => {
    const img = await preparePhoto(file);
    const id = await newMoment();
    await D.setEventPhoto(id, 'before', img);
    await openMoment(id, 'Salva e torna a scattare');
  });
}

async function noteMomentFlow() {
  const id = await newMoment();
  await openMoment(id, 'Salva e torna a scattare');
  const ev = await D.getMatchEvent(id);
  const empty = ev && ev.unitRef == null && ev.targetRef == null && !ev.note && !ev.photos && !MO.resultOf(ev).hasAny;
  if (!empty) return;
  await D.deleteMatchEvent(id);
  if (S && S.cursor != null) { S.cursor -= 1; S.inserted -= 1; }
}

async function openMoment(id, saveLabel) {
  const phases = S.gamePhases || MO.phasesOf('40k');
  const r = await momentSheet({ match: S.match, eventId: id, phases, sideName, roundLabel: turnLabel(), saveLabel, animOn: S.photosOn, actions: S.actions });
  if (!S) return;
  if (r === 'delete') {
    const ev = await D.getMatchEvent(id);
    if (ev && await confirmSheet({ title: 'Eliminare questo momento?', lines: ['Si eliminano anche le sue foto nell\'app.'], confirmLabel: 'Elimina', danger: true })) {
      const i = S.events.findIndex((e) => e.id === id);
      await D.deleteMatchEvent(id);
      if (S && S.cursor != null && i >= 0 && i < S.cursor) { S.cursor -= 1; S.inserted = Math.max(0, S.inserted - 1); }
    }
  } else if (r === 'sticker') {
    if (LS.isStickerEvent(await D.getMatchEvent(id))) location.hash = `#/anteprima?match=${S.id}&ev=${id}`;
    else toast('Per lo sticker scegli almeno chi agisce, o il bersaglio e cosa succede');
  } else if (r === 'anim') {
    await reload();
    if (S) await animSheet(id);
  }
}

const animSheet = (id) => photoSheet({ match: S.match, events: S.events, units: S.units, eventId: id,
  title: ML.describeEvent(S.events, S.events.findIndex((e) => e.id === id), S.rep, S.units, describeOpts()) });

const undoDisabled = () => (S.cursor != null ? S.inserted === 0 : S.events.length === 0);

function recentHTML() {
  const end = S.cursor != null ? S.cursor : S.events.length;
  const from = Math.max(0, end - 4);
  if (end === 0) return '<p class="empty">Nessuna voce nel log. Tocca «Nuova attivazione» nel Tavolo per registrare la prima.</p>';
  const rows = [];
  for (let i = end - 1; i >= from; i--) {
    const side = sideOfEvent(i);
    const n = photoCount(S.events[i]);
    rows.push(`<li><button type="button" class="lg-ev${side != null ? ' tm' + side : ''}" data-ev="${i}"><span class="lg-seq">${S.events[i].seq}</span><span class="lg-txt">${esc(ML.describeEvent(S.events, i, S.rep, S.units, describeOpts()))}</span>${n ? `<span class="lg-photos" aria-label="${n} foto">📷 ${n}</span>` : ''}<span class="lg-more" aria-hidden="true">⋮</span></button></li>`);
  }
  return `<h2>Ultime voci</h2><ul class="lg-recent-list" data-recent>${rows.join('')}</ul>`;
}

function rosterHTML(here) {
  const blocks = [0, 1].map((side) => {
    const units = [...here.units.values()].filter((u) => u.side === side);
    const s = (S.match.sides || [])[side] || {};
    return `<div class="lg-roster-side tm${side}" data-side="${side}">
      <h3 class="team-h">${mark(side)} ${esc(sideName(side))}${s.factionName && s.player ? ` <span class="meta">· ${esc(s.factionName)}</span>` : ''}</h3>
      ${units.length ? `<ul class="list">${units.map((u) => `
        <li class="item tm${side}"><button type="button" class="item-main lg-unit${u.incapacitated ? ' out' : ''}" data-unit-menu="${u.id}">
          <span class="item-name">${esc(u.name)}${S.phases ? `${unitNote(u.id)}${(unitOf(u.id).weapons || []).length ? `<small>${esc(unitOf(u.id).weapons.join(', '))}</small>` : ''}` : ''}</span>
          <span class="item-meta">${u.incapacitated ? downText() : u.modelsLost ? `${u.modelsLost} ${u.modelsLost === 1 ? 'modello perso' : 'modelli persi'}` : S.phases && u.max == null ? '' : (u.max != null ? 'ferite' : 'ferite non tracciate')}</span>
          ${u.max != null ? `<span class="lg-bar"><i style="width:${Math.round(100 * u.left / u.max)}%"></i></span>` : ''}
          <span class="lg-wounds" data-wounds="${u.id}">${woundsBadge(u)}</span>
        </button></li>`).join('')}</ul>` : `<p class="empty">Rosa vuota. Aggiungi ${S.phases ? 'le unità con i tasti qui sotto' : 'gli operativi con «+ Dalla squadra» o «+ A mano»'}.</p>`}
      ${S.phases ? `<button type="button" class="mo-wide" data-act="roster-import" data-side="${side}">Importa lista…</button>` : ''}
      <div class="row">
        <button type="button" data-act="roster-faction" data-side="${side}">+ Dalla ${esc(((S.game && S.game.labels && S.game.labels.faction) || 'fazione')).toLowerCase()}</button>
        <button type="button" data-act="${S.phases ? 'roster-many' : 'roster-manual'}" data-side="${side}">${S.phases ? '+ Elenco a mano' : '+ A mano'}</button>
      </div>
    </div>`;
  });
  return `<h2>Rosa</h2>${blocks.join('')}`;
}

const photoCount = (ev, always = ev.type === 'moment') => (!S.photosOn && !always ? 0 : Object.values(ev.photos || {}).filter((x) => x != null).length);

function cronHTML() {
  const { events, rep } = S;
  if (!events.length) return '<p class="empty">Nessuna voce nel log. Tocca «Nuova attivazione» nel Tavolo per registrare la prima.</p>';
  const warn = new Map();
  rep.warnings.forEach((w) => { if (!warn.has(w.index)) warn.set(w.index, []); warn.get(w.index).push(w.message); });
  const groups = [];
  events.forEach((ev, i) => {
    const t = rep.derived[i].turn;
    let g = groups[groups.length - 1];
    if (!g || g.turn !== t) { g = { turn: t, rows: [] }; groups.push(g); }
    g.rows.push(i);
  });
  const html = groups.map((g) => {
    const t = rep.turns.find((x) => x.n === g.turn);
    const head = g.turn === 0 ? 'Prima dell\'inizio' : `${turnLabel()} ${g.turn}${t && t.initiative ? ` · iniziativa: ${ML.initiativeText(t.initiative, sideName)}` : ''}`;
    return `<h2 class="lg-turn-h">${esc(head)}</h2><ul class="lg-ev-list">${g.rows.map((i) => {
      const ev = events[i];
      const sub = ev.type === 'damage' || ev.type === 'incapacitated' || ev.type === 'attack';
      return `<li><button type="button" class="lg-ev${sub ? ' sub' : ''}${warn.has(i) ? ' warn' : ''}${sideOfEvent(i) != null ? ' tm' + sideOfEvent(i) : ''}" data-ev="${i}">
        <span class="lg-seq">${ev.seq}</span>${sideOfEvent(i) != null ? mark(sideOfEvent(i)) : ''}
        <span class="lg-txt">${esc(ML.describeEvent(events, i, rep, S.units, describeOpts()))}${warn.has(i) ? `<small class="lg-wtxt">⚠ ${esc(warn.get(i).join('; '))}</small>` : ''}</span>${photoCount(ev) ? `<span class="lg-photos" aria-label="${photoCount(ev)} foto">📷 ${photoCount(ev)}</span>` : ''}
      </button></li>`;
    }).join('')}</ul>`;
  }).join('');
  return `<div class="row"><button type="button" data-act="summary">Copia riepilogo</button></div>${html}`;
}

// ---------- gestione dei tocchi ----------

function onClick(e) {
  if (!S) return;
  const view = e.target.closest('[data-view]');
  if (view) { setView(view.dataset.view); return; }
  const shot = e.target.closest('[data-shot]');
  if (shot) { (shot.dataset.shot === 'camera' ? shotFlow() : galleryFlow()).catch((err) => { console.error(err); toast('Errore: ' + err.message); }); return; }
  const ph = e.target.closest('[data-phase]');
  if (ph) { run(() => phaseChange(ph.dataset.phase)); return; }
  const qk = e.target.closest('[data-quick]');
  if (qk) { const id = Number(qk.dataset.id), f = qk.dataset.quick; S.q[f] = S.q[f] === id ? null : id; if (f === 'unit') S.q.weapons = []; draw(); return; }
  const qa = e.target.closest('[data-qaction]');
  if (qa) { const id = Number(qa.dataset.qaction); S.q.action = S.q.action === id ? null : id; draw(); return; }
  const qw = e.target.closest('[data-qweapon]');
  if (qw) { const w = qw.dataset.qweapon, on = S.q.weapons; S.q.weapons = on.includes(w) ? on.filter((x) => x !== w) : [...on, w]; draw(); return; }
  const res = e.target.closest('[data-result]');
  if (res) { run(() => quickSave(res.dataset.result)); return; }
  const pho = e.target.closest('[data-photo]');
  if (pho) { run(() => movePhoto(Number(pho.dataset.photo))); return; }
  const mo = e.target.closest('[data-moment]');
  if (mo) { run(() => openMoment(Number(mo.dataset.moment))); return; }
  const um = e.target.closest('[data-unit-menu]');
  if (um) { run(() => unitMenu(Number(um.dataset.unitMenu))); return; }
  const ev = e.target.closest('[data-ev]');
  if (ev) { run(() => eventMenu(Number(ev.dataset.ev))); return; }
  const btn = e.target.closest('[data-act]');
  if (!btn || btn.disabled) return;
  const side = Number(btn.dataset.side);
  const unit = Number(btn.dataset.unit);
  const acts = {
    activate: activationFlow,
    'next-turn': nextTurnFlow,
    score: scoreFlow,
    note: noteFlow,
    undo: undoFlow,
    'match-menu': matchMenu,
    start: () => startFlow(side),
    pass: passFlow,
    'moment-note': noteMomentFlow,
    'quick-swap': async () => { S.q = { ...S.q, swap: !S.q.swap, unit: S.q.target, target: S.q.unit, weapons: [] }; },
    'action-new': newAction,
    weapons: () => editWeapons(unit),
    'roster-import': () => importFlow(side),
    'quick-kind': () => D.updateMatch(S.id, { resultKind: quickKind() === 'wounds' ? 'models' : 'wounds' }),
    'quick-note': quickNote,
    pack: packFlow,
    outline: async () => { textSheet({ title: 'Scaletta del racconto', text: RP.outline(S.match, S.units, S.events, S.rep) }); },
    'ai-text': async () => { textSheet({ title: 'Testo per l\'IA', text: RP.aiPrompt(S.match, S.units, S.events, S.rep) }); },
    'photos-all': placeAll,
    'photos-save': savePhotos,
    'photos-cancel': async () => {
      if (await confirmSheet({ title: 'Lasciare le foto fuori?', lines: ['In galleria restano. Puoi sceglierle di nuovo quando vuoi.'], confirmLabel: 'Lascia fuori' })) { dropPending(); S.view = 'mom'; }
    },
    'roster-many': () => addMany(side),
    'show-all': async () => { S.todoOnly = false; },
    'show-todo': async () => { S.todoOnly = true; },
    generate: generateFlow,
    summary: showSummary,
    'end-insert': async () => { S.cursor = null; S.inserted = 0; },
    reopen: async () => { await D.endMatch(S.id, false); },
    'incap-yes': async () => { await incapFlow(unit, true); },
    'incap-no': async () => { await D.dismissIncapacitated(S.id, unit); },
    'roster-faction': () => addFromFaction(side),
    'roster-manual': () => addManual(side)
  };
  if (acts[btn.dataset.act]) run(acts[btn.dataset.act]);
}

function setView(v) {
  S.view = v;
  history.replaceState(null, '', `#/log?m=${S.id}${v === 'tavolo' ? '' : '&v=' + v}`);
  draw();
}

// ---------- flussi del tavolo ----------

async function activationFlow() {
  const here = repHere();
  const alive = [...here.units.values()].filter((u) => !u.incapacitated).sort(bySideThenName);
  const uid = await pickUnit('Chi attiva?', alive);
  if (uid == null) return;
  const activationId = await add({ type: 'activation', unitRef: uid });
  const actions = await D.listActions(S.match.gameId);
  for (;;) {
    const a = await pickAction(uid, actions);
    if (a == null || a === 'done') break;
    const w = await pickWeapon(uid);
    if (w === undefined) continue; // annullato: si torna alla scelta dell'azione, nulla scritto
    let target = null, amount = null;
    if (w) {
      target = await pickTarget(uid);
      if (target == null) continue;
      const t = repHere().units.get(target);
      amount = await keypadSheet({ title: `Danni a ${t.name}`, sub: t.max != null ? `Ferite ora: ${t.left}/${t.max}` : 'Ferite non tracciate', value: 0, okLabel: 'Conferma danno' });
      if (amount == null) continue;
    }
    const actionId = await add({ type: 'action', unitRef: uid, actionId: a.id, data: { actionName: a.name, source: activationId } });
    if (w) {
      const attackId = await add({ type: 'attack', unitRef: uid, targetRef: target, weaponId: w.id, data: { weaponName: w.name, source: actionId } });
      const damageId = await add({ type: 'damage', unitRef: uid, targetRef: target, data: { amount, source: attackId } });
      await maybeIncapacitate(target, damageId);
    }
  }
}

async function pickAction(uid, actions) {
  const v = await pickSheet({
    title: `${unitName(uid)}: azione`,
    options: [
      { value: 'done', label: 'Fine attivazione', primary: true },
      ...actions.map((a) => ({ value: 'a:' + a.id, label: a.label || a.name })),
      { value: 'other', label: 'Altra azione…' }
    ]
  });
  if (v == null || v === 'done') return v;
  if (v === 'other') {
    const f = await formSheet({ title: 'Altra azione', fields: [{ name: 'name', label: 'Nome dell\'azione', type: 'text', required: true }] });
    return f ? { id: null, name: f.name } : null;
  }
  const a = actions.find((x) => x.id === Number(v.slice(2)));
  return { id: a.id, name: a.name };
}

// undefined = annullato, null = senza arma, { id, name } = arma scelta.
async function pickWeapon(uid) {
  const mu = unitOf(uid);
  const weapons = mu && mu.unitId != null ? await D.listWeaponsOfUnit(mu.unitId) : [];
  const v = await pickSheet({
    title: `${unitName(uid)}: arma?`,
    options: [{ value: 'none', label: 'Senza arma', primary: true }, ...weapons.map((w) => ({ value: 'w:' + w.id, label: w.name })), { value: 'other', label: 'Altra arma…' }]
  });
  if (v == null) return undefined;
  if (v === 'none') return null;
  if (v === 'other') {
    const f = await formSheet({ title: 'Altra arma', fields: [{ name: 'name', label: 'Nome dell\'arma', type: 'text', required: true }] });
    return f ? { id: null, name: f.name } : undefined;
  }
  const w = weapons.find((x) => x.id === Number(v.slice(2)));
  return { id: w.id, name: w.name };
}

async function pickTarget(uid) {
  const me = unitOf(uid);
  const alive = [...repHere().units.values()].filter((u) => !u.incapacitated && u.id !== uid);
  const enemy = alive.filter((u) => u.side !== me.side).sort(bySideThenName);
  const own = alive.filter((u) => u.side === me.side).sort(bySideThenName);
  const v = await pickSheet({
    title: `Bersaglio di ${me.name}`,
    options: [...enemy.map((u) => unitOption(u)), ...own.map((u) => unitOption(u, ' · alleato'))]
  });
  return v == null ? null : Number(v);
}

// A 0 ferite chiede subito se e' incapacitato (la proposta resta anche come avviso nel tavolo).
async function maybeIncapacitate(targetId, damageId) {
  const t = repHere().units.get(targetId);
  if (!t || t.max == null || t.left !== 0 || t.incapacitated) return;
  const ok = await confirmSheet({ title: `${t.name} è a 0 ferite`, lines: ['Segnarlo come incapacitato?'], confirmLabel: 'Sì, incapacitato' });
  if (ok) await add({ type: 'incapacitated', unitRef: targetId, data: { source: damageId } });
  else await D.dismissIncapacitated(S.id, targetId);
}

async function incapFlow(unitId, yes) {
  if (yes) await add({ type: 'incapacitated', unitRef: unitId, data: {} });
}

const INITIATIVE_HOW = [{ value: 'roll', label: 'Tiro di dado' }, { value: 'choice', label: 'Scelta' }, { value: 'other', label: 'Altro' }];

function initiativeFields(ini = null) {
  const r = (ini && ini.rolls) || [];
  return [
    { name: 'side', label: 'Chi ha l\'iniziativa?', type: 'select', value: String(ini && ini.side != null ? ini.side : 0), options: [0, 1].map((i) => ({ value: String(i), label: sideName(i) })) },
    { name: 'how', label: 'Come l\'ha ottenuta?', type: 'select', value: (ini && ini.how) || 'roll', options: INITIATIVE_HOW },
    { name: 'r0', label: `Tiro di ${sideName(0)} (se tiro di dado)`, type: 'text', value: r[0] != null ? String(r[0]) : '' },
    { name: 'r1', label: `Tiro di ${sideName(1)} (se tiro di dado)`, type: 'text', value: r[1] != null ? String(r[1]) : '' },
    { name: 'text', label: 'Dettaglio (se «Altro»)', type: 'text', value: (ini && ini.text) || '' }
  ];
}

function initiativeFromForm(v) {
  const num = (s) => { const n = ML.parseCount(s); return n == null ? null : n; };
  return { side: Number(v.side), how: v.how, rolls: v.how === 'roll' ? [num(v.r0), num(v.r1)] : [], text: v.text };
}

async function nextTurnFlow() {
  const n = repHere().turn + 1;
  const v = await formSheet({ title: `${turnLabel()} ${n}: iniziativa`, submitLabel: `Inizia il ${turnLabel().toLowerCase()} ${n}`, fields: initiativeFields() });
  if (!v) return;
  await add({ type: 'turn-start', data: { initiative: initiativeFromForm(v) } });
}

const scoreFields = (ev = null) => [
  { name: 'side', label: 'A chi vanno i punti?', type: 'select', value: String(ev && ev.side != null ? ev.side : 0), options: [0, 1].map((i) => ({ value: String(i), label: sideName(i) })) },
  { name: 'points', label: 'Punti (anche negativi)', type: 'text', value: ev ? String((ev.data || {}).points ?? '') : '1' },
  { name: 'reason', label: 'Motivo (facoltativo)', type: 'text', value: ev ? (ev.data || {}).reason || '' : '' }
];

async function scoreFlow() {
  const v = await formSheet({ title: 'Punti', fields: scoreFields() });
  if (!v) return;
  const pts = ML.parseSigned(v.points);
  if (pts == null) { toast('Punti non validi'); return; }
  await add({ type: 'score', side: Number(v.side), data: { points: pts, reason: v.reason } });
}

async function noteFlow() {
  const v = await formSheet({ title: 'Nota', fields: [{ name: 'note', label: 'Testo', type: 'text', required: true }] });
  if (v) await add({ type: 'note', note: v.note });
}

async function undoFlow() {
  const idx = S.cursor != null ? S.cursor - 1 : null;
  const last = S.events[idx ?? S.events.length - 1];
  if (last && last.type === 'moment' && photoCount(last, true)
    && !await confirmSheet({ title: 'Annullare l\'ultimo momento?', lines: ['Si elimina anche la sua foto nell\'app.'], confirmLabel: 'Elimina', danger: true })) return;
  const ev = await D.undoMatchEvent(S.id, idx);
  if (!ev) return;
  if (S.cursor != null) { S.cursor = Math.max(0, S.cursor - 1); S.inserted = Math.max(0, S.inserted - 1); }
  toast('Annullata l\'ultima voce');
}

// ---------- rosa ----------

async function addFromFaction(side) {
  let fid = ((S.match.sides || [])[side] || {}).factionId;
  if (fid == null || !(await D.getFaction(fid))) {
    if (S.match.gameId == null) { toast('Il gioco non esiste più: aggiungi a mano'); return; }
    const factions = await D.listFactions(S.match.gameId);
    if (!factions.length) { toast('Nessuna squadra in Libreria: aggiungi a mano'); return; }
    const pick = await pickSheet({ title: 'Da quale squadra?', options: factions.map((f) => ({ value: String(f.id), label: f.name })) });
    if (pick == null) return;
    fid = Number(pick);
  }
  const units = await D.listUnits(fid);
  if (!units.length) { toast('Questa squadra non ha ancora miniature'); return; }
  const v = await formSheet({
    title: `Aggiungi a ${sideName(side)}`, submitLabel: 'Aggiungi',
    fields: [{ name: 'u', label: 'Scegli le miniature (una per ogni esemplare: scegline più volte aggiungendo di nuovo)', type: 'checks',
      options: units.map((u) => ({ value: String(u.id), label: `${u.name}${ML.parseWounds(u.stats && u.stats.wounds) ? ` (${u.stats.wounds} ferite)` : ''}` })) }]
  });
  if (!v || !v.u.length) return;
  const ids = await D.addMatchUnitsFromFaction(S.id, side, v.u.map(Number));
  if (S.phases) { // le armi della Libreria si scelgono al tavolo come quelle della lista importata
    for (const [i, uid] of v.u.entries()) await D.updateMatchUnit(ids[i], { weapons: (await D.listWeaponsOfUnit(Number(uid))).map((w) => w.name) });
  }
}

async function addManual(side) {
  const v = await formSheet({
    title: `Aggiungi a ${sideName(side)}`, submitLabel: 'Aggiungi',
    fields: [{ name: 'name', label: 'Nome', type: 'text', required: true }, { name: 'wounds', label: 'Ferite (vuoto = non tracciate)', type: 'text', value: '' }]
  });
  if (!v) return;
  await D.addMatchUnit(S.id, { side, name: v.name, maxWounds: v.wounds });
}

async function unitMenu(id) {
  const u = unitOf(id);
  const st = repHere().units.get(id);
  const items = [
    ...(S.phases ? [{ label: 'Armi…', run: () => run(() => editWeapons(id)) }] : []),
    { label: 'Ferite massime…', run: () => run(async () => {
      const f = await formSheet({ title: `Ferite di ${u.name}`, fields: [{ name: 'w', label: 'Ferite massime (vuoto = non tracciate)', type: 'text', value: u.maxWounds != null ? String(u.maxWounds) : '' }] });
      if (f) await D.updateMatchUnit(id, { maxWounds: f.w });
    }) },
    { label: 'Rinomina…', run: () => run(async () => {
      const f = await formSheet({ title: 'Rinomina', fields: [{ name: 'name', label: 'Nome', type: 'text', value: u.name, required: true }] });
      if (f) await D.updateMatchUnit(id, { name: f.name });
    }) },
    st && st.incapacitated
      ? { label: `Rimetti in gioco (toglie «${downText()}»)`, run: () => run(async () => {
        const ev = S.events.find((e) => e.type === 'incapacitated' && e.unitRef === id);
        const mo = S.events.find((e) => e.type === 'moment' && e.targetRef === id && MO.resultOf(e).destroyed);
        if (!ev && mo) await D.updateMatchEvent(mo.id, { data: { ...mo.data, result: { ...mo.data.result, destroyed: false } } });
        if (ev) await D.deleteMatchEvent(ev.id, { cascade: false });
      }) }
      : { label: `Segna ${downText()}`, run: () => run(async () => { await add({ type: 'incapacitated', unitRef: id, data: {} }); }) },
    { label: 'Rimuovi dalla rosa', danger: true, run: () => run(async () => {
      const ok = await D.removeMatchUnit(id);
      toast(ok ? 'Tolto dalla rosa' : 'Ha voci nel log: eliminale prima');
    }) }
  ];
  menuSheet(u.name, items);
}

// ---------- cronologia: modifica, elimina, inserisci ----------

async function eventMenu(i) {
  const ev = S.events[i];
  const items = [];
  // Sticker dal log (Passo 11): attivazione, azione, danno (risultato) e punti hanno uno sticker.
  if (LS.isStickerEvent(ev) && ev.id != null) {
    items.push({ label: 'Crea sticker', run: () => { location.hash = `#/anteprima?match=${S.id}&ev=${ev.id}`; } });
  }
  // Foto prima/dopo e testo per l'animazione (Passo 19): solo sulle azioni.
  if (S.photosOn && (ev.type === 'action' || ev.type === 'moment') && ev.id != null) {
    items.push({ label: 'Foto e animazione…', run: () => run(() => animSheet(ev.id)) });
  }
  items.push({ label: 'Modifica', run: () => run(() => editEvent(ev)) });
  if (isRebuild()) {
    items.push({ label: 'Inserisci prima di questa voce', run: () => { S.cursor = i; S.inserted = 0; S.view = 'tavolo'; draw(); } });
    items.push({ label: 'Inserisci dopo questa voce', run: () => { S.cursor = i + 1; S.inserted = 0; S.view = 'tavolo'; draw(); } });
  }
  items.push({ label: 'Elimina', danger: true, run: () => run(() => deleteEvent(ev)) });
  menuSheet(`${ev.seq}. ${ML.describeEvent(S.events, i, S.rep, S.units, describeOpts())}`, items);
}

async function deleteEvent(ev) {
  const ids = await D.previewDeleteEvent(ev.id);
  const lines = ids.length > 1 ? [`Verranno eliminate anche ${ids.length - 1} voci collegate (attacco, danni, incapacitato).`, 'Le ferite si ricalcolano.'] : ['Le ferite si ricalcolano.'];
  const ok = await confirmSheet({ title: 'Eliminare questa voce?', lines, confirmLabel: 'Elimina', danger: true });
  if (!ok) return;
  await D.deleteMatchEvent(ev.id, { cascade: true });
  toast('Voce eliminata');
}

const unitSelect = (name, label, value, { none = false } = {}) => ({
  name, label, type: 'select', value: value != null ? String(value) : '',
  options: [...(none ? [{ value: '', label: '(nessuno)' }] : []), ...S.units.map((u) => ({ value: String(u.id), label: `${u.name} (${sideName(u.side)})` }))]
});
const refOf = (s) => (s === '' || s == null ? null : Number(s));

async function editEvent(ev) {
  if (ev.type === 'moment') { await openMoment(ev.id); return; }
  const data = ev.data || {};
  let fields = [];
  switch (ev.type) {
    case 'turn-start': fields = initiativeFields(data.initiative); break;
    case 'activation':
    case 'incapacitated': fields = [unitSelect('unit', 'Operativo', ev.unitRef)]; break;
    case 'action':
      fields = [unitSelect('unit', 'Operativo', ev.unitRef), { name: 'name', label: 'Azione', type: 'text', value: data.actionName || '' },
        unitSelect('target', 'Bersaglio', ev.targetRef, { none: true }), { name: 'ap', label: 'Punti azione (facoltativo)', type: 'text', value: data.ap != null ? String(data.ap) : '' }];
      break;
    case 'attack':
      fields = [unitSelect('unit', 'Chi attacca', ev.unitRef), { name: 'weapon', label: 'Arma', type: 'text', value: data.weaponName || '' },
        unitSelect('target', 'Bersaglio', ev.targetRef, { none: true }), { name: 'dice', label: 'Dadi, colpi, parate, critici (facoltativo)', type: 'text', value: (data.dice && data.dice.text) || '' }];
      break;
    case 'damage':
      fields = [unitSelect('unit', 'Chi lo causa', ev.unitRef, { none: true }), unitSelect('target', 'Bersaglio', ev.targetRef), { name: 'amount', label: 'Ferite inflitte', type: 'text', value: String(data.amount ?? 0) }];
      break;
    case 'score': fields = scoreFields(ev); break;
    case 'player-turn': fields = [{ name: 'side', label: 'Di chi è il turno?', type: 'select', value: String(ev.side ?? 0), options: [0, 1].map((i) => ({ value: String(i), label: sideName(i) })) }]; break;
    case 'note': fields = [{ name: 'note', label: 'Testo', type: 'text', value: ev.note || '' }]; break;
    default: toast('Questa voce non si può modificare'); return;
  }
  const v = await formSheet({ title: `Modifica voce ${ev.seq}`, fields });
  if (!v) return;
  const changes = {};
  switch (ev.type) {
    case 'turn-start': changes.data = { ...data, initiative: initiativeFromForm(v) }; break;
    case 'activation':
    case 'incapacitated': changes.unitRef = refOf(v.unit); break;
    case 'action':
      changes.unitRef = refOf(v.unit); changes.targetRef = refOf(v.target);
      changes.data = { ...data, actionName: v.name || data.actionName, ap: v.ap === '' ? undefined : v.ap };
      if (v.name !== (data.actionName || '')) changes.actionId = null;
      break;
    case 'attack':
      changes.unitRef = refOf(v.unit); changes.targetRef = refOf(v.target);
      changes.data = { ...data, weaponName: v.weapon || data.weaponName, dice: v.dice ? { text: v.dice } : undefined };
      if (v.weapon !== (data.weaponName || '')) changes.weaponId = null;
      break;
    case 'damage': {
      const amount = ML.parseCount(v.amount);
      if (amount == null) { toast('Ferite non valide'); return; }
      changes.unitRef = refOf(v.unit); changes.targetRef = refOf(v.target); changes.data = { ...data, amount };
      break;
    }
    case 'score': {
      const pts = ML.parseSigned(v.points);
      if (pts == null) { toast('Punti non validi'); return; }
      changes.side = Number(v.side); changes.data = { ...data, points: pts, reason: v.reason };
      break;
    }
    case 'player-turn': changes.side = Number(v.side); break;
    case 'note': changes.note = v.note; break;
    default: break;
  }
  await D.updateMatchEvent(ev.id, changes);
  toast('Voce modificata, ferite ricalcolate');
}

// ---------- partita ----------

async function showSummary() {
  textSheet({ title: 'Riepilogo', text: ML.summarize(matchForText(), S.units, S.events, S.rep, { sideName }) });
}

// "Esporta PDF…" (Passo 13): il log in un PDF (stesso contenuto del riepilogo, impaginato) da salvare in Download o
// condividere con la share sheet di Android. Il PDF e' sempre in Download (la cartella dedicata e' solo per gli sticker).
async function exportPdfFlow() {
  if (!S.events.length) { toast('Il log è vuoto: non c\'è niente da esportare'); return; }
  const blob = new Blob([buildLogPdf(matchForText(), S.units, S.events, S.rep, { sideName })], { type: 'application/pdf' });
  const name = logPdfFilename(S.match.name || [0, 1].map(sideName).join(' vs '));
  const v = await pickSheet({
    title: 'Esporta il log in PDF',
    hint: `${name} · ${fmtBytes(blob.size)}`,
    options: [
      { value: 'save', label: 'Salva in Download', primary: true },
      { value: 'share', label: 'Condividi…', sub: 'Drive, e-mail, WhatsApp…' }
    ]
  });
  if (!v) return;
  if (v === 'save') { saveBlob(blob, name); toast(`Salvato ${name} in Download`); return; }
  const r = await shareBlobs([blob], [name]);
  if (r === 'saved') toast(`Condivisione non disponibile: salvato ${name} in Download`);
  else if (r === 'shared') toast('PDF condiviso');
}

// "Genera sticker della partita" (Passo 11): spunte per tipo, poi li disegna in sequenza nell'ordine del log e li mette in
// coda (nomi BR_<partita>_<nnn>_...png). Si puo' interrompere: quelli gia' in coda restano.
async function generateFlow() {
  const counts = LS.countByType(S.events);
  const total = LS.STICKER_TYPES.reduce((n, t) => n + counts[t], 0);
  if (!total) { toast('Nessuna voce da trasformare in sticker'); return; }
  const v = await formSheet({
    title: `Genera sticker della partita (${total} voci)`,
    submitLabel: 'Genera',
    fields: [{ name: 'types', label: 'Quali sticker', type: 'checks',
      options: LS.STICKER_TYPES.map((t) => ({ value: t, label: `${LS.TYPE_LABELS[t]} (${counts[t]})`, checked: counts[t] > 0 })) },
      { name: 'opts', label: 'Opzioni', type: 'checks', options: [{ value: 'team', label: 'Nomi col colore del team', checked: true }] }]
  });
  if (!v) return;
  const types = v.types.filter((t) => counts[t] > 0);
  if (!types.length) { toast('Nessun tipo scelto'); return; }
  const n = types.reduce((a, t) => a + counts[t], 0);
  let stop = false;
  const sheet = openSheet(`
    <h3 class="sheet-title">Genero gli sticker…</h3>
    <p class="sheet-text" data-gen-status>0 / ${n}</p>
    <progress class="gen-bar" data-gen-bar max="${n}" value="0"></progress>
    <div class="row"><button type="button" data-gen-stop>Interrompi</button></div>`, { onClose: () => { stop = true; } });
  sheet.querySelector('[data-gen-stop]').addEventListener('click', () => { stop = true; });
  let res;
  try {
    res = await generateForMatch(S.id, types, {
      shouldStop: () => stop,
      teamColors: (v.opts || []).includes('team'),
      onProgress: (d, t) => {
        const st = sheet.querySelector('[data-gen-status]');
        if (st) st.textContent = `${d} / ${t}`;
        const bar = sheet.querySelector('[data-gen-bar]');
        if (bar) bar.value = d;
      }
    });
  } finally {
    closeSheet();
  }
  const msg = `${res.done} sticker in coda${res.failed ? `, ${res.failed} non riusciti` : ''}${res.stopped ? ' (interrotto)' : ''}`;
  const done = openSheet(`
    <h3 class="sheet-title">${esc(msg)}</h3>
    <p class="sheet-text">Sono nell'ordine del log. Da Altro o dalla coda li salvi o li condividi tutti.</p>
    <div class="row"><button type="button" data-close>Chiudi</button><button type="button" class="primary" data-open-queue>Apri la coda</button></div>`);
  done.querySelector('[data-close]').addEventListener('click', closeSheet);
  done.querySelector('[data-open-queue]').addEventListener('click', () => { closeSheet(); location.hash = '#/coda'; });
}

// Pacchetto per il video (Passo 22): foto, sticker, cartelli e scaletta con un numero solo, nell'ordine della partita.
async function packFlow() {
  const files = RP.packItems(S.match, S.units, S.events, S.rep);
  const count = (k) => files.filter((f) => f.kind === k).length;
  const kinds = [['photo', 'Foto'], ['sticker', 'Sticker'], ['card', 'Cartelli di fine round']].filter(([k]) => count(k));
  const v = await formSheet({ title: 'Pacchetto per il video', submitLabel: 'Salva tutto', fields: [{ name: 'k', label: 'Tutto numerato nell\'ordine della partita', type: 'checks',
    options: [...kinds.map(([k, l]) => ({ value: k, label: `${l} (${count(k)})`, checked: true })), { value: 'text', label: 'Scaletta (file di testo)', checked: true }] }] });
  if (!v || !v.k.length) return;
  const want = files.filter((f) => v.k.includes(f.kind));
  let stop = false;
  const sheet = openSheet(`<h3 class="sheet-title">Preparo il pacchetto…</h3><p class="sheet-text" data-st></p><progress class="gen-bar" max="${want.length || 1}" value="0"></progress>
    <div class="row"><button type="button" data-cancel>Interrompi</button></div>`, { onClose: () => { stop = true; } });
  sheet.querySelector('[data-cancel]').addEventListener('click', closeSheet);
  const step = (text, n) => { sheet.querySelector('[data-st]').textContent = text; sheet.querySelector('progress').value = n; };
  const m = S.match, text = RP.outline(m, S.units, S.events, S.rep);
  const r = await renderPack(m, want, { shouldStop: () => stop, onProgress: (d, t) => step(`${d} di ${t}`, d) });
  if (r.stopped || stop) { toast('Interrotto: niente salvato'); return; }
  if (v.k.includes('text')) r.items.push({ blob: new Blob([text], { type: 'text/plain' }), name: `${(files[0] ? files[0].name.split('_').slice(0, 2).join('_') : 'BR_partita')}_scaletta.txt` });
  step('Salvo i file. Se Chrome chiede di scaricare più file, tocca Consenti.', want.length);
  const saved = await saveStickers(r.items, { gapMs: 400 });
  closeSheet();
  toast(savedText(saved) + (r.failed ? `, ${r.failed} non riusciti` : ''));
}

async function matchMenu() {
  menuSheet(S.match.name || 'Partita', [
    { label: 'Modifica dati partita…', run: () => run(async () => {
      const m = S.match;
      const L = (S.game && S.game.labels) || {};
      const factions = S.match.gameId != null ? await D.listFactions(S.match.gameId) : [];
      const fOptions = [{ value: '', label: '(scrivo il nome)' }, ...factions.map((f) => ({ value: String(f.id), label: f.name }))];
      const fVal = (i) => { const s = m.sides[i] || {}; return s.factionId != null && factions.some((f) => f.id === s.factionId) ? String(s.factionId) : ''; };
      const fName = (i) => { const s = m.sides[i] || {}; return fVal(i) ? '' : (s.factionName || ''); };
      const tc = ML.teamColors(m);
      const colorOptions = ML.TEAM_COLORS.map((c) => ({ value: c.key, label: c.label }));
      const v = await formSheet({ title: 'Partita', fields: [
        { name: 'name', label: 'Nome', type: 'text', value: m.name || '' },
        { name: 'mission', label: 'Missione', type: 'text', value: m.mission || '' },
        { name: 'p0', label: 'Giocatore 1', type: 'text', value: (m.sides[0] || {}).player || '' },
        { name: 'f0', label: `${L.faction || 'Fazione'} del giocatore 1`, type: 'select', value: fVal(0), options: fOptions },
        { name: 'n0', label: `Nome ${String(L.faction || 'fazione').toLowerCase()} 1 (solo se «scrivo il nome»)`, type: 'text', value: fName(0) },
        { name: 'p1', label: 'Giocatore 2', type: 'text', value: (m.sides[1] || {}).player || '' },
        { name: 'f1', label: `${L.faction || 'Fazione'} del giocatore 2`, type: 'select', value: fVal(1), options: fOptions },
        { name: 'n1', label: `Nome ${String(L.faction || 'fazione').toLowerCase()} 2 (solo se «scrivo il nome»)`, type: 'text', value: fName(1) },
        { name: 'c0', label: 'Colore del giocatore 1', type: 'select', value: tc[0].key, options: colorOptions },
        { name: 'c1', label: 'Colore del giocatore 2', type: 'select', value: tc[1].key, options: colorOptions },
        { name: 'notes', label: 'Note', type: 'text', value: m.notes || '' }] });
      if (!v) return;
      if (v.c0 === v.c1) { toast('I due team devono avere colori diversi'); return; }
      const sides = [0, 1].map((i) => {
        const f = factions.find((x) => String(x.id) === v['f' + i]);
        return { ...(m.sides[i] || {}), player: v['p' + i], color: v['c' + i], factionId: f ? f.id : null, factionName: f ? f.name : String(v['n' + i] || '').trim() };
      });
      await D.updateMatch(S.id, { name: v.name, mission: v.mission, notes: v.notes, sides });
    }) },
    { label: 'Cambia gioco…', run: () => run(async () => {
      const games = await D.listGames();
      const gid = await pickSheet({ title: 'Che gioco?', options: games.map((g) => ({ value: String(g.id), label: g.name, sub: g.id === S.match.gameId ? 'attuale' : '' })) });
      if (gid == null || Number(gid) === S.match.gameId) return;
      const ok = await confirmSheet({ title: 'Cambiare gioco?', lines: ['Cambiano le etichette (turni) e l\'elenco delle fazioni. Rosa e cronologia restano; i nomi delle fazioni restano come testo.'], confirmLabel: 'Cambia' });
      if (!ok) return;
      await D.changeMatchGame(S.id, Number(gid));
    }) },
    { label: isRebuild() ? 'Passa a «in diretta»' : 'Passa a «ricostruzione»', run: () => run(async () => { await D.updateMatch(S.id, { mode: isRebuild() ? 'live' : 'rebuild' }); S.cursor = null; }) },
    isDone()
      ? { label: 'Riapri la partita', run: () => run(async () => { await D.endMatch(S.id, false); }) }
      : { label: 'Termina la partita', run: () => run(async () => { await D.endMatch(S.id, true); }) },
    { label: `${S.photosOn ? 'Disattiva' : 'Attiva'} foto e animazione per ${S.match.gameName || 'questo gioco'}`, run: () => run(async () => {
      const on = !S.photosOn;
      await D.setPhotosEnabled(S.match.gameId, on);
      toast(on ? 'Foto e animazione attivate' : 'Foto e animazione disattivate: le foto già fatte restano');
    }) },
    ...(S.gamePhases ? [{ label: S.phases ? 'Usa il Tavolo classico (senza «Scatta»)' : 'Usa il Tavolo con «Scatta»', run: () => run(async () => {
      const on = !S.phases;
      await D.setMomentsEnabled(S.match.gameId, on);
      toast(on ? 'Tavolo con «Scatta»' : 'Tavolo classico: momenti e foto restano in Cronologia');
    }) }] : []),
    { label: 'Copia riepilogo', run: () => run(showSummary) },
    { label: 'Esporta PDF…', run: () => run(exportPdfFlow) },
    { label: 'Genera sticker della partita…', run: () => run(generateFlow) },
    { label: 'Elimina partita', danger: true, run: async () => {
      const ok = await confirmSheet({ title: 'Eliminare la partita?', lines: [`Verranno eliminate ${S.events.length} voci e la rosa. Non si può annullare.`], confirmLabel: 'Elimina', danger: true });
      if (!ok) return;
      await D.deleteMatch(S.id);
      toast('Partita eliminata');
      location.hash = '#/log';
    } }
  ]);
}
