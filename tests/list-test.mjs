// Prove dell'importazione delle liste (Passo 23, js/listparse.js):  node tests/list-test.mjs
// Liste INVENTATE: stessa struttura di quelle vere (app ufficiale di 40k, varie app per The Old World), nessun nome Games Workshop.
import { parseList, parseManual } from '../js/listparse.js';
import { LIST_40K, LIST_TOW } from './listsample.mjs';
import { createPdf } from '../js/pdfwrite.js';
import { openPdf, extractPages } from '../js/pdfread.js';
import { pagesToText } from '../js/listpdf.js';
import * as MO from '../js/moments.js';

let fails = 0;
const check = (cond, msg) => { console.log((cond ? '  ok   ' : '  FAIL ') + msg); if (!cond) fails++; };
const line = (u) => `${u.name}${u.note ? ` {${u.note}}` : ''}: ${u.items.map((i) => (i.on ? '' : '-') + i.name).join(', ')}`;
const same = (r, want, msg) => { const got = r.units.map(line).join('\n'); check(got === want.join('\n'), msg); if (got !== want.join('\n')) console.log(got); };

const want40 = [
  'Capo Corazzato {con Picchiatori}: Pistolone, Ascia Grande',
  'Picchiatori 1 {con Capo Corazzato}: Fucile Doppio, Artiglio',
  'Meccanico {con Truppa}: Martello, Attrezzi',
  'Truppa {con Meccanico}: Mannaia, Lanciarazzi, Pistola, Artiglio',
  'Picchiatori 2: Fucile Doppio, Artiglio, -Reliquia Finta',
  'Camminatore: Cannone, Piedi, -Dono Finto (Upgrade)'
];
const r = parseList(LIST_40K);
check(r.title === 'La mia lista' && r.faction === 'Esercito Finto', '40k: titolo e fazione');
same(r, want40, '40k: unita\', armi, aggregate, nomi uguali numerati');
same(parseList(LIST_40K.replace(/^ +/gm, '')), want40, '40k: rientri persi passando da una chat');
same(parseList(LIST_40K.replace(/^/gm, '    ').trimStart().replace(/\n/g, '\r\n').replace(/ {2}•/g, '\u00a0\u00a0•')), want40, '40k: testo tutto rientrato, a capo di Windows, spazi speciali');

const t = parseList(LIST_TOW, { tow: true });
check(t.title === 'La mia orda' && t.faction === 'Orde Finte', 'The Old World: titolo e fazione');
same(t, ['Capo Finto: Hand weapon, Great weapon, -Full plate armour, -General, -Bestia Finta, Spada del Tuono', 'Guerrieri Finti 1: Hand weapons, -shields, Thrusting spears, -Standard bearer', 'Guerrieri Finti 2: Hand weapons, -Shields'], 'The Old World: elenco puntato con opzioni coi punti');
same(parseList('++ Army Roster ++ [300pts]\n+ Characters [200pts] +\nCapo Finto [200pts]: General, Hand Weapon, Lance\n+ Core [100pts] +\n10x Cavalieri Finti [100pts]\n• 9x Cavaliere: Hand weapon, Lances, Shield\n• 1x Campione: Hand weapon', { tow: true }),
  ['Capo Finto: -General, Hand Weapon, Lance', 'Cavalieri Finti: Hand weapon, Lances, -Shield'], 'The Old World: armi dopo i due punti');
same(parseList('Capo Finto, great weapon, heavy armour (120 pts)\n160 pts - 20 Guerrieri Finti, hand weapons, shields\nArcieri Finti (hand weapon, longbow) 110pts\nTotal: 390 pts', { tow: true }),
  ['Capo Finto: great weapon, -heavy armour', 'Guerrieri Finti: hand weapons, -shields', 'Arcieri Finti: hand weapon, longbow'], 'The Old World: una riga per unita\', punti in fondo o davanti');
const bb = parseList(`Player: Prova
Orde Finte 1000 - Orde Finte - Grand Army (1000/1000)

345 - Capo Finto, Great Weapon, Heavy Armour, Shield, Scimitar of Prova
125 - Sciamano Finto, Level 2 Wizard, On foot, Lore of Prova
280 - 34 Guerrieri Finti, Hand weapons, Full Command, Great Weapon (replaces hand weapon or shield)
63 - 8 Guerrieri Finti, Hand weapons, True-horn
187 - Bestia Finta

Built with Battle Builder · <https://esempio.invalid/builder>`, { tow: true });
check(bb.faction === 'Orde Finte', 'Battle Builder: fazione');
same(bb, ['Capo Finto: Great Weapon, -Heavy Armour, -Shield, Scimitar of Prova', 'Sciamano Finto: -Level 2 Wizard, -On foot, -Lore of Prova', 'Guerrieri Finti 1 {34 modelli}: Hand weapons, -Full Command, Great Weapon', 'Guerrieri Finti 2 {8 modelli}: Hand weapons, -True-horn', 'Bestia Finta: '], 'Battle Builder: punti davanti senza "pts"');
same(parseList('Capo Finto\n- great weapon\nArcieri Finti\n- longbow', { tow: true }), ['Capo Finto: great weapon', 'Arcieri Finti: longbow'], 'senza punti');
check(parseList('').units.length === 0 && parseList(null).units.length === 0, 'testo vuoto');
check(JSON.stringify(parseManual('Eroe\n\nCavalleria: lancia, spada')) === '[{"name":"Eroe","weapons":[]},{"name":"Cavalleria","weapons":["lancia","spada"]}]', 'elenco a mano');

// PDF (serve `npm i --no-save pdfjs-dist`): si scrive la lista in un PDF, si rilegge, deve uscire uguale al testo incollato
const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
async function viaPdf(text, size = 10) {
  const pdf = createPdf();
  for (const l of text.split('\n')) if (l.trim()) pdf.text(l.trim(), { size, indent: (l.length - l.trimStart().length) * 5 }); else pdf.space(10);
  return pagesToText((await extractPages(pdfjs, await openPdf(pdfjs, pdf.build()))).pages);
}
same(parseList(await viaPdf(LIST_40K)), want40, 'PDF: lista di 40k');
same(parseList(await viaPdf(LIST_TOW), { tow: true }), t.units.map(line), 'PDF: lista di The Old World');
const long = '345 - Capo Finto, Great Weapon, Heavy Armour, Shield, Scimitar of Prova, Additional hand weapon, Mantello di Prova, Amuleto di Prova, Throwing spear\n187 - Bestia Finta, Claws';
check((await viaPdf(long, 12)).split('\n').length === 2, 'PDF: riga andata a capo riattaccata');
const it = (str, x, y) => ({ str, x, y, w: str.length * 5, h: 10 });
const two = [{ width: 600, items: ['Capo Finto (100 pts)', '• Ascia', 'Truppa (90 pts)', '• Pistola'].flatMap((s, i) => [it(s, 40, 50 + i * 14), it(s.replace(/Capo|Truppa/, 'Mostro'), 320, 50 + i * 14)]) }];
check(parseList(pagesToText(two)).units.map((x) => x.name).join() === 'Capo Finto,Mostro Finto,Truppa,Mostro'.split(',').sort((a, b) => ['Capo Finto', 'Truppa', 'Mostro Finto', 'Mostro'].indexOf(a) - ['Capo Finto', 'Truppa', 'Mostro Finto', 'Mostro'].indexOf(b)).join(), 'PDF a due colonne: prima la sinistra, poi la destra');
const side = [{ width: 600, items: ['Capo Finto', 'Truppa', 'Mostro', 'Carro', 'Mago'].flatMap((s, i) => [it(s, 40, 50 + i * 14), it('100 pts', 500, 50 + i * 14)]) }];
check(parseList(pagesToText(side)).units.length === 5, 'PDF coi punti allineati a destra: non e\' una seconda colonna');
same(parseList('Capo Finto [115pts]\nSelections: Fucile pistol, 2x Ascia\nCategories: Character, Warlord\nFucile pistol 12" 2 3+ 4 -1 1\nTruppa [90pts]\nSelections: Lama blade'), ['Capo Finto: Fucile pistol, Ascia', 'Truppa: Lama blade'], 'stampa con "Selections" e tabelle dei profili');

for (const g of ['Warhammer 40,000', 'The Old World']) {
  const keys = MO.phasesOf(g).map((p) => p.key), a = MO.presetActions(g);
  check(a.length > 8 && new Set(a.map((x) => x.name)).size === a.length && a.every((x) => x.phase === null || keys.includes(x.phase)), `azioni pronte di ${g}`);
}
check(MO.presetActions('Kill Team').length === 0, 'Kill Team: nessuna azione aggiunta');
console.log(fails ? `\n${fails} falliti` : '\nTutti i controlli passati');
process.exit(fails ? 1 : 0);
