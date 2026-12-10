// Prove delle parti pure del Passo 18 (js/ktcimport.js): lettura del file della KT Companion, piano di import
// (rosa, turni, attivazioni, danni con attaccante dedotto, incapacitati, punti, note), abbinamento dei nomi,
// e poi replay + sticker dal log sul risultato.   node tests/ktcimport-test.mjs
// Nomi INVENTATI (niente contenuti Games Workshop): il file e' costruito da tests/ktcsample.mjs.
import * as K from '../js/ktcimport.js';
import * as ML from '../js/matchlog.js';
import * as LS from '../js/logsticker.js';
import { sampleKtc } from './ktcsample.mjs';

let fails = 0;
const check = (cond, msg) => { console.log((cond ? '  ok   ' : '  FAIL ') + msg); if (!cond) fails++; };
const eq = (a, b, msg) => { const ok = JSON.stringify(a) === JSON.stringify(b); check(ok, `${msg}${ok ? '' : '  -> ' + JSON.stringify(a) + ' invece di ' + JSON.stringify(b)}`); };
const throws = (f, re, msg) => { try { f(); check(false, msg + ' (nessun errore)'); } catch (e) { check(re.test(e.message), `${msg}: "${e.message}"`); } };

// ---------- lettura ----------
throws(() => K.parseKtcFile('non json'), /JSON/, 'file non JSON');
throws(() => K.parseKtcFile('{"app":"altro","partite":[]}'), /KT Companion/, 'file di un\'altra app');
throws(() => K.parseKtcFile('{"app":"kill-team-companion","liste":[],"partite":[]}'), /partite/, 'nessuna partita');
const text = JSON.stringify(sampleKtc());
const f = K.parseKtcFile('﻿' + text);
eq(f.partite.length, 2, 'due partite lette (anche con BOM)');
check(f.forStickerBR, 'riconosce il file "per Sticker BR"');
eq(f.partite.map((p) => p.id), ['g2', 'g1'], 'partite dalla piu\' recente');
eq(K.gameLabel(f.partite[1], f.nomiEN), 'Manu (Iron Wardens) vs Vando (Ash Stalkers)', 'etichetta con i nomi inglesi');
check(/senza cronologia/.test(K.gameSub(f.partite[0])), 'partita senza eventi segnalata');
const noEn = K.parseKtcFile(JSON.stringify({ ...sampleKtc(), nomiEN: undefined, per: undefined }));
eq(K.gameLabel(noEn.partite[1], noEn.nomiEN), 'Manu (Guardiani di Ferro) vs Vando (Predoni di Cenere)', 'export normale: nomi italiani');

// ---------- piano ----------
const plan = K.buildPlan(f.partite[1], f);
eq(plan.sides.map((s) => [s.player, s.teamEN, s.teamIT]), [['Manu', 'Iron Wardens', 'Guardiani di Ferro'], ['Vando', 'Ash Stalkers', 'Predoni di Cenere']], 'lati: giocatore, team EN e IT');
eq(plan.units.map((u) => [u.key, u.side, u.nameEN, u.maxWounds]), [['A:a1', 0, 'Warden Captain', 12], ['A:a2', 0, 'Warden Gunner', 9], ['A:a3', 0, 'Warden Gunner', 9], ['B:b1', 1, 'Stalker Chief', 10], ['B:b2', 1, 'Stalker Blade', 8]], 'rosa con nomi inglesi e ferite');
eq(plan.mission, 'Zona Rossa · Prendi il Centro', 'missione = killzone + Op Critica');
check(/Manu: 5 PV \(Crit 2, Tac 0, Kill 3, Pittura 0\) · Op Tattica: Assalto/.test(plan.notes), 'note con punteggio e Op Tattica');
eq(plan.events.map((e) => e.type), [
  'turn-start', 'note', 'activation', 'attack', 'damage', 'activation', 'damage', 'attack', 'damage', 'activation', 'damage', 'incapacitated', 'score',
  'turn-start', 'activation', 'damage', 'note', 'score', 'score'
], 'tipi e ordine delle voci (danni uniti, stratagemma annullato tolto, PV uccisioni in fondo)');
const ev = (i) => plan.events[i];
eq(ev(0).data.initiative, { side: 0, how: 'other', rolls: [], text: '' }, 'iniziativa al lato A');
eq(ev(1).note, 'Manu: stratagemma Muro di Scudi (1 PC)', 'stratagemma come nota');
eq([ev(3).unitKey, ev(3).targetKey, ev(3).data.dice.text], ['A:a1', 'B:b2', 'Attacco 3+: 6 5 2 · Difesa 3+: 4 1'], 'attacco con i dadi');
eq([ev(4).unitKey, ev(4).targetKey, ev(4).data.amount, ev(4).sourceKey], ['A:a1', 'B:b2', 3, ev(3).key], 'tre tocchi -1 diventano un danno da 3, causato dall\'attivo');
eq([ev(6).unitKey, ev(6).targetKey, ev(6).data.amount], ['B:b1', 'A:a2', 4], 'danno del lato B dal suo attivo');
eq([ev(8).unitKey, ev(8).targetKey], ['A:a2', 'B:b1'], 'danno all\'attivo (si rivale): attaccante = chi aveva colpito');
eq([ev(10).unitKey, ev(10).targetKey, ev(10).data.amount], ['A:a3', 'B:b2', 6], 'secondo danno a Blade');
eq([ev(11).unitKey, ev(11).sourceKey], ['B:b2', ev(10).key], 'incapacitato legato al danno');
eq([ev(12).side, ev(12).data], [0, { points: 2, reason: 'Op Critica' }], 'PV Op Critica');
eq([ev(15).unitKey, ev(15).targetKey], [null, 'A:a1'], 'danno senza nessun avversario attivo: attaccante sconosciuto');
eq(ev(16).note, 'Warden Captain recupera 1 ferita', 'cura come nota');
eq([ev(17).side, ev(17).data.points, ev(17).data.reason], [1, 1, 'Op Tattica'], 'PV Op Tattica del lato B');
eq([ev(18).side, ev(18).data], [0, { points: 3, reason: 'Uccisioni (fine partita)' }], 'PV uccisioni a fine partita');
eq(plan.warn, { guessed: 4, unknown: 1, heals: 1 }, 'avvisi: attaccanti dedotti, sconosciuti, cure');
eq(plan.stats, { units: 5, events: 19, turns: 2, activations: 4, damages: 5, incapacitated: 1, scores: 3, notes: 2 }, 'conteggi');
check(K.planSummary(plan).some((l) => /dedotto/.test(l)) && K.planSummary(plan).some((l) => /Azioni e armi/.test(l)), 'riepilogo con avvisi');
const empty = K.buildPlan(f.partite[0], f);
eq([empty.hasLog, empty.events.length, empty.units.length], [false, 0, 2], 'partita senza cronologia: solo rosa');
check(K.planSummary(empty).some((l) => /cronologia/.test(l)), 'riepilogo: manca la cronologia');

// ---------- abbinamento nomi ----------
eq([K.similarity('Iron Wardens', 'iron  wardens'), K.similarity('Àsh', 'ash')], [1, 1], 'uguali senza maiuscole/accenti/spazi');
check(K.similarity('Warden Gunner', 'Warden Captain') < K.similarity('Warden Gunner', 'Gunner'), 'parole in comune');
const factions = [{ id: 1, name: 'Ash Stalkers' }, { id: 2, name: 'Iron Wardens' }, { id: 3, name: 'Wardens of Rust' }];
eq([K.bestMatch(K.factionNames(plan, 0), factions), K.bestMatch(K.factionNames(plan, 1), factions)], [2, 1], 'fazioni proposte dai nomi inglesi');
const planIt = K.buildPlan(noEn.partite[1], noEn);
eq(K.bestMatch(K.factionNames(planIt, 0), factions), null, 'solo nomi italiani: nessuna proposta sbagliata');
const libUnits = [{ id: 10, name: 'Warden Captain' }, { id: 11, name: 'Warden Gunner' }, { id: 12, name: 'Warden Medic' }];
eq(plan.units.slice(0, 3).map((u) => K.bestMatch(K.unitNames(u), libUnits)), [10, 11, 11], 'miniature proposte (due Gunner sulla stessa)');
eq([K.rosterName(plan.units[0], libUnits[0]), K.rosterName(plan.units[2], null), K.rosterName({ nameIT: 'Lama 2', nameEN: '' }, null)], ['Warden Captain', 'Warden Gunner 2', 'Lama 2'], 'nome in partita: Libreria, inglese col numero, italiano');

// ---------- replay e sticker sul risultato ----------
// simula importKtcMatch: chiavi -> id
const ids = new Map(plan.units.map((u, i) => [u.key, i + 1]));
const units = plan.units.map((u, i) => ({ id: i + 1, side: u.side, name: K.rosterName(u, null), maxWounds: u.maxWounds }));
const evIds = new Map();
const events = plan.events.map((e, i) => {
  const data = { ...e.data };
  if (e.sourceKey) data.source = evIds.get(e.sourceKey);
  evIds.set(e.key, 100 + i);
  const r = ML.completeEvent({ id: 100 + i, seq: i + 1, type: e.type, side: e.side, unitRef: ids.get(e.unitKey) ?? null, targetRef: ids.get(e.targetKey) ?? null, data, note: e.note }, units);
  return r;
});
const rep = ML.replay(units, events);
eq(rep.turn, 2, 'due turni');
eq([rep.units.get(5).left, rep.units.get(5).incapacitated], [0, true], 'Blade a 0 ferite e incapacitato');
eq(rep.units.get(2).left, 5, 'Gunner: 9 - 4 = 5');
eq(rep.score, [5, 1], 'punti: 2 + 3 uccisioni contro 1');
eq(rep.warnings.length, 0, 'nessun avviso nel replay');
const items = LS.buildItems({ name: '' }, units, events, rep);
eq(LS.countByType(events), { activation: 4, action: 0, result: 5, score: 3 }, 'sticker per tipo');
eq(items.length, 12, 'sticker generati: 4 attivazioni + 5 risultati + 3 punti');
const res = items.find((x) => x.type === 'result' && x.statusText === 'INCAPACITATO');
check(!!res, 'uno sticker Risultato dice INCAPACITATO');

console.log(fails ? `\n${fails} controlli FALLITI` : '\nTutti i controlli passati');
process.exit(fails ? 1 : 0);
