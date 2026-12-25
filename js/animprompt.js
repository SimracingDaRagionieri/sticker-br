// Testo per animare le foto di un'azione (Passo 19). PURO: nessun accesso al database ne' al DOM, testabile in Node.
// Due foto = primo e ultimo fotogramma; il testo dice cosa succede in mezzo, in base al tipo di azione e agli eventi
// collegati (attacco, danni, incapacitato). Manu puo' ritoccarlo prima di condividerlo.

import { cascadeIds, parseCount, woundsText } from './matchlog.js';
import { resultOf, phaseLabel, weaponsText } from './moments.js';

export const PHOTO_SLOTS = ['before', 'after'];
export const SLOT_LABELS = { before: 'Prima', after: 'Dopo' };

// Tipo di azione dal nome (inglese delle azioni di Kill Team, piu' i nomi italiani e degli altri giochi piu' comuni).
export function actionKind(name) {
  const n = String(name || '').toLowerCase();
  if (/charge|carica/.test(n)) return 'charge';
  if (/fall ?back|ripieg|ritirata|retreat/.test(n)) return 'fallback';
  if (/shoot|spar[ao]|tiro|overwatch/.test(n)) return 'shoot';
  if (/fight|combatt|corpo a corpo|mischia|melee/.test(n)) return 'fight';
  if (/reposition|riposizion|\bdash\b|scatto|\bmove\b|movimento|muov|advance|avanza|march|marcia/.test(n)) return 'move';
  return 'other';
}

const MOVES = {
  move: (u) => `La miniatura «${u}» si sposta sul tavolo dalla posizione di partenza a quella di arrivo.`,
  charge: (u) => `La miniatura «${u}» carica di corsa dalla posizione di partenza fino al contatto con il nemico.`,
  fallback: (u) => `La miniatura «${u}» si sgancia dal nemico e arretra fino alla posizione di arrivo.`
};

// Colpi dell'azione: uno per ogni attacco collegato, con danni e incapacitato.
export function hitsOfAction(events, actionId) {
  const ids = new Set(cascadeIds(events, actionId));
  const linked = events.filter((e) => ids.has(e.id));
  return linked.filter((e) => e.type === 'attack').map((atk) => {
    const dmg = linked.filter((e) => e.type === 'damage' && e.data && e.data.source === atk.id);
    const dmgIds = new Set(dmg.map((e) => e.id));
    return {
      targetRef: atk.targetRef ?? null, weaponName: (atk.data && atk.data.weaponName) || '',
      amount: dmg.length ? dmg.reduce((s, e) => s + Math.max(0, parseCount(e.data.amount) ?? 0), 0) : null,
      incapacitated: linked.some((e) => e.type === 'incapacitated' && e.data && dmgIds.has(e.data.source))
    };
  });
}

function hitText(kind, unit, target, h) {
  const verb = kind === 'shoot' ? 'spara a' : kind === 'fight' || kind === 'charge' ? 'colpisce in corpo a corpo' : 'attacca';
  const effect = h.incapacitated ? ' Il bersaglio viene abbattuto e cade a terra.'
    : h.amount === 0 ? ' Il bersaglio resiste e non subisce danni.'
      : h.amount != null ? ` Il bersaglio viene colpito (${woundsText(h.amount)}) ma resta in piedi.` : '';
  return `La miniatura «${unit}» ${verb} «${target}»${h.weaponName ? ` con ${h.weaponName}` : ''}.${effect}`;
}

// photos = { before: bool, after: bool }
function framesText({ before, after }) {
  if (before && after) return 'Crea un video usando la prima immagine come fotogramma iniziale e la seconda come fotogramma finale, e anima quello che succede in mezzo.';
  if (after) return 'Crea un video che finisca esattamente con questa immagine.';
  return 'Crea un video usando questa immagine come fotogramma iniziale.';
}

export const STYLE_TEXT = 'Sono miniature dipinte su un tavolo da gioco: mantieni identici miniature, basi, scenografia e inquadratura. Non aggiungere scritte.';

// Momento di 40k/Old World: unita' intere, esito = modelli persi, ferite o unita' distrutta.
function momentParts(ev, nm) {
  const u = ev.unitRef != null ? `L'unità «${nm(ev.unitRef)}»` : '';
  const t = ev.targetRef != null ? `«${nm(ev.targetRef)}»` : '';
  const data = ev.data || {};
  const phase = data.actionName ? data.actionPhase : data.phase; // un'azione senza fase (es. una magia) si racconta col suo nome
  const w = weaponsText(ev) ? ` con ${weaponsText(ev)}` : '';
  const kind = { move: 'move', shoot: 'shoot', charge: 'charge', fight: 'fight' }[phase];
  const parts = [];
  if (u) {
    if (kind === 'move') parts.push(`${u} si sposta sul tavolo dalla posizione di partenza a quella di arrivo.`);
    else if (kind === 'charge') parts.push(`${u} carica di corsa fino al contatto con ${t || 'il nemico'}.`);
    else if (kind === 'shoot') parts.push(`${u} spara${w}${t ? ` a ${t}` : ''}.`);
    else if (kind === 'fight') parts.push(`${u} combatte in corpo a corpo${w}${t ? ` contro ${t}` : ''}.`);
    else if (data.actionName) parts.push(`${u} esegue l'azione «${data.actionName}»${w}${t ? ` contro ${t}` : ''}.`);
    else parts.push(`${u} agisce${phase ? ` nella fase ${phaseLabel(phase)}` : ''}.`);
  } else if (t) parts.push(`L'unità ${t} viene attaccata.`);
  const r = resultOf(ev);
  if (t && r.none) parts.push('Il bersaglio resiste e non subisce danni.');
  else if (t && r.destroyed) parts.push('L\'unità bersaglio viene distrutta: tutte le sue miniature cadono a terra.');
  else if (t) {
    if (r.models) parts.push(r.models === 1 ? 'Nell\'unità bersaglio cade a terra 1 miniatura.' : `Nell'unità bersaglio cadono a terra ${r.models} miniature.`);
    if (r.wounds) parts.push(`Il bersaglio viene colpito (${woundsText(r.wounds)}) ma resta in piedi.`);
  }
  return parts;
}

export function buildPrompt(events, actionId, units, photos) {
  const ev = events.find((e) => e.id === actionId);
  if (!ev) return '';
  const nm = (id) => (units.find((u) => u.id === id) || {}).name || 'nemico';
  if (ev.type === 'moment') return [framesText(photos), ...momentParts(ev, nm), STYLE_TEXT].join(' ');
  const unit = ev.unitRef != null ? nm(ev.unitRef) : 'operativo';
  const name = (ev.data && ev.data.actionName) || '';
  const kind = actionKind(name);
  const hits = hitsOfAction(events, actionId);
  const parts = [framesText(photos)];
  if (MOVES[kind]) parts.push(MOVES[kind](unit));
  for (const h of hits) parts.push(hitText(kind, unit, nm(h.targetRef), h));
  if (!MOVES[kind] && !hits.length) {
    parts.push(kind === 'shoot' ? `La miniatura «${unit}» spara.` : kind === 'fight' ? `La miniatura «${unit}» combatte in corpo a corpo.`
      : `La miniatura «${unit}» esegue l'azione «${name || 'azione'}».`);
  }
  parts.push(STYLE_TEXT);
  return parts.join(' ');
}
