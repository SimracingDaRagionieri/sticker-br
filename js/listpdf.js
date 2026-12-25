// Dalle pagine di un PDF (modello di js/pdfread.js) al testo di una lista, coi rientri, da dare a parseList (Passo 23). PURO.

const POINTS = /^[[(]?\+?\d[\d.,]*\s*(?:points?|pts?\.?|punti)?[\])]?$/i;
const PAGE_NO = /^(?:pag(?:e|ina)?\.?\s*)?\d+\s*(?:\/|of|di|von|sur)\s*\d+$|^https?:/i;
const DOT = /^[•◦‣▪●○∙·\ue000-\uf8ff]$/;
const NEW_ENTRY = /^(?:[•◦‣▪●○∙·*>+–—-]|\d)/;

// Spazio verticale libero tra due colonne di testo (null = pagina a una colonna). I punti allineati a destra non sono una colonna.
function gutter(items, width) {
  let best = null;
  for (let x = width * 0.3; x <= width * 0.7; x += 3) {
    if (items.some((i) => i.x < x && i.x + i.w > x)) continue;
    const right = items.filter((i) => i.x >= x);
    const words = right.filter((i) => !POINTS.test(i.str.trim()));
    if (words.length < 4 || items.length - right.length < 4) continue;
    const start = Math.min(...right.map((i) => i.x));
    // una colonna vera comincia sempre dallo stesso punto e ha righe sue
    if (words.filter((i) => i.x - start < 40).length < words.length * 0.5) continue;
    const gap = start - Math.max(...items.filter((i) => i.x < x).map((i) => i.x + i.w));
    if (gap >= 8 && (!best || gap > best.gap)) best = { x, gap };
  }
  return best && best.x;
}

function columnLines(items) {
  const rows = [];
  for (const it of [...items].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(it.y - row.y) <= Math.max(2, it.h * 0.35)) row.items.push(it); else rows.push({ y: it.y, items: [it] });
  }
  return rows.map(({ y, items: list }) => {
    list.sort((a, b) => a.x - b.x);
    let s = '', end = null;
    for (const it of list) {
      if (end != null && it.x - end > it.h * 0.12 && !s.endsWith(' ')) s += ' ';
      s += it.str;
      end = it.x + it.w;
    }
    // dove comincia il testo, pallino escluso: e' quello che dice il livello
    const first = list[0], dot = DOT.test(first.str.trim()[0] || '');
    const x = !dot ? first.x : first.str.trim().length > 1 ? first.x + first.h * 0.63 : (list[1] || first).x;
    return { y, x, left: first.x, end, h: Math.max(...list.map((i) => i.h)), s: s.replace(/[\ue000-\uf8ff]/g, '•').replace(/\s+/g, ' ').trim() };
  }).filter((l) => l.s && !PAGE_NO.test(l.s));
}

// Posizioni del testo -> livelli 0, 1, 2...: differenze di pochi punti sono lo stesso livello.
function levels(lines) {
  const at = [];
  for (const x of lines.map((l) => l.x).sort((a, b) => a - b)) if (!at.length || x - at[at.length - 1] > 5) at.push(x);
  return (x) => at.filter((a) => a <= x + 0.01).length - 1;
}

export function pagesToText(pages) {
  const cols = [];
  for (const p of pages) {
    const cut = gutter(p.items, p.width);
    const parts = cut == null ? [p.items] : [p.items.filter((i) => i.x < cut), p.items.filter((i) => i.x >= cut)];
    for (const part of parts) if (part.length) cols.push(columnLines(part));
  }
  const out = [];
  const level = levels(cols.flat()), twoCols = cols.length > pages.length; // con due colonne ognuna ha i suoi livelli
  for (const lines of cols) {
    if (!lines.length) continue;
    const own = twoCols ? levels(lines) : level;
    const left = Math.min(...lines.map((l) => l.left)), right = Math.max(...lines.map((l) => l.end));
    let prev = null;
    for (const l of lines) {
      // riga andata a capo perche' non ci stava: si riattacca a quella sopra
      if (prev && prev.end > left + (right - left) * 0.8 && l.y - prev.y < l.h * 1.7 && !NEW_ENTRY.test(l.s) && (prev.s.includes(',') || /^\p{Ll}/u.test(l.s))) out[out.length - 1] += ' ' + l.s;
      else out.push(' '.repeat(4 * own(l.x) + (DOT.test(l.s[0]) ? 0 : 2)) + l.s);
      prev = l;
    }
    out.push('');
  }
  return out.join('\n').trimEnd();
}
