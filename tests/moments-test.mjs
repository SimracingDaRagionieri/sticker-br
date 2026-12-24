// Prove dei momenti di 40k e The Old World (Passo 20, js/moments.js e replay):  node tests/moments-test.mjs
import * as MO from '../js/moments.js';
import * as ML from '../js/matchlog.js';
import * as LS from '../js/logsticker.js';
import { buildPrompt } from '../js/animprompt.js';
import * as RP from '../js/report.js';
import * as PM from '../js/photomatch.js';
import { exifJpeg } from './exifjpeg.mjs';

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
// Foto della partita (Passo 21)
const T = (h, m, sec = 0) => new Date(2026, 11, 24, h, m, sec).getTime();
const ab = (b) => new Uint8Array(b).buffer;
check(PM.exifTime(ab(exifJpeg('2026:12:24 15:42:33'))) === T(15, 42, 33) && PM.exifTime(ab(exifJpeg('2026:12:24 15:42:33', { le: false }))) === T(15, 42, 33), 'EXIF: ora dello scatto, nei due ordini dei byte');
check(PM.exifTime(ab([0xff, 0xd8, 0xff, 0xe1, 0, 9])) === null && PM.exifTime(ab([1, 2, 3, 4])) === null && PM.exifTime(ab(exifJpeg('0000:00:00 00:00:00'))) === null, 'EXIF assente, tronco o vuoto: nessuna ora');
check(PM.nameTime('IMG_20261224_154233.jpg') === T(15, 42, 33) && PM.nameTime('IMG20261224154233.jpg') === T(15, 42, 33) && PM.nameTime('PXL_20261224_154233123.jpg') === Date.UTC(2026, 11, 24, 15, 42, 33), 'ora dal nome del file');
check(PM.nameTime('IMG-20261224-WA0012.jpg') === null && PM.nameTime('1000004321.jpg') === null, 'nomi senza ora');
const file = (bytes, name, lastModified) => Object.assign(new Blob([Uint8Array.from(bytes)]), { name, lastModified });
check((await PM.shotTime(file(exifJpeg('2026:12:24 15:42:33'), '1.jpg', T(20, 0)), T(20, 0))).src === 'exif' && (await PM.shotTime(file([1], '1.jpg', T(20, 0)), T(20, 0, 30))).t === null && (await PM.shotTime(file([1], '1.jpg', T(15, 0)), T(20, 0))).src === 'file', 'data del file solo se non e\' di adesso');
const log = [
  { id: 1, type: 'turn-start', at: T(15, 0), data: { initiative: { side: 0, how: 'other' } } },
  mo(2, { unitRef: 1, at: T(15, 10) }), mo(3, { unitRef: 1, targetRef: 2, at: T(15, 14) }),
  { id: 4, type: 'player-turn', side: 1, at: T(15, 30) }, mo(5, { unitRef: 2, targetRef: 1, at: T(15, 32) })
];
const lr = ML.replay(units, log);
const at = (...ts) => PM.matchPhotos(ts.map((t) => ({ t })), log, lr.derived, [{ at: T(15, 0), phase: 'move' }, { at: T(15, 12), phase: 'shoot' }]);
check(JSON.stringify(at(T(15, 9), T(15, 13), T(15, 15), T(15, 31)).map((d) => d.id)) === '[2,3,3,5]', 'foto accanto al momento piu\' vicino, prima e dopo');
check(at(T(15, 29, 30))[0].kind === 'new' || at(T(15, 29, 30))[0].id === 5, 'foto a cavallo del cambio turno');
const [al, pre, far, no] = at(T(15, 22), T(14, 40), T(18, 0), null);
check(al.kind === 'new' && al.afterId === 3 && al.phase === 'shoot' && pre.afterId === null && pre.phase === null && far === null && no === null, 'foto senza momento vicino: turno e fase giusti; fuori partita o senza ora: da scegliere');
check(PM.matchPhotos([{ t: T(15, 0) }], log.map((e) => ({ ...e, at: null })), lr.derived)[0] === null, 'partita ricostruita (voci senza ora): si sceglie a mano');
check(PM.segments(log, lr.derived).map((x) => `${x.turn}/${x.active}/${x.lastId}`).join() === '0/null/,1/0/3,1/1/5'.replace('null/,', 'null/null,'), 'turni della partita');
check(PM.freeSlot({}) === 'before' && PM.freeSlot({ before: 1 }) === 'after' && PM.freeSlot({ before: 1, after: 2, x1: 3 }) === 'x2', 'posto libero per una foto in piu\'');

// Pacchetto per il video (Passo 22)
const rev = [
  mo(1, { photos: { before: 5 }, data: { phase: null, done: false } }), { id: 2, type: 'turn-start', data: { initiative: { side: 0 } } },
  mo(3, { unitRef: 1, targetRef: 2, note: 'Tiri incredibili', photos: { x10: 13, x2: 12, x1: 11, after: 8, before: 7 }, data: { result: { models: 5 } } }),
  { id: 4, type: 'score', side: 0, data: { points: 10 } }, { id: 5, type: 'player-turn', side: 1 }, mo(6, {}),
  { id: 7, type: 'turn-start', data: { initiative: { side: 0 } } }, mo(8, { unitRef: 1, targetRef: 3, data: { phase: 'fight', result: { destroyed: true } } })
];
const rm = { name: 'Prova', gameName: 'Warhammer 40,000', status: 'done', sides: [{ player: 'Manu', factionName: 'Blu' }, { player: 'Luca' }] };
const rr = ML.replay(units, rev);
const pk = RP.packItems(rm, units, rev, rr);
check(pk.map((f) => f.kind[0]).join('') === 'ppppppsscsc' && pk.every((f, i) => f.n === i + 1 && f.name.startsWith(`BR_Prova_${String(i + 1).padStart(3, '0')}_`)), 'pacchetto: un numero solo, nell\'ordine della partita');
check(pk.filter((f) => f.kind === 'photo').map((f) => f.imageId).join() === '5,7,8,11,12,13' && pk[0].name === 'BR_Prova_001_inizio_foto.jpg', 'foto del momento in ordine');
const cd = RP.roundCards(rm, units, rev, rr);
check(cd.length === 2 && cd[0].sides[0].points === 10 && cd[0].sides[1].models === 5 && RP.cardTitle(cd[0]) === 'Fine round 1' && RP.cardTitle(cd[1]) === 'Risultato finale' && RP.lossText(cd[1].sides[1]) === 'Persi: Warboss', 'cartelli: punti e perdite del round');
const ol = RP.outline(rm, units, rev, rr);
for (const t of ['PRIMA DELLA PARTITA\n- foto da raccontare [foto 001]', 'ROUND 1, TURNO DI MANU', 'Tiro: Intercessors contro Boyz, 5 modelli persi. «Tiri incredibili» [foto 002, 003, 004, 005, 006]', 'FINE ROUND 1: Manu 10, Luca 0 (persi: 5 modelli)', 'RISULTATO FINALE: Manu 10, Luca 0 (persi: Warboss)']) check(ol.includes(t), 'scaletta: ' + t.replace('\n', ' '));
check(RP.aiPrompt(rm, units, rev, rr).endsWith(ol) && /Non inventare/.test(RP.aiPrompt(rm, units, rev, rr)), 'testo per l\'IA: istruzioni e scaletta');
console.log(fails ? `\n${fails} falliti` : '\nTutti i controlli passati');
process.exit(fails ? 1 : 0);
