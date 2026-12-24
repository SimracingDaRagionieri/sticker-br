// Prove dei momenti di 40k e The Old World (Passo 20, js/moments.js e replay):  node tests/moments-test.mjs
import * as MO from '../js/moments.js';
import * as ML from '../js/matchlog.js';
import * as LS from '../js/logsticker.js';
import { buildPrompt } from '../js/animprompt.js';

let fails = 0;
const check = (cond, msg) => { console.log((cond ? '  ok   ' : '  FAIL ') + msg); if (!cond) fails++; };

const keys = (n) => (MO.phasesOf(n) || []).map((p) => p.label).join();
check(keys('Warhammer 40,000') === 'Comando,Movimento,Tiro,Carica,Combattimento' && keys('40k') === keys('Warhammer 40.000'), 'fasi di 40k');
check(keys('The Old World') === 'Strategia,Movimento,Tiro,Combattimento', 'fasi di The Old World');
check(MO.phasesOf('Kill Team') === null && MO.phasesOf('') === null, 'Kill Team senza momenti');

const units = [{ id: 1, side: 0, name: 'Intercessors' }, { id: 2, side: 1, name: 'Boyz' }, { id: 3, side: 1, name: 'Warboss', maxWounds: 6 }];
const mo = (id, x) => ({ id, type: 'moment', unitRef: null, targetRef: null, note: '', ...x, data: { phase: 'shoot', done: true, ...x.data } });
const events = [
  { id: 10, type: 'turn-start', data: { initiative: { side: 1, how: 'other' } } },
  mo(11, { unitRef: 2, data: { phase: 'move' } }),
  { id: 12, type: 'player-turn', side: 0 },
  mo(13, { unitRef: 1, targetRef: 2, note: 'Dalla rovina', data: { result: { models: 5 } } }),
  mo(14, { unitRef: 1, targetRef: 3, data: { result: { wounds: 2 } } }),
  mo(15, { data: { done: false } }),
  mo(16, { unitRef: 1, targetRef: 2, data: { phase: 'fight', result: { destroyed: true } } }),
  mo(17, { targetRef: 3, data: { result: { none: true } } })
];
const rep = ML.replay(units, events);
check(rep.derived.map((d) => d.active).join() === '1,1,0,0,0,0,0,0' && rep.active === 0 && rep.firstSide === 1, 'turno del giocatore ricostruito');
check(rep.derived[1].side === 1 && rep.derived[5].side === 0, 'lato: chi agisce, altrimenti chi e\' di turno');
const boyz = rep.units.get(2), boss = rep.units.get(3);
check(boyz.modelsLost === 5 && boyz.incapacitated && boss.left === 4 && rep.derived[4].woundsLeft === 4, 'modelli persi, distrutta, ferite rimaste');
const match = { name: 'Prova', turnLabel: 'Round', sides: [{ player: 'Manu' }, { player: 'Luca' }] };
const sum = ML.summarize(match, units, events, rep);
for (const t of ['Round 1 - iniziativa: Luca', 'Turno di Manu', 'Tiro: Intercessors contro Boyz, 5 modelli persi. Dalla rovina', 'Tiro (da completare)', 'Combattimento: Intercessors contro Boyz, distrutta']) check(sum.includes(t), 'riepilogo: ' + t);
check(events.map(LS.stickerTypeOf).join() === ',action,,result,result,,result,result', 'tipo di sticker per momento');
check(LS.countByType(events).result === 4 && LS.buildItems(match, units, events, rep).length === 5, 'conteggio e voci coincidono');
const it = (i) => LS.itemFor(match, units, events, rep, i);
check(it(3).targetName === 'Boyz' && it(3).damageLeftText === '-5 modelli' && it(3).targetSide === 1, 'sticker: 5 modelli persi');
check(it(4).damageLeftText === '-2 ferite · rimangono 4' && it(6).statusText === 'DISTRUTTA' && it(7).damageText === 'nessun effetto', 'sticker: ferite, distrutta, nessun effetto');
check(it(1).actionName === 'Movimento' && it(1).unitName === 'Boyz', 'sticker: solo chi agisce');
const l = MO.momentLines({ ...events[5], at: new Date(2026, 0, 1, 14, 32).getTime(), photos: { before: 1 } }, () => '?');
check(l.title === 'Tiro, 14:32' && l.meta === '1 foto', 'elenco: momento da completare con fase e ora');
const p = buildPrompt(events, 13, units, { before: true, after: true });
check(/«Intercessors» spara a «Boyz»/.test(p) && /5 miniature/.test(p), 'testo per l\'animazione');
console.log(fails ? `\n${fails} falliti` : '\nTutti i controlli passati');
process.exit(fails ? 1 : 0);
