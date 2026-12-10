// Log della partita (Passo 10): elenco delle partite e creazione. La partita aperta vive in logmatch.js.
// Route: #/log (elenco), #/log?m=<id> (partita; &v=cron = cronologia).

import * as D from '../db.js';
import * as ML from '../matchlog.js';
import { parseHash, toast } from '../app.js';
import * as K from '../ktcimport.js';
import { esc, menuSheet, confirmSheet, formSheet, pickSheet, noticeSheet } from '../ui.js';

let child = null; // modulo logmatch.js mentre una partita e' aperta

export function cleanup() {
  if (child && child.cleanup) child.cleanup();
  child = null;
}

export async function render(el) {
  const { query } = parseHash();
  const m = Number(query.get('m'));
  if (m) {
    child = await import('./logmatch.js');
    await child.renderMatch(el, m, query);
    return;
  }
  await listScreen(el);
}

const sideLabel = (s, i) => (s && (s.player || s.factionName)) || `Lato ${i + 1}`;
const vsText = (m) => (m.name || (m.sides || []).map(sideLabel).join(' vs '));

function dateText(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

async function listScreen(el) {
  await D.ready();
  const matches = await D.listMatches();
  const counts = await Promise.all(matches.map(async (m) => {
    const ev = await D.listMatchEvents(m.id);
    return { turns: ev.filter((e) => e.type === 'turn-start').length, events: ev.length };
  }));
  const labelOf = (m, c) => `${m.gameName || 'Gioco eliminato'} · ${m.status === 'done' ? 'terminata' : 'in corso'} · ${c.turns} ${m.turnLabel || 'Turno'} · ${c.events} voci${m.startedAt ? ' · ' + dateText(m.startedAt) : ''}`;

  el.innerHTML = `
    <div class="section-head"><h1>Log</h1>
      <button type="button" class="add" data-new aria-label="Nuova partita">+</button></div>
    <p class="meta">Registra la partita mentre giochi, o ricostruiscila dopo a mano: il battle report si ricava da qui.</p>
    <button type="button" class="lg-import" data-import>⇩ Importa dalla KT Companion</button>
    <input type="file" accept=".json,application/json" hidden data-import-file>
    ${matches.length ? `<ul class="list" data-list="match">${matches.map((m, i) => `
      <li class="item">
        <a class="item-main" href="#/log?m=${m.id}">
          <span class="item-name">${esc(vsText(m))}${m.mission ? ` <span class="meta">· ${esc(m.mission)}</span>` : ''}</span>
          <span class="item-meta">${esc(labelOf(m, counts[i]))}</span>
          <span class="item-meta lg-teams">${ML.teamColors(m).map((c, k) => `<span style="color:${c.hex}">${ML.TEAM_MARKS[k]} ${esc(sideLabel((m.sides || [])[k], k))}</span>`).join(' · ')}</span>
          <span class="chev">›</span>
        </a>
        <button type="button" class="kebab" data-menu="${m.id}" aria-label="Menu di ${esc(vsText(m))}">⋮</button>
      </li>`).join('')}</ul>`
    : '<p class="empty">Nessuna partita. Tocca + per iniziarne una.</p>'}`;

  el.querySelector('[data-new]').addEventListener('click', () => newMatch());
  const fileInput = el.querySelector('[data-import-file]');
  el.querySelector('[data-import]').addEventListener('click', () => { fileInput.value = ''; fileInput.click(); });
  fileInput.addEventListener('change', () => { const f = fileInput.files && fileInput.files[0]; if (f) importKtc(f); });
  el.querySelectorAll('[data-menu]').forEach((b) => b.addEventListener('click', () => {
    const m = matches.find((x) => x.id === Number(b.dataset.menu));
    menuSheet(vsText(m), [
      { label: 'Apri', run: () => { location.hash = `#/log?m=${m.id}`; } },
      { label: 'Nuova partita con la stessa rosa', run: async () => {
        try { const id = await D.duplicateMatchRoster(m.id); toast('Rosa duplicata'); location.hash = `#/log?m=${id}`; } catch (err) { console.error(err); toast('Errore: ' + err.message); }
      } },
      { label: 'Elimina partita', danger: true, run: async () => {
        const ev = await D.listMatchEvents(m.id);
        const ok = await confirmSheet({ title: `Eliminare «${vsText(m)}»?`, lines: [`Verranno eliminate ${ev.length} voci del log e la rosa. Non si può annullare.`], confirmLabel: 'Elimina', danger: true });
        if (!ok) return;
        await D.deleteMatch(m.id);
        toast('Partita eliminata');
        listScreen(el);
      } }
    ]);
  }));
}

async function newMatch() {
  const games = await D.listGames();
  if (!games.length) { toast('Aggiungi prima un gioco in Libreria'); return; }
  const last = await D.getSetting('lastLogGameId', null);
  const ordered = [...games].sort((a, b) => (b.id === last) - (a.id === last));
  const gid = await pickSheet({ title: 'Che gioco?', options: ordered.map((g) => ({ value: String(g.id), label: g.name, sub: g.id === last ? 'ultimo usato' : '' })) });
  if (gid == null) return;
  const game = games.find((g) => g.id === Number(gid));
  const factions = await D.listFactions(game.id);
  const fOptions = [{ value: '', label: '(scrivo il nome)' }, ...factions.map((f) => ({ value: String(f.id), label: f.name }))];
  const L = game.labels || {};
  const v = await formSheet({
    title: `Nuova partita - ${game.name}`,
    submitLabel: 'Crea',
    fields: [
      { name: 'name', label: 'Nome della partita (facoltativo)', type: 'text', value: '' },
      { name: 'mission', label: 'Missione (facoltativo)', type: 'text', value: '' },
      { name: 'mode', label: 'Modalità', type: 'select', value: 'live', options: [{ value: 'live', label: 'In diretta (al tavolo)' }, { value: 'rebuild', label: 'Ricostruzione (dopo, a mano)' }] },
      { name: 'p0', label: 'Giocatore 1', type: 'text', value: '' },
      { name: 'f0', label: `${L.faction || 'Fazione'} del giocatore 1`, type: 'select', value: '', options: fOptions },
      { name: 'n0', label: `Nome ${String(L.faction || 'fazione').toLowerCase()} 1 (solo se «scrivo il nome»)`, type: 'text', value: '' },
      { name: 'c0', label: 'Colore del giocatore 1', type: 'select', value: 'blu', options: ML.TEAM_COLORS.map((c) => ({ value: c.key, label: c.label })) },
      { name: 'p1', label: 'Giocatore 2', type: 'text', value: '' },
      { name: 'f1', label: `${L.faction || 'Fazione'} del giocatore 2`, type: 'select', value: '', options: fOptions },
      { name: 'n1', label: `Nome ${String(L.faction || 'fazione').toLowerCase()} 2 (solo se «scrivo il nome»)`, type: 'text', value: '' },
      { name: 'c1', label: 'Colore del giocatore 2', type: 'select', value: 'arancione', options: ML.TEAM_COLORS.map((c) => ({ value: c.key, label: c.label })) }
    ]
  });
  if (!v) return;
  if (v.c0 === v.c1) { toast('I due team devono avere colori diversi'); return; }
  try {
    const side = (i) => {
      const f = factions.find((x) => String(x.id) === v['f' + i]);
      return { player: v['p' + i], factionId: f ? f.id : null, factionName: f ? f.name : v['n' + i], color: v['c' + i] };
    };
    const id = await D.createMatch({ gameId: game.id, name: v.name, mission: v.mission, mode: v.mode, sides: [side(0), side(1)] });
    await D.setSetting('lastLogGameId', game.id);
    location.hash = `#/log?m=${id}`;
  } catch (err) { console.error(err); toast('Errore: ' + err.message); }
}


// ---------- import dalla KT Companion (Passo 18) ----------
// File: KT Companion > Storico > partita > "Esporta per Sticker Battle Report" (o il suo export dello Storico).
// Passi: partita (se sono piu') -> gioco -> squadre -> operativi (proposte dai nomi) -> riepilogo -> partita in ricostruzione.
async function importKtc(file) {
  let f;
  try { f = K.parseKtcFile(await file.text()); } catch (err) {
    await noticeSheet({ title: 'File non valido', lines: [err.message, 'Serve il file della KT Companion: Storico > partita > «Esporta per Sticker Battle Report».'] });
    return;
  }
  let p = f.partite[0];
  if (f.partite.length > 1) {
    const i = await pickSheet({ title: 'Quale partita?', options: f.partite.map((x, k) => ({ value: String(k), label: K.gameLabel(x, f.nomiEN), sub: K.gameSub(x) })) });
    if (i == null) return;
    p = f.partite[Number(i)];
  }
  const already = await D.findImportedMatch(p.id);
  if (already) {
    const ok = await confirmSheet({ title: 'Partita già importata', lines: [`Questa partita è già nel Log («${vsText(already)}»). Importandola di nuovo ne nasce un'altra.`], confirmLabel: 'Importa di nuovo' });
    if (!ok) return;
  }
  const games = await D.listGames();
  if (!games.length) { toast('Aggiungi prima un gioco in Libreria'); return; }
  const kts = games.filter((g) => K.normName(g.name) === 'kill team');
  let game = kts.length === 1 ? kts[0] : null;
  if (!game) {
    const gid = await pickSheet({ title: 'In quale gioco?', options: games.map((g) => ({ value: String(g.id), label: g.name })) });
    if (gid == null) return;
    game = games.find((g) => g.id === Number(gid));
  }
  const plan = K.buildPlan(p, f);
  const L = game.labels || {};
  const factions = await D.listFactions(game.id);
  const teamText = (s) => [plan.sides[s].teamEN, plan.sides[s].teamIT].filter((x, k, a) => x && a.indexOf(x) === k).join(' / ') || '?';
  const who = (s) => plan.sides[s].player || `Giocatore ${s + 1}`;
  const sv = await formSheet({
    title: `Squadre - ${game.name}`,
    submitLabel: 'Avanti',
    fields: [0, 1].flatMap((s) => [
      { name: 'f' + s, label: `${L.faction || 'Fazione'} di ${who(s)}: ${teamText(s)}`, type: 'select',
        value: String(K.bestMatch(K.factionNames(plan, s), factions) ?? ''),
        options: [{ value: '', label: `(nessuna: solo il nome «${plan.sides[s].teamEN || plan.sides[s].teamIT}»)` }, ...factions.map((x) => ({ value: String(x.id), label: x.name }))] },
      { name: 'c' + s, label: `Colore di ${who(s)}`, type: 'select', value: ML.DEFAULT_TEAM_KEYS[s], options: ML.TEAM_COLORS.map((c) => ({ value: c.key, label: c.label })) }
    ])
  });
  if (!sv) return;
  if (sv.c0 === sv.c1) { toast('I due team devono avere colori diversi'); return; }
  const chosen = [0, 1].map((s) => factions.find((x) => String(x.id) === sv['f' + s]) || null);
  const lib = await Promise.all(chosen.map((fc) => (fc ? D.listUnits(fc.id) : [])));
  const unitsWithLib = plan.units.filter((u) => lib[u.side].length);
  let uv = {};
  if (unitsWithLib.length) {
    uv = await formSheet({
      title: 'Abbina gli operativi alla Libreria',
      submitLabel: 'Avanti',
      fields: unitsWithLib.map((u) => ({
        name: u.key, type: 'select', label: `${who(u.side)} · ${u.nameEN || u.nameIT}${u.nameEN && u.nameIT ? ` (${u.nameIT})` : ''}`,
        value: String(K.bestMatch(K.unitNames(u), lib[u.side]) ?? ''),
        options: [{ value: '', label: `(solo il nome: ${K.rosterName(u, null)})` }, ...lib[u.side].map((x) => ({ value: String(x.id), label: x.name }))]
      }))
    });
    if (!uv) return;
  }
  const choice = {
    gameId: game.id,
    sides: [0, 1].map((s) => ({ factionId: chosen[s] ? chosen[s].id : null, factionName: chosen[s] ? chosen[s].name : (plan.sides[s].teamEN || plan.sides[s].teamIT), color: sv['c' + s] })),
    units: Object.fromEntries(plan.units.map((u) => {
      const lu = uv[u.key] ? lib[u.side].find((x) => String(x.id) === uv[u.key]) : null;
      return [u.key, { unitId: lu ? lu.id : null, name: K.rosterName(u, lu) }];
    }))
  };
  const ok = await confirmSheet({ title: `Importare ${who(0)} vs ${who(1)}?`, lines: K.planSummary(plan), confirmLabel: 'Importa' });
  if (!ok) return;
  try {
    const id = await D.importKtcMatch(plan, choice);
    await D.setSetting('lastLogGameId', game.id);
    toast('Partita importata');
    location.hash = `#/log?m=${id}&v=cron`;
  } catch (err) { console.error(err); toast('Errore: ' + err.message); }
}
