// Pacchetto per il video di 40k e The Old World (Passo 22): parte PURA. Dal log ricava, nell'ordine della partita, i file
// numerati (foto, sticker, cartelli di fine round), la scaletta del racconto e il testo da dare a un'IA.
// La numerazione e' unica e non dipende da cosa si sceglie di salvare: il numero scritto nella scaletta e' quello del file.

import * as ML from './matchlog.js';
import * as MO from './moments.js';
import * as LS from './logsticker.js';
import { slug } from './export.js';

const nameOf = (match, s) => { const x = ((match && match.sides) || [])[s]; return (x && (x.player || x.factionName)) || `Lato ${s + 1}`; };
const slotOrder = (s) => (s === 'before' ? 0 : s === 'after' ? 1 : 1 + Number(s.slice(1)));
const modelsText = (n) => (n === 1 ? '1 modello' : `${n} modelli`);

// Cartelli: uno per round, alla sua fine. { round, index (ultima voce), final, score, sides: [{ name, points, lost: [nomi], models }] }
export function roundCards(match, units, events, rep) {
  return rep.turns.map((t, k) => {
    const next = rep.turns[k + 1];
    const end = next ? next.index : events.length;
    const a = ML.replay(units, events, { upTo: t.index }), b = ML.replay(units, events, { upTo: end });
    const sides = [0, 1].map((s) => {
      const mine = [...b.units.values()].filter((u) => u.side === s);
      return {
        name: nameOf(match, s), points: b.score[s] || 0,
        lost: mine.filter((u) => u.incapacitated && !a.units.get(u.id).incapacitated).map((u) => u.name),
        models: mine.reduce((n, u) => n + u.modelsLost - a.units.get(u.id).modelsLost, 0)
      };
    });
    return { round: t.n, index: end - 1, final: !next && match.status === 'done', sides };
  });
}

export const cardTitle = (c) => (c.final ? 'Risultato finale' : `Fine round ${c.round}`);
// "Persi: Carro, Eroe · 7 modelli" oppure ''
export const lossText = (s) => {
  const parts = [s.lost.join(', '), s.models ? modelsText(s.models) : ''].filter(Boolean);
  return parts.length ? `Persi: ${parts.join(' · ')}` : '';
};

// Config di disegno di un cartello, con targa e caratteri del template "Risultato" scelto dall'utente.
export function cardConfig(card, match, base = {}) {
  const colors = ML.teamColors(match).map((c) => c.hex);
  const lines = (base && base.lines) || [];
  const big = lines.find((l) => l.source === 'target') || { font: 'Bebas Neue', color: '#FFFFFF', stroke: { width: 6, color: '#000000' }, shadow: true };
  const small = lines.find((l) => l.source === 'damageLeft') || { font: 'Oswald', weight: 500, color: '#E8B04A', stroke: { width: 4, color: '#000000' } };
  const line = (from, text, size, more = {}) => ({ ...from, source: 'text', text, size, minSize: Math.round(size * 0.45), align: 'center', ...more });
  const out = [line(small, cardTitle(card), 64, { upper: true })];
  card.sides.forEach((s, i) => {
    out.push(line(big, `${s.name}  ${s.points}`, 110, { color: colors[i] }));
    if (lossText(s)) out.push(line(small, lossText(s), 48, { color: '#FFFFFF', upper: false }));
  });
  return { ...base, image: { ...(base.image || {}), show: false }, weaponImage: { ...(base.weaponImage || {}), show: false }, lines: out };
}

// File del pacchetto in ordine: { n, kind: 'photo'|'sticker'|'card', eventId, index, imageId?, item?, card?, name }.
export function packItems(match, units, events, rep) {
  const nm = (id) => { const u = units.find((x) => x.id === id); return u ? u.name : ''; };
  const cards = roundCards(match, units, events, rep);
  const out = [];
  const push = (index, x, parts, ext) => {
    const n = out.length + 1;
    const turn = (rep.derived[index] || {}).turn;
    const name = ['BR', slug(match.name || [0, 1].map((s) => nameOf(match, s)).join(' ')) || 'partita', String(n).padStart(3, '0'), turn ? `R${turn}` : 'inizio', ...parts.map(slug)].filter(Boolean).join('_') + ext;
    out.push({ n, index, eventId: events[index].id, ...x, name });
  };
  events.forEach((ev, i) => {
    for (const s of Object.keys(ev.photos || {}).filter((k) => ev.photos[k] != null).sort((a, b) => slotOrder(a) - slotOrder(b))) {
      push(i, { kind: 'photo', imageId: ev.photos[s] }, ['foto', nm(ev.unitRef), nm(ev.targetRef)], '.jpg');
    }
    if (LS.isStickerEvent(ev)) {
      const item = LS.itemFor(match, units, events, rep, i);
      push(i, { kind: 'sticker', item }, ['sticker', ...item.parts], '.png');
    }
    const card = cards.find((c) => c.index === i);
    if (card) push(i, { kind: 'card', card }, [card.final ? 'finale' : 'fine-round'], '.png');
  });
  return out;
}

const pad = (n) => String(n).padStart(3, '0');

// Scaletta: un blocco per turno di giocatore, una riga per fatto, coi numeri delle foto. Testo semplice.
export function outline(match, units, events, rep) {
  const nm = (id) => { const u = units.find((x) => x.id === id); return u ? u.name : '?'; };
  const photos = new Map();
  for (const f of packItems(match, units, events, rep)) if (f.kind === 'photo') photos.set(f.index, [...(photos.get(f.index) || []), pad(f.n)]);
  const cards = roundCards(match, units, events, rep);
  const side = (s) => { const x = ((match.sides || [])[s]) || {}; return x.player && x.factionName ? `${x.player} (${x.factionName})` : nameOf(match, s); };
  const lines = [`${side(0)} contro ${side(1)}`, [match.gameName, match.mission].filter(Boolean).join(' · ')].filter(Boolean);
  if (events.length && events[0].type !== 'turn-start') lines.push('', 'PRIMA DELLA PARTITA');
  events.forEach((ev, i) => {
    const d = rep.derived[i];
    const pics = photos.has(i) ? ` [foto ${photos.get(i).join(', ')}]` : '';
    if (ev.type === 'turn-start' || ev.type === 'player-turn') lines.push('', `ROUND ${d.turn}, TURNO DI ${nameOf(match, d.active).toUpperCase()}`);
    else if (ev.type === 'moment') {
      const phase = MO.phaseLabel((ev.data || {}).phase);
      const main = [MO.whoText(ev, nm), MO.resultText(ev)].filter(Boolean).join(', ');
      const note = String(ev.note || '').trim();
      const body = [main, note ? `«${note}»` : ''].filter(Boolean).join('. ');
      if (body || pics) lines.push(`- ${phase ? `${phase}: ` : ''}${body || 'foto da raccontare'}${pics}`);
    } else lines.push(`- ${ML.describeEvent(events, i, rep, units, { sideName: (s) => nameOf(match, s), turnLabel: 'Round' })}${pics}`);
    const c = cards.find((x) => x.index === i);
    if (c) lines.push('', `${cardTitle(c).toUpperCase()}: ${c.sides.map((s) => `${s.name} ${s.points}${lossText(s) ? ` (${lossText(s).toLowerCase().slice(0, 1)}${lossText(s).slice(1)})` : ''}`).join(', ')}`);
  });
  return lines.join('\n');
}

// Testo da incollare in un'IA: istruzioni + scaletta. I fatti restano quelli segnati al tavolo.
export function aiPrompt(match, units, events, rep) {
  return `Scrivi in italiano il copione parlato di un battle report per YouTube${match.gameName ? ` di ${match.gameName}` : ''}, partendo dagli appunti qui sotto.

Regole:
- Usa solo i fatti degli appunti. Non inventare tiri di dado, regole, nomi, perdite o punteggi. Se manca qualcosa, resta sul generale.
- Tono da racconto, frasi brevi e facili da leggere ad alta voce.
- Una breve introduzione con i due eserciti, poi un paragrafo per ogni turno, poi una chiusura col risultato.
- Quando parli di un momento con una foto, scrivi il suo numero tra parentesi quadre, per esempio [foto 003].
- Le frasi tra «» sono commenti di chi ha giocato: usale per dare colore.

In fondo aggiungi tre idee per il titolo e una descrizione di due righe per il video.

APPUNTI DELLA PARTITA
${outline(match, units, events, rep)}`;
}
