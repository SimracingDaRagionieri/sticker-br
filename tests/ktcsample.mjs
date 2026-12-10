// File di prova nel formato della KT Companion (Storico > "Esporta per Sticker Battle Report").
// Squadre e nomi INVENTATI. Usato da tests/ktcimport-test.mjs e tests/ui-ktcimport-test.py (node tests/ktcsample.mjs > file.json).
const ag = (uid, agenteId, nome, feriteMax) => ({ uid, agenteId, nome, feriteMax, ferite: feriteMax, stato: 'preparato', ordine: 'nascondersi', sacrificabile: false });
const player = (nome, teamId, teamNome, roster, opTat, pv) => ({ nome, teamId, teamNome, opTat, pc: 0, pv: { crit: pv.crit, tac: pv.tac, pittura: 0 }, roster, espedientiAttivi: [], segnalini: [] });
const esito = (g, pv, tot) => ({ nome: g.nome, teamId: g.teamId, teamNome: g.teamNome, opTat: g.opTat, pv: { ...pv, pittura: 0 }, totale: tot, agenti: g.roster.length, neutralizzati: 0 });

export function sampleKtc() {
  const rA = [ag('a1', 'capitano', 'Capitano dei Guardiani', 12), ag('a2', 'artigliere', 'Artigliere dei Guardiani', 9), ag('a3', 'artigliere', 'Artigliere dei Guardiani 2', 9)];
  const rB = [ag('b1', 'capo', 'Capo Predone', 10), ag('b2', 'lama', 'Lama Predone', 8)];
  const gA = player('Manu', 'guardiani', 'Guardiani di Ferro', rA, 'Assalto', { crit: 2, tac: 0 });
  const gB = player('Vando', 'predoni', 'Predoni di Cenere', rB, null, { crit: 0, tac: 1 });
  let ts = Date.UTC(2026, 11, 9, 19, 0);
  let ps = 0;
  const eventi = [];
  const e = (lato, a) => { if (a.t === 'avviaPuntoSvolta') ps++; eventi.push({ ts: (ts += 30000), ps: a.t === 'avviaPuntoSvolta' ? ps - 1 : ps, fase: 'scontro', lato, a }); };
  e('A', { t: 'setup', killzone: 'zona-rossa', opCrit: 2 });
  e('A', { t: 'roster', lato: 'A', teamId: 'guardiani', teamNome: 'Guardiani di Ferro', roster: rA });
  e('B', { t: 'roster', lato: 'B', teamId: 'predoni', teamNome: 'Predoni di Cenere', roster: rB });
  e('A', { t: 'avviaPuntoSvolta', iniziativa: 'A' });
  e('A', { t: 'espediente', lato: 'A', nome: 'Muro di Scudi', costo: 1 });
  e('B', { t: 'espediente', lato: 'B', nome: 'Fumo', costo: 1 });
  e('B', { t: 'espediente', lato: 'B', nome: 'Fumo' });
  e('A', { t: 'fase', fase: 'scontro' });
  e('A', { t: 'stato', lato: 'A', uid: 'a1', stato: 'attivato' });
  e('A', { t: 'dadi', lato: 'A', tipo: 'attacco', facce: [6, 2, 5], soglia: 3, letale: 6, manuale: false });
  e('B', { t: 'dadi', lato: 'B', tipo: 'difesa', facce: [1, 4], soglia: 3, letale: 6, manuale: false });
  for (let i = 0; i < 3; i++) e('A', { t: 'ferite', lato: 'B', uid: 'b2', delta: -1 });
  e('B', { t: 'stato', lato: 'B', uid: 'b1', stato: 'attivato' });
  e('B', { t: 'ferite', lato: 'A', uid: 'a2', delta: -4 });
  e('A', { t: 'dadi', lato: 'A', tipo: 'attacco', facce: [5, 5], soglia: 4, letale: 6, manuale: true });
  e('A', { t: 'ferite', lato: 'B', uid: 'b1', delta: -2 });
  e('A', { t: 'stato', lato: 'A', uid: 'a3', stato: 'attivato' });
  e('A', { t: 'ferite', lato: 'B', uid: 'b2', delta: -6 });
  e('A', { t: 'stato', lato: 'B', uid: 'b2', stato: 'neutralizzato' });
  e('A', { t: 'pv', lato: 'A', voce: 'crit', delta: 2 });
  e('B', { t: 'avviaPuntoSvolta', iniziativa: 'B' });
  e('A', { t: 'stato', lato: 'A', uid: 'a1', stato: 'attivato' });
  e('B', { t: 'ferite', lato: 'A', uid: 'a1', delta: -2 });
  e('A', { t: 'ferite', lato: 'A', uid: 'a1', delta: 1 });
  e('B', { t: 'pv', lato: 'B', voce: 'tac', delta: 1 });
  e('A', { t: 'timer', cmd: 'pausa', ora: ts });
  e('A', { t: 'fineBattaglia', finita: true });
  const finale = { v: 1, id: 'g1', killzone: 'zona-rossa', opCrit: 2, puntoSvolta: 2, fase: 'scontro', iniziativa: 'B', finita: true, giocatori: { A: gA, B: gB } };
  const g1 = {
    v: 1, id: 'g1', data: ts, iniziataAlle: Date.UTC(2026, 11, 9, 19, 0), killzone: 'zona-rossa', opCrit: 2, puntiSvolta: 2, finita: true, durataMs: 75 * 60000,
    mioLato: 'A', codice: null, giocatori: { A: esito(gA, { crit: 2, tac: 0, kill: 3 }, 5), B: esito(gB, { crit: 0, tac: 1, kill: 0 }, 1) }, vincitore: 'A', finale, eventi
  };
  const hA = player('Manu', 'guardiani', 'Guardiani di Ferro', [ag('x1', 'capitano', 'Capitano dei Guardiani', 12)], null, { crit: 0, tac: 0 });
  const hB = player('Leo', 'predoni', 'Predoni di Cenere', [ag('y1', 'capo', 'Capo Predone', 10)], null, { crit: 0, tac: 0 });
  const g2 = {
    v: 1, id: 'g2', data: Date.UTC(2026, 11, 10, 18, 0), killzone: null, opCrit: null, puntiSvolta: 0, finita: false, durataMs: 0, mioLato: 'A', codice: null,
    giocatori: { A: esito(hA, { crit: 0, tac: 0, kill: 0 }, 0), B: esito(hB, { crit: 0, tac: 0, kill: 0 }, 0) }, vincitore: null,
    finale: { v: 1, id: 'g2', killzone: null, opCrit: null, puntoSvolta: 0, fase: 'strategia', iniziativa: null, finita: false, giocatori: { A: hA, B: hB } }
  };
  return {
    app: 'kill-team-companion', v: 1, per: 'sticker-br', liste: [], partite: [g1, g2], profilo: { nome: 'Manu' },
    nomiEN: { teams: { guardiani: 'Iron Wardens', predoni: 'Ash Stalkers' }, agenti: { guardiani: { capitano: 'Warden Captain', artigliere: 'Warden Gunner' }, predoni: { capo: 'Stalker Chief', lama: 'Stalker Blade' } } },
    nomi: { killzone: { 'zona-rossa': 'Zona Rossa' }, opCrit: { 2: 'Prendi il Centro' } }
  };
}

if (import.meta.url === `file://${process.argv[1]}`) console.log(JSON.stringify(sampleKtc(), null, 1));
