// Legge una lista dell'esercito incollata come testo (Passo 23, 40k e The Old World). PURO: niente DOM ne' database.
//
// 40k: esportazione dell'app ufficiale. The Old World: le app sono tante, quindi non si segue un formato preciso: conta
// solo "riga coi punti = unita'" e "cio' che sta sotto (o dopo) = equipaggiamento". Cio' che non sembra un'arma non si
// butta: arriva spento (`on: false`) e nella revisione si riaccende con un tocco.
//
// parseList(testo, { tow }) -> { title, faction, units: [{ name, note, items: [{ name, on }] }] }

const PTS = /[[(]?\s*(?:\d+\s*PL\s*,\s*)?\+?(\d[\d.,]*)\s*(?:points?|pts?\.?|punti|pt\.?)(?![\p{L}\d])\s*(?:each)?\s*[\])]?/iu;
const LEAD_PTS = /^(\d[\d.,]*)\s+[-–—]\s+(?=\S)/u; // "280 - 34 Guerrieri, ..." (Battle Builder): punti davanti, senza "pts"
const headPts = (s) => LEAD_PTS.exec(s) || PTS.exec(s);
const BULLET = /^(?:[•◦‣▪●○∙·*>+]|[-–—](?!\d)|\.(?=\s))\s*/u;
const COUNT = /^(\d+)\s*[x×]?\s+(?=\S)/iu;
const COUNT_X = /^\d+\s*[x×]\s+(?=\S)/iu;
const SECTION = /^(?:characters?|epic heroes|lords?|heroes|battleline|core|special|rare|mercenar(?:y|ies)|all(?:y|ies|ied)|dedicated transports?|fortifications?|other datasheets|attached units?|named characters|personaggi|truppe|speciali|rari|rare|alleati|mercenari|unit[àa])(?:\s+(?:units?|choices|datasheets|unit[àa]))?(?:\s+\d+)?\s*:?$/iu;
const NOT_UNIT = /^(?:strike force|incursion|onslaught|combat patrol|total[ei]?|army|points?|pts|punti|exported|created|detachment|battle size)(?![\p{L}])/iu;
const SKIP = /^(?:attached as\b|warlord$|(?:exported|created|built) with|player\s*:|(?:categories|rules|abilities|keywords|faction keywords|profiles?)\s*:|https?:|\[https?:)/iu;
const NOT_WEAPON = /shield|armou?r|barding|standard|banner|musician|true-horn|general$|champion|wizard|level \d|scud[oi]|armatura|stendardo|musicista|campione|generale$/iu;
const WEAPON = /weapon|sword|scimitar|blade|(?:^|[\s-])axes?|bows?(?:$|[\s,)])|longbow|crossbow|shortbow|warbow|spears?|lances?(?:$|\s)|halberd|flail|pistol|guns?(?:$|\s)|handgun|cannon|mortar|slings?(?:$|\s)|javelin|stake|kni(?:fe|ves)|dagger|clubs?(?:$|\s)|hammer|mace|whip|claw|fangs?|tusks?|horns?(?:$|\s)|hoo(?:f|ves)|talons?|jaws|tail|thrower|launcher|launcha|catapult|trebuchet|rifle|musket|arquebus|blunderbuss|breath|choppa|klaw|shoota|blasta|pikes?(?:$|\s)|morning star|scythe|sabre|rapier|cleaver|bombs?|grenade|blowpipe|\barm[ai](?:$|\s)|spad[ae]|spadone|lanci?a(?:$|\s)|asci?a|asce|arc[oh]i?(?:$|\s)|archi|balestra|alabard|pistol[ae]|fucil|cannone|mazza|martello|frusta|giavellott|picc[ah]/iu;

// "Selections: Bolt gun, Sword" (stampe di alcune app): la chiave dice che sono armi o scelte dell'unita'
const GEAR = /^(?:selections?|wargear|weapons?|equipment|options|armi|equipaggiamento|opzioni)\s*:/iu;
// Righe delle tabelle dei profili ("Bolt gun 24\" 2 3+ 4 -1 1"): non sono voci della lista
const PROFILE = /(?:\s(?:\d+["”″+]?|-\d?|[A-Z]?D\d(?:\+\d)?|Melee|N\/A)){3,}/u;

const norm = (s) => s.toLowerCase().replace(/\s+/g, ' ').trim();
const points = (m) => Number(m[1].replace(/[.,](?=\d{3}\b)/g, '').replace(',', '.')) || 0;

// Virgole fuori dalle parentesi: "Hand weapon, Sword (x, y)" -> due voci
function splitTop(s) {
  const out = [''];
  let depth = 0;
  for (const c of s) {
    if ('(['.includes(c)) depth++;
    else if (')]'.includes(c)) depth = Math.max(0, depth - 1);
    if ((c === ',' || c === ';') && !depth) out.push(''); else out[out.length - 1] += c;
  }
  return out.map((x) => x.trim()).filter(Boolean);
}
const cleanItem = (s) => s.replace(PTS, ' ').replace(/\((?:replaces|sostituisce)\b[^)]*\)?/iu, ' ').replace(COUNT, '').replace(/^with\s+/i, '').replace(/\s+/g, ' ').replace(/^[\s:,–-]+|[\s:,.–-]+$/gu, '');
const cleanName = (s) => s.replace(/^char\d+\s*:\s*/i, '').replace(/^[\s:,–-]+/u, '').replace(COUNT, '').replace(/\s+/g, ' ').replace(/^[\s:,–-]+|[\s:,–-]+$/gu, '').trim();

function readLines(text) {
  return String(text || '').replace(/[\u200b-\u200f\u2060\ufeff]/g, '').replace(/\t/g, '    ').replace(/\u00a0/g, ' ').split(/\r?\n/).map((raw) => {
    const col0 = raw.length - raw.trimStart().length;
    let s = raw.trim();
    // "++ Characters [650 pts] ++", "+ Core +", "===", "---"
    const deco = /^(\+\+|==|--|__|~~)/.test(s) || /^\+.*\+$/.test(s);
    const b = deco ? null : BULLET.exec(s);
    if (b) s = s.slice(b[0].length);
    return { s, col0, col: col0 + (b ? b[0].length : 0), bullet: !!b, deco };
  }).filter((l) => l.s);
}

export function parseList(text, { tow = false } = {}) {
  const lines = readLines(text);
  const isSection = (l) => l.deco || SECTION.test(l.s.replace(PTS, '').trim());
  const cand = lines.filter((l) => !isSection(l) && headPts(l.s) && !NOT_UNIT.test(l.s) && !SKIP.test(l.s));
  let heads = cand.filter((l) => !l.bullet);
  if (!heads.length) heads = cand;
  // Rientro piu' comune: una riga coi punti piu' a destra e' un'opzione, non un'unita' (la prima riga incollata puo' averlo perso)
  const freq = new Map();
  heads.forEach((l) => freq.set(l.col, (freq.get(l.col) || 0) + 1));
  const common = [...freq].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
  let isHead = new Set(heads.filter((l) => l.col <= common[0]));
  if (!isHead.size) { // nessun punteggio: le righe senza pallino sono le unita'
    const plain = lines.filter((l) => !l.bullet && !isSection(l) && !SKIP.test(l.s) && !NOT_UNIT.test(l.s));
    const min = Math.min(...plain.map((l) => l.col));
    isHead = new Set(plain.filter((l) => l.col <= min && !COUNT_X.test(l.s)));
    if (!isHead.size) isHead = new Set(plain);
  }

  const units = [];
  let u = null, group = 0, inGroup = 0, sectioned = false;
  for (const l of lines) {
    if (isSection(l)) {
      if (/\p{L}/u.test(l.s)) sectioned = true;
      const at = /^attached unit\s+\d+/i.test(l.s);
      if (at) group++;
      inGroup = at ? group : 0;
      u = null;
      continue;
    }
    if (isHead.has(l)) {
      const m = headPts(l.s);
      let name = l.s, rest = '';
      if (m) {
        name = l.s.slice(0, m.index);
        rest = l.s.slice(m.index + m[0].length);
        if (!cleanName(name)) { name = rest; rest = ''; } // "160 pts - 20 Orc Mob, ..."
      }
      name = name.replace(/^char\d+\s*:\s*/i, '');
      const colon = name.indexOf(':');
      if (colon > 0) { rest = `${name.slice(colon + 1)}, ${rest}`; name = name.slice(0, colon); }
      const parts = splitTop(name);
      name = cleanName(parts.shift() || '');
      const paren = /^(.*\S)\s*[([]([^)\]]*)[)\]]?$/.exec(name); // "Orc Mob (hand weapons, shields)"
      if (paren && (paren[2].includes(',') || WEAPON.test(paren[2]))) { name = paren[1]; parts.push(...splitTop(paren[2])); }
      if (!name) { u = null; continue; }
      const n = /^(\d+)\s*[x×]?\s+\S/iu.exec(m && !l.s.slice(0, m.index).trim() ? l.s.slice(m[0].length).replace(/^[\s:,–-]+/u, '') : l.s);
      u = { name, count: n ? Number(n[1]) : 0, group: inGroup, pts: m ? points(m) : 0, sectioned, line: l, body: [], extra: [...parts, ...splitTop(rest.replace(/^[\s:,–-]+/u, ''))] };
      units.push(u);
    } else if (u && !SKIP.test(l.s)) {
      if (PROFILE.test(l.s)) continue;
      if (GEAR.test(l.s) || l.bullet || l.col > u.line.col || COUNT_X.test(l.s) || WEAPON.test(l.s)) u.body.push(l);
    }
  }

  // La prima riga col totale ("La mia lista (1995 points)") non e' un'unita'
  let title = '', faction = '';
  const first = units[0];
  if (units.length > 1 && !first.sectioned && !first.extra.length && !first.body.some((l) => l.bullet || GEAR.test(l.s)) && first.pts && first.pts >= 0.8 * units.slice(1).reduce((n, x) => n + x.pts, 0)) {
    title = first.name;
    units.shift();
    const next = lines[lines.indexOf(first.line) + 1];
    if (next && !next.bullet && !next.deco && !PTS.test(next.s) && !isSection(next)) faction = next.s;
  }
  const w = lines.find((l) => /^warhammer:? the old world\s*,/i.test(l.s));
  if (w) faction = splitTop(w.s)[1] || '';
  else if (tow) { // "Nome lista - Fazione - Grand Army (2000/2000)"
    const h = lines.map((l) => /^.+? - (.+?) - .*\(\d+\s*\/\s*\d+[^)]*\)$/.exec(l.s)).find(Boolean);
    faction = h ? h[1] : '';
  }

  // Senza rientri (testo passato da una chat) i modelli si riconoscono dal pallino seguito da un altro pallino
  const flat = new Set(units.flatMap((x) => x.body.map((l) => l.col0))).size < 2;
  const out = units.map((x) => {
    const items = new Map();
    const put = (raw, counted, forceOff = false) => {
      const name = cleanItem(raw);
      if (!name || SKIP.test(name)) return;
      const on = !forceOff && (tow || !counted ? WEAPON.test(name) && !NOT_WEAPON.test(name) : !NOT_WEAPON.test(name) || WEAPON.test(name));
      const k = norm(name);
      if (!items.has(k)) items.set(k, { name, on });
    };
    const putAll = (list) => list.forEach((s) => put(s, COUNT_X.test(s) || /^\d+ with /i.test(s)));
    putAll(x.extra);
    let prevModel = false;
    x.body.forEach((l, i) => {
      const next = x.body[i + 1];
      const counted = COUNT_X.test(l.s);
      const colon = l.s.indexOf(':');
      const model = colon < 0 && next && ((!flat && next.col > l.col) || (flat && counted && l.bullet && next.bullet && COUNT_X.test(next.s) && !prevModel && !tow));
      prevModel = !!model;
      if (model && (counted || !WEAPON.test(l.s))) return; // "9x Boy" con le sue armi sotto
      if (colon > 0) {
        if (GEAR.test(l.s)) putAll(splitTop(l.s.slice(colon + 1)));
        else if (counted || /^\d/.test(l.s)) putAll(splitTop(l.s.slice(colon + 1))); // "9x Boy: Choppa, Slugga"
        else splitTop(l.s.slice(colon + 1)).forEach((s) => put(s, false, !tow)); // "Enhancement: ..."
      } else putAll(splitTop(l.s));
    });
    return { name: x.name, count: x.count, group: x.group, items: [...items.values()].filter((it) => norm(it.name) !== norm(x.name)) };
  });

  // Nomi uguali: numero su tutti ("Gretchin 1", "Gretchin 2"); unita' aggregate: con chi stanno
  const total = new Map(), seen = new Map();
  out.forEach((x) => total.set(norm(x.name), (total.get(norm(x.name)) || 0) + 1));
  return { title, faction, units: out.map((x) => {
    const k = norm(x.name);
    seen.set(k, (seen.get(k) || 0) + 1);
    const mates = x.group ? out.filter((y) => y !== x && y.group === x.group).map((y) => y.name) : [];
    // stesso nome ma numero di modelli diverso: aiuta a riconoscerle al tavolo
    const twins = out.filter((y) => norm(y.name) === k);
    const size = x.count && twins.some((y) => y.count !== x.count) ? `${x.count} modelli` : '';
    return { name: total.get(k) > 1 ? `${x.name} ${seen.get(k)}` : x.name, note: [size, mates.length ? `con ${mates.join(', ')}` : ''].filter(Boolean).join(', '), items: x.items };
  }) };
}

// Elenco scritto a mano: una riga per unita', "Nome" oppure "Nome: arma, arma".
export function parseManual(text) {
  return String(text || '').split('\n').map((l) => {
    const i = l.indexOf(':');
    return { name: (i > 0 ? l.slice(0, i) : l).trim(), weapons: i > 0 ? splitTop(l.slice(i + 1)) : [] };
  }).filter((x) => x.name);
}
