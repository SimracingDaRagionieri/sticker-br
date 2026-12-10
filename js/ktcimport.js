// Import di una partita dalla KT Companion (Passo 18). PURO: niente DOM ne' database, testato in Node.
// Il file viene da KT Companion > Storico > partita > "Esporta per Sticker Battle Report" (con i nomi inglesi in
// `nomiEN`) oppure dal suo backup/export dello Storico (solo nomi italiani: l'abbinamento resta da confermare).
//
// La companion NON registra azioni ne' armi e il danno non dice chi l'ha fatto: l'attaccante si deduce
// dall'operativo attivo in quel momento (vedi buildPlan). Le azioni si aggiungono poi a mano in ricostruzione.

export const KTC_APP = 'kill-team-companion';
const SIDES = ['A', 'B'];
const PV_REASON = { crit: 'Op Critica', tac: 'Op Tattica', pittura: 'Pittura' };

// ---------- lettura del file ----------

// Restituisce { partite, nomiEN, nomi } oppure lancia un errore con un messaggio leggibile.
export function parseKtcFile(text) {
  let d;
  try { d = JSON.parse(String(text || '').replace(/^﻿/, '')); } catch { throw new Error('Il file non è un JSON valido'); }
  if (!d || typeof d !== 'object' || d.app !== KTC_APP) throw new Error('Non è un file della KT Companion');
  const partite = Array.isArray(d.partite) ? d.partite.filter(validGame) : [];
  if (!partite.length) throw new Error('Nel file non ci sono partite');
  const nomiEN = d.nomiEN && typeof d.nomiEN === 'object' ? { teams: d.nomiEN.teams || {}, agenti: d.nomiEN.agenti || {} } : { teams: {}, agenti: {} };
  const nomi = d.nomi && typeof d.nomi === 'object' ? { killzone: d.nomi.killzone || {}, opCrit: d.nomi.opCrit || {} } : { killzone: {}, opCrit: {} };
  partite.sort((a, b) => (b.data || 0) - (a.data || 0));
  return { partite, nomiEN, nomi, forStickerBR: d.per === 'sticker-br' };
}

function validGame(p) {
  if (!p || typeof p !== 'object' || !p.finale || !p.giocatori) return false;
  return SIDES.every((l) => p.giocatori[l] && p.finale.giocatori && p.finale.giocatori[l] && Array.isArray(p.finale.giocatori[l].roster));
}

const teamIdOf = (p, l) => p.giocatori[l].teamId ?? p.finale.giocatori[l].teamId ?? null;

// Riga per la scelta della partita.
export function gameLabel(p, nomiEN = { teams: {} }) {
  const side = (l) => {
    const g = p.giocatori[l];
    const team = nomiEN.teams[teamIdOf(p, l)] || g.teamNome || '?';
    return `${g.nome || (l === 'A' ? 'Giocatore 1' : 'Giocatore 2')} (${team})`;
  };
  return `${side('A')} vs ${side('B')}`;
}

export function gameSub(p) {
  const d = new Date(p.data || 0);
  const pad = (n) => String(n).padStart(2, '0');
  const date = `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
  const ev = (p.eventi || []).length;
  return `${date} · ${p.giocatori.A.totale ?? 0}-${p.giocatori.B.totale ?? 0} · ${ev ? `${ev} voci` : 'senza cronologia'}`;
}

// ---------- abbinamento dei nomi ----------

export function normName(s) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}
const stripNumber = (s) => String(s || '').replace(/\s+\d+$/, '');

// Somiglianza 0..1 fra due nomi: 1 se uguali (senza maiuscole/accenti/punteggiatura), altrimenti parole in comune.
export function similarity(a, b) {
  const x = normName(a), y = normName(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  const tx = new Set(x.split(' ')), ty = new Set(y.split(' '));
  let common = 0;
  for (const t of tx) if (ty.has(t)) common++;
  const jac = common / (tx.size + ty.size - common);
  const inside = (x.includes(y) || y.includes(x)) ? 0.15 : 0;
  return Math.min(0.95, jac + inside);
}

// Miglior elemento per uno dei nomi candidati (soglia 0.5). items: [{ id, name }]. Restituisce id o null.
export function bestMatch(names, items, min = 0.5) {
  let best = null, score = 0;
  for (const it of items) {
    for (const n of names) {
      const s = similarity(n, it.name);
      if (s > score) { score = s; best = it; }
    }
  }
  return best && score >= min ? best.id : null;
}

// Proposte: fazione per lato e miniatura per operativo (la stessa miniatura puo' servire piu' operativi).
export const factionNames = (plan, side) => [plan.sides[side].teamEN, plan.sides[side].teamIT].filter(Boolean);
export const unitNames = (u) => [u.nameEN, stripNumber(u.nameIT)].filter(Boolean);

// Nome dell'operativo nella partita: quello della Libreria se abbinato, altrimenti inglese, altrimenti italiano.
export function rosterName(u, libUnit) {
  if (libUnit && libUnit.name) return libUnit.name;
  if (u.nameEN) {
    const n = /\s(\d+)$/.exec(u.nameIT || '');
    return n ? `${u.nameEN} ${n[1]}` : u.nameEN;
  }
  return u.nameIT || 'Operativo';
}

// ---------- dalla partita della companion al piano di import ----------

// Eventi consecutivi uguali (es. 3 tocchi su "-1 ferita") diventano uno solo, come fa la companion.
function mergeable(a, b) {
  if (!a || a.ps !== b.ps || a.a.t !== b.a.t || a.a.lato !== b.a.lato) return false;
  if (a.a.t === 'ferite') return a.a.uid === b.a.uid && Math.sign(a.a.delta) === Math.sign(b.a.delta);
  if (a.a.t === 'pv') return a.a.voce === b.a.voce && Math.sign(a.a.delta) === Math.sign(b.a.delta);
  return false;
}
function compact(eventi) {
  const out = [];
  for (const ev of eventi || []) {
    if (!ev || !ev.a || ev.annullato) continue;
    const prev = out[out.length - 1];
    if (mergeable(prev, ev)) out[out.length - 1] = { ...prev, a: { ...prev.a, delta: prev.a.delta + ev.a.delta } };
    else out.push(ev);
  }
  return out;
}

function diceText(a) {
  const f = (Array.isArray(a.facce) ? a.facce : []).filter((v) => v >= 1 && v <= 6).sort((x, y) => y - x);
  const s = Number(a.soglia) || 0;
  return `${a.tipo === 'difesa' ? 'Difesa' : 'Attacco'} ${s ? s + '+' : ''}: ${f.join(' ') || '-'}`.replace(' :', ':');
}

// Piano: tutto cio' che serve per creare la partita, con chiavi al posto degli id del database.
//   units:  [{ key, side, agenteId, nameIT, nameEN, maxWounds }]
//   events: [{ key, type, side, unitKey, targetKey, sourceKey, data, note, at }]
//   stats:  conteggi per la conferma; warn: { guessed, unknown, heals }
export function buildPlan(p, { nomiEN = { teams: {}, agenti: {} }, nomi = { killzone: {}, opCrit: {} } } = {}) {
  const sideIdx = { A: 0, B: 1 };
  const sides = SIDES.map((l) => {
    const g = p.giocatori[l];
    const tid = teamIdOf(p, l);
    return { player: String(g.nome || '').trim(), teamId: tid, teamIT: g.teamNome || p.finale.giocatori[l].teamNome || '', teamEN: (tid && nomiEN.teams[tid]) || '' };
  });
  const units = [];
  const unitByKey = new Map();
  for (const l of SIDES) {
    const tid = teamIdOf(p, l);
    for (const a of p.finale.giocatori[l].roster) {
      const u = { key: `${l}:${a.uid}`, side: sideIdx[l], agenteId: a.agenteId, nameIT: String(a.nome || '').trim(), nameEN: (tid && nomiEN.agenti[tid] && nomiEN.agenti[tid][a.agenteId]) || '', maxWounds: Number.isInteger(a.feriteMax) && a.feriteMax > 0 ? a.feriteMax : null };
      units.push(u);
      unitByKey.set(u.key, u);
    }
  }
  const sideOfKey = (k) => (unitByKey.has(k) ? unitByKey.get(k).side : null);
  const unitKey = (lato, uid) => { const k = `${lato}:${uid}`; return unitByKey.has(k) ? k : null; };
  const label = (k) => { const u = unitByKey.get(k); return u ? (u.nameEN || u.nameIT) : '?'; };

  const events = [];
  const warn = { guessed: 0, unknown: 0, heals: 0 };
  let n = 0;
  const push = (e) => { const ev = { key: `e${++n}`, type: 'note', side: null, unitKey: null, targetKey: null, sourceKey: null, data: {}, note: '', at: null, ...e }; events.push(ev); return ev.key; };

  let active = null;      // { key, side, evKey } ultima attivazione del turno
  let lastVictim = null;  // ultimo bersaglio colpito dall'operativo attivo
  let dice = [];          // tiri dall'ultima attivazione/danno
  const lastDamage = new Map();
  const ploys = [{}, {}]; // nome -> chiave della nota (per "annulla stratagemma")

  for (const ev of compact(p.eventi)) {
    const a = ev.a;
    const at = Number.isFinite(ev.ts) ? ev.ts : null;
    switch (a.t) {
      case 'avviaPuntoSvolta':
        push({ type: 'turn-start', data: { initiative: { side: sideIdx[a.iniziativa] ?? null, how: 'other', rolls: [], text: '' } }, at });
        active = null; lastVictim = null; dice = []; ploys[0] = {}; ploys[1] = {};
        break;
      case 'stato': {
        const k = unitKey(a.lato, a.uid);
        if (!k) break;
        if (a.stato === 'attivato') {
          const evKey = push({ type: 'activation', unitKey: k, at });
          active = { key: k, side: sideOfKey(k), evKey }; lastVictim = null; dice = [];
        } else if (a.stato === 'neutralizzato') {
          push({ type: 'incapacitated', unitKey: k, sourceKey: lastDamage.get(k) || null, at });
        }
        break;
      }
      case 'ferite': {
        const k = unitKey(a.lato, a.uid);
        if (!k || !a.delta) break;
        if (a.delta > 0) {
          push({ type: 'note', note: `${label(k)} recupera ${a.delta} ${a.delta === 1 ? 'ferita' : 'ferite'}`, at });
          warn.heals++;
          break;
        }
        let attacker = null;
        if (active && active.side !== sideOfKey(k)) attacker = active.key;
        else if (active && active.key === k && lastVictim) attacker = lastVictim; // si rivale in mischia
        if (attacker) warn.guessed++; else warn.unknown++;
        let source = active ? active.evKey : null;
        if (dice.length) {
          source = push({ type: 'attack', unitKey: attacker, targetKey: k, sourceKey: source, data: { weaponName: '', dice: { text: dice.join(' · ') } }, at });
          dice = [];
        }
        const dKey = push({ type: 'damage', unitKey: attacker, targetKey: k, sourceKey: source, data: { amount: -a.delta }, at });
        lastDamage.set(k, dKey);
        if (active && attacker === active.key) lastVictim = k;
        break;
      }
      case 'dadi':
        dice.push(diceText(a));
        break;
      case 'pv':
        if (a.delta) push({ type: 'score', side: sideIdx[a.lato], data: { points: a.delta, reason: PV_REASON[a.voce] || '' }, at });
        break;
      case 'espediente': {
        const s = sideIdx[a.lato];
        if (s == null) break;
        const prev = ploys[s][a.nome];
        if (prev) { // seconda pressione = annulla
          const i = events.findIndex((e) => e.key === prev);
          if (i >= 0) events.splice(i, 1);
          delete ploys[s][a.nome];
        } else {
          const who = sides[s].player || `Giocatore ${s + 1}`;
          ploys[s][a.nome] = push({ type: 'note', side: s, note: `${who}: stratagemma ${a.nome}${a.costo ? ` (${a.costo} PC)` : ''}`, at });
        }
        break;
      }
      default:
        break; // fase, PC, timer, segnalini, Op Tattica/Critica, ordini: non servono agli sticker
    }
  }

  // PV da uccisioni: la companion li calcola a fine partita
  for (const l of SIDES) {
    const kill = Number(p.giocatori[l].pv && p.giocatori[l].pv.kill) || 0;
    if (kill) push({ type: 'score', side: sideIdx[l], data: { points: kill, reason: 'Uccisioni (fine partita)' }, at: p.data || null });
  }

  const kz = p.killzone ? (nomi.killzone[p.killzone] || p.killzone) : '';
  const crit = p.opCrit != null ? (nomi.opCrit[String(p.opCrit)] || `Op Critica ${p.opCrit}`) : '';
  const notes = ['Importata dalla KT Companion.'];
  for (const l of SIDES) {
    const g = p.giocatori[l];
    const pv = g.pv || {};
    notes.push(`${g.nome || l}: ${g.totale ?? 0} PV (Crit ${pv.crit ?? 0}, Tac ${pv.tac ?? 0}, Kill ${pv.kill ?? 0}, Pittura ${pv.pittura ?? 0})${g.opTat ? ` · Op Tattica: ${g.opTat}` : ''}`);
  }
  if (p.durataMs > 0) notes.push(`Durata: ${Math.round(p.durataMs / 60000)} min`);

  const count = (t) => events.filter((e) => e.type === t).length;
  return {
    sourceId: p.id || null,
    startedAt: p.iniziataAlle || p.data || null,
    endedAt: p.data || null,
    done: p.finita !== false,
    mission: [kz, crit].filter(Boolean).join(' · '),
    notes: notes.join('\n'),
    sides, units, events, warn,
    stats: { units: units.length, events: events.length, turns: count('turn-start'), activations: count('activation'), damages: count('damage'), incapacitated: count('incapacitated'), scores: count('score'), notes: count('note') },
    hasLog: Array.isArray(p.eventi) && p.eventi.length > 0
  };
}

// Righe del riepilogo prima di importare.
export function planSummary(plan) {
  const s = plan.stats;
  const lines = [
    `${s.units} operativi, ${s.turns} turning point, ${s.activations} attivazioni, ${s.damages} danni, ${s.incapacitated} incapacitati, ${s.scores} voci di punti, ${s.notes} note.`
  ];
  if (!plan.hasLog) lines.push('La partita non ha la cronologia (la companion la tiene solo per le ultime 20): arrivano solo la rosa e le note.');
  if (plan.warn.guessed) lines.push(`Chi fa il danno è dedotto dall'operativo attivo (${plan.warn.guessed} danni): controllalo in Cronologia.`);
  if (plan.warn.unknown) lines.push(`${plan.warn.unknown === 1 ? '1 danno' : plan.warn.unknown + ' danni'} senza attaccante (nessun operativo avversario attivo).`);
  if (plan.warn.heals) lines.push(`Le ferite recuperate (${plan.warn.heals}) diventano note: il log non gestisce le cure.`);
  lines.push('Azioni e armi non sono nel file della companion: aggiungile in Cronologia ("Inserisci dopo questa voce").');
  return lines;
}
