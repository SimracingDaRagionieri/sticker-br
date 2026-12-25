// "Momenti" di 40k e The Old World (Passo 20): foto + appunto presi insieme al tavolo. PURO: niente database ne' DOM.
//
// Un momento e' UN evento del log: { type: 'moment', unitRef (chi), targetRef (contro chi), note (appunto),
//   actionId, photos: { before, after }, data: { phase, actionName?, actionPhase?, weapons?: [nomi], result: { none?, models?, wounds?, destroyed? }, done } }.
// Tutto e' facoltativo; `done` = false finche' e' "da completare". Il turno del giocatore e' un evento 'player-turn'
// ({ side }) e comincia da solo con 'turn-start' (chi ha l'iniziativa gioca per primo).

const FAMILIES = [
  { test: /40[\s.,]*(k|000)/i, phases: [['command', 'Comando'], ['move', 'Movimento'], ['shoot', 'Tiro'], ['charge', 'Carica'], ['fight', 'Combattimento']] },
  { test: /old\s*world/i, phases: [['strategy', 'Strategia'], ['move', 'Movimento'], ['shoot', 'Tiro'], ['fight', 'Combattimento']] }
];
// Azioni pronte (Passo 23): finiscono in Libreria, dove si rinominano, si eliminano o prendono un PNG.
// Fase null = si puo' fare in piu' fasi: vale quella scelta nel Tavolo.
const PRESETS = [
  [['Movimento', 'move'], ['Avanzata', 'move'], ['Ripiegamento', 'move'], ['Arrivo dalle riserve', 'move'], ['Tiro', 'shoot'], ['Carica', 'charge'],
    ['Combattimento', 'fight'], ['Overwatch', null], ['Stratagemma', null], ['Azione missione', null]],
  [['Raduno', 'strategy'], ['Movimento', 'move'], ['Marcia', 'move'], ['Carica', 'move'], ['Fuga', 'move'], ['Tiro', 'shoot'],
    ['Combattimento', 'fight'], ['Sfida', 'fight'], ['Inseguimento', 'fight'], ['Magia', null], ['Tiro di reazione', null]]
];
const LABELS = Object.fromEntries(FAMILIES.flatMap((f) => f.phases));

// Fasi del gioco [{ key, label }] dal suo nome; null = gioco senza momenti (Kill Team, altri).
export function phasesOf(gameName) {
  const f = FAMILIES.find((x) => x.test.test(String(gameName || '')));
  return f ? f.phases.map(([key, label]) => ({ key, label })) : null;
}
export const presetActions = (gameName) => {
  const i = FAMILIES.findIndex((x) => x.test.test(String(gameName || '')));
  return i < 0 ? [] : PRESETS[i].map(([name, phase]) => ({ name, phase }));
};
export const isOldWorld = (gameName) => FAMILIES[1].test.test(String(gameName || ''));
export const phaseLabel = (key) => LABELS[key] || '';

// Cosa ha fatto: il nome dell'azione scelta, altrimenti la fase.
export const actLabel = (ev) => (ev.data && ev.data.actionName) || phaseLabel(ev.data && ev.data.phase);
export const weaponsText = (ev) => ((ev.data && ev.data.weapons) || []).join(', ');

const posInt = (v) => (Number.isInteger(v) && v > 0 ? v : 0);

// Esito ripulito: numeri interi > 0, "nessun effetto" solo se non c'e' altro. hasAny = c'e' qualcosa da dire.
export function resultOf(ev) {
  const r = (ev && ev.data && ev.data.result) || {};
  const out = { models: posInt(r.models), wounds: posInt(r.wounds), destroyed: !!r.destroyed };
  out.none = !!r.none && !out.models && !out.wounds && !out.destroyed;
  out.hasAny = out.none || out.destroyed || out.models > 0 || out.wounds > 0;
  return out;
}

export const isTodo = (ev) => ev.type === 'moment' && !(ev.data && ev.data.done);

const modelsText = (n) => (n === 1 ? '1 modello perso' : `${n} modelli persi`);
export function resultText(ev) {
  const r = resultOf(ev);
  if (r.none) return 'nessun effetto';
  return [r.models ? modelsText(r.models) : '', r.wounds ? (r.wounds === 1 ? '1 ferita' : `${r.wounds} ferite`) : '', r.destroyed ? 'distrutta' : ''].filter(Boolean).join(', ');
}

// "Intercessors con Fucile contro Boyz", "Dreadnought", "contro Boyz", oppure ''.
export function whoText(ev, nameOf) {
  const w = weaponsText(ev);
  const a = ev.unitRef != null ? nameOf(ev.unitRef) + (w ? ` con ${w}` : '') : '';
  const b = ev.targetRef != null ? nameOf(ev.targetRef) : '';
  return b ? `${a ? a + ' ' : ''}contro ${b}` : a;
}

const timeText = (at) => {
  if (!at) return '';
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

// Titolo e riga piccola per l'elenco dei momenti.
export function momentLines(ev, nameOf) {
  const phase = actLabel(ev) || 'Momento';
  const who = whoText(ev, nameOf);
  const note = String(ev.note || '').trim();
  const nPhotos = Object.values(ev.photos || {}).filter((x) => x != null).length;
  const t = timeText(ev.at);
  const title = who || note || (t ? `${phase}, ${t}` : phase);
  const meta = [title.startsWith(phase) ? '' : phase, resultText(ev), nPhotos ? `${nPhotos} foto` : '', who && note ? note : ''].filter(Boolean).join(' · ');
  return { title, meta };
}

// Una riga per cronologia, riepilogo e PDF: "Tiro: Intercessors contro Boyz, 5 modelli persi. Appunto".
export function momentText(ev, nameOf) {
  const phase = actLabel(ev) || 'Momento';
  const main = [whoText(ev, nameOf), resultText(ev)].filter(Boolean).join(', ');
  const note = String(ev.note || '').trim();
  const body = main && note ? `${main}. ${note}` : main || note;
  return `${phase}${body ? ': ' + body : ''}${isTodo(ev) ? ' (da completare)' : ''}`;
}

// Tipo di sticker: esito su un bersaglio -> 'result'; solo chi agisce -> 'action'; altrimenti nessuno.
export function momentStickerType(ev) {
  if (ev.targetRef != null && resultOf(ev).hasAny) return 'result';
  return ev.unitRef != null ? 'action' : null;
}

// Testi dello sticker "Risultato" per un momento.
export function momentResultTexts(ev, woundsLeft = null) {
  const r = resultOf(ev);
  const damageText = r.none ? 'nessun effetto'
    : [r.models ? `-${r.models} ${r.models === 1 ? 'modello' : 'modelli'}` : '', r.wounds ? `-${r.wounds} ${r.wounds === 1 ? 'ferita' : 'ferite'}` : ''].filter(Boolean).join(' · ');
  const woundsLeftText = r.wounds && !r.destroyed && woundsLeft != null ? `${woundsLeft === 1 ? 'rimane' : 'rimangono'} ${woundsLeft}` : '';
  return { damageText, woundsLeftText, damageLeftText: [damageText, woundsLeftText].filter(Boolean).join(' · '), statusText: r.destroyed ? 'DISTRUTTA' : '' };
}
