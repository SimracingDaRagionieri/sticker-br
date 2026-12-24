// Prove del testo per l'animazione (Passo 19, js/animprompt.js):  node tests/animprompt-test.mjs
import * as AP from '../js/animprompt.js';

let fails = 0;
const check = (cond, msg) => { console.log((cond ? '  ok   ' : '  FAIL ') + msg); if (!cond) fails++; };

for (const [n, k] of [['Reposition', 'move'], ['Dash', 'move'], ['Fall Back', 'fallback'], ['Charge', 'charge'], ['Shoot', 'shoot'],
  ['Fight', 'fight'], ['Pick Up Marker', 'other'], ['Place Marker', 'other'], ['', 'other'], [null, 'other']]) check(AP.actionKind(n) === k, `${n} -> ${k}`);

const units = [{ id: 1, name: 'Sergeant' }, { id: 2, name: 'Boss' }];
const events = [
  { id: 10, type: 'activation', unitRef: 1, data: {} },
  { id: 11, type: 'action', unitRef: 1, data: { actionName: 'Reposition', source: 10 } },
  { id: 12, type: 'action', unitRef: 1, data: { actionName: 'Shoot', source: 10 } },
  { id: 13, type: 'attack', unitRef: 1, targetRef: 2, data: { weaponName: 'Bolt rifle', source: 12 } },
  { id: 14, type: 'damage', unitRef: 1, targetRef: 2, data: { amount: 3, source: 13 } },
  { id: 15, type: 'action', unitRef: 1, data: { actionName: 'Fight', source: 10 } },
  { id: 16, type: 'attack', unitRef: 1, targetRef: 2, data: { weaponName: 'Chainsword', source: 15 } },
  { id: 17, type: 'damage', unitRef: 1, targetRef: 2, data: { amount: 9, source: 16 } },
  { id: 18, type: 'incapacitated', unitRef: 2, data: { source: 17 } },
  { id: 19, type: 'action', unitRef: 1, data: { actionName: 'Pick Up Marker', source: 10 } }
];
const both = { before: true, after: true };
const move = AP.buildPrompt(events, 11, units, both);
check(/fotogramma iniziale e la seconda come fotogramma finale/.test(move) && /«Sergeant» si sposta/.test(move), 'Reposition: due fotogrammi e spostamento');
check(!/Boss/.test(move), 'Reposition: niente degli attacchi delle altre azioni');
const shoot = AP.buildPrompt(events, 12, units, both);
check(/«Sergeant» spara a «Boss» con Bolt rifle\./.test(shoot) && /3 ferite/.test(shoot) && /resta in piedi/.test(shoot), 'Shoot: bersaglio, arma e danni');
const fight = AP.buildPrompt(events, 15, units, both);
check(/corpo a corpo «Boss» con Chainsword/.test(fight) && /abbattuto/.test(fight), 'Fight: bersaglio incapacitato');
check(/esegue l'azione «Pick Up Marker»/.test(AP.buildPrompt(events, 19, units, both)), 'altra azione: nome dell\'azione');
check(/questa immagine come fotogramma iniziale/.test(AP.buildPrompt(events, 11, units, { before: true, after: false })), 'solo Prima');
check(/finisca esattamente/.test(AP.buildPrompt(events, 11, units, { before: false, after: true })), 'solo Dopo');
const zero = events.map((e) => (e.id === 14 ? { ...e, data: { ...e.data, amount: 0 } } : e));
check(/non subisce danni/.test(AP.buildPrompt(zero, 12, units, both)), 'danno 0');
check(AP.buildPrompt(events, 999, units, both) === '', 'voce inesistente: testo vuoto');

console.log(fails ? `\n${fails} controlli falliti` : '\nTutti i controlli passati');
process.exit(fails ? 1 : 0);
