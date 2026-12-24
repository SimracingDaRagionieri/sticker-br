// Foto della partita scattate con la fotocamera del telefono (Passo 21): ora dello scatto e abbinamento ai momenti.
// PURO: niente database ne' DOM. L'ora viene letta dal file ORIGINALE (preparePhoto ridisegna la foto e la perde).

const HEAD = 262144;             // i dati EXIF stanno nei primi 64 KB del JPEG; margine per blocchi precedenti
const MIN = 60000;
const NEAR = 5 * MIN;            // distanza massima foto-momento
const AROUND = 60 * MIN;         // foto prima dell'inizio (schieramento) o dopo l'ultima voce (fine partita)

const localTime = (y, mo, d, h, mi, s) => {
  const t = new Date(y, mo - 1, d, h, mi, s).getTime();
  return y >= 2000 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && h < 24 && mi < 60 && s < 61 && Number.isFinite(t) ? t : null;
};

// Data EXIF ("2026:12:24 15:42:33", ora locale) dai primi byte di un JPEG: DateTimeOriginal, poi DateTimeDigitized, poi
// DateTime. null se manca o se il file non e' un JPEG con EXIF. Non lancia mai.
export function exifTime(buf) {
  try {
    const v = new DataView(buf);
    if (v.getUint16(0) !== 0xffd8) return null;
    let p = 2;
    while (p + 4 <= v.byteLength) {
      if (v.getUint8(p) !== 0xff) return null;
      const m = v.getUint8(p + 1);
      if (m === 0xff) { p++; continue; }
      if (m === 0xda || m === 0xd9) return null; // iniziano i dati dell'immagine
      if (m === 0xe1 && v.getUint32(p + 4) === 0x45786966) {
        const t = tiffTime(v, p + 10);
        if (t != null) return t;
      }
      p += 2 + v.getUint16(p + 2);
    }
  } catch (err) { /* dati tronchi: nessuna ora */ }
  return null;
}

function tiffTime(v, base) {
  const le = v.getUint16(base) === 0x4949;
  const u16 = (o) => v.getUint16(base + o, le);
  const u32 = (o) => v.getUint32(base + o, le);
  const found = {};
  const readDir = (off) => {
    const n = u16(off);
    let sub = null;
    for (let i = 0; i < n; i++) {
      const e = off + 2 + i * 12;
      const tag = u16(e);
      if (tag === 0x8769) sub = u32(e + 8);
      else if (tag === 0x9003 || tag === 0x9004 || tag === 0x0132) {
        const o = base + u32(e + 8);
        let s = '';
        for (let k = 0; k < 19; k++) s += String.fromCharCode(v.getUint8(o + k));
        const r = /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)$/.exec(s);
        if (r) found[tag] = localTime(...r.slice(1).map(Number));
      }
    }
    return sub;
  };
  const sub = readDir(u32(4));
  if (sub != null) { try { readDir(sub); } catch (err) { /* resta l'eventuale DateTime */ } }
  return found[0x9003] ?? found[0x9004] ?? found[0x0132] ?? null;
}

// Ora nel nome dato dalla fotocamera: "IMG_20261224_154233.jpg", "IMG20261224154233.jpg", "20261224_154233.jpg".
// I Pixel ("PXL_...") scrivono l'ora UTC.
export function nameTime(name) {
  const r = /(?:^|\D)(20\d\d)(\d\d)(\d\d)[_-]?(\d\d)(\d\d)(\d\d)/.exec(String(name || ''));
  if (!r) return null;
  const n = r.slice(1).map(Number);
  const t = localTime(...n);
  return t != null && /^PXL_/i.test(name) ? Date.UTC(n[0], n[1] - 1, n[2], n[3], n[4], n[5]) : t;
}

// { t, src }: src = 'exif' | 'name' | 'file' | null. La data del file e' l'ultima risorsa: Android spesso ci mette l'ora in
// cui la foto e' stata scelta, quindi se e' di adesso non vale.
export async function shotTime(file, now = Date.now()) {
  let t = null;
  try { t = exifTime(await file.slice(0, HEAD).arrayBuffer()); } catch (err) { /* si prova col nome */ }
  if (t != null) return { t, src: 'exif' };
  t = nameTime(file.name);
  if (t != null) return { t, src: 'name' };
  if (file.lastModified > 0 && now - file.lastModified > 2 * MIN) return { t: file.lastModified, src: 'file' };
  return { t: null, src: null };
}

// Turni della partita nell'ordine del log: [{ turn, active, ids: [id delle voci], lastId }]; il primo (turn 0) e' "prima dell'inizio".
export function segments(events, derived) {
  const out = [{ turn: 0, active: null, ids: [], lastId: null }];
  events.forEach((ev, i) => {
    if (ev.type === 'turn-start' || ev.type === 'player-turn') out.push({ turn: derived[i].turn, active: derived[i].active, ids: [], lastId: null });
    const s = out[out.length - 1];
    s.ids.push(ev.id);
    s.lastId = ev.id;
  });
  return out;
}

// Dove va ogni foto. photos: [{ t }]; phaseLog: [{ at, phase }]. Restituisce un array parallelo:
//   { kind: 'moment', id }                 accanto a un momento registrato vicino a quell'ora
//   { kind: 'new', afterId, phase }        nel turno e nella fase di quell'ora, senza un momento vicino (afterId null = in testa)
//   null                                   senza ora, o fuori dalla partita: la sceglie l'utente
// Una foto fatta DOPO la registrazione conta come un po' piu' lontana: di solito si scatta e poi si segna. Se in mezzo e'
// cambiato il turno del giocatore la distanza raddoppia.
export function matchPhotos(photos, events, derived, phaseLog = []) {
  const timed = events.map((ev, i) => ({ ev, i, at: ev.at })).filter((x) => x.at != null);
  if (!timed.length) return photos.map(() => null);
  const from = Math.min(...timed.map((x) => x.at)) - AROUND;
  const to = Math.max(...timed.map((x) => x.at)) + AROUND;
  const turnOf = new Map();
  let k = 0;
  events.forEach((ev, i) => { if (ev.type === 'turn-start' || ev.type === 'player-turn') k++; turnOf.set(i, k); });
  const phases = [...phaseLog].sort((a, b) => a.at - b.at);

  return photos.map(({ t }) => {
    if (t == null || t < from || t > to) return null;
    let prev = null;
    for (const x of timed) if (x.at <= t) prev = x;
    const here = prev ? turnOf.get(prev.i) : 0;
    let best = null, bestD = Infinity;
    for (const x of timed) {
      if (x.ev.type !== 'moment') continue;
      const d = (x.at >= t ? x.at - t : (t - x.at) * 1.5) * (turnOf.get(x.i) === here ? 1 : 2);
      if (d <= NEAR && d < bestD) { best = x; bestD = d; }
    }
    if (best) return { kind: 'moment', id: best.ev.id };
    let phase = null;
    for (const p of phases) if (p.at <= t) phase = p.phase;
    return { kind: 'new', afterId: prev ? prev.ev.id : null, phase: here ? phase : null };
  });
}

// Primo posto libero per una foto in piu': prima, dopo, poi x1, x2...
export function freeSlot(photos) {
  const p = photos || {};
  for (const s of ['before', 'after']) if (p[s] == null) return s;
  let n = 1;
  while (p['x' + n] != null) n++;
  return 'x' + n;
}
