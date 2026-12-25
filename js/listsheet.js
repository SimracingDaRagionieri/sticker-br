// Importa lista (Passo 23): si incolla il testo, si controllano unita' e armi, si conferma. Niente si salva prima.
import { parseList } from './listparse.js';
import { esc, openSheet, closeSheet, formSheet } from './ui.js';

// -> null oppure { faction, units: [{ name, note, weapons }], replace }
export async function listSheet({ sideName, tow, hasUnits }) {
  const v = await formSheet({ title: `Importa la lista di ${sideName}`, submitLabel: 'Leggi la lista', fields: [
    { name: 'text', label: `Nella tua app copia o condividi la lista come testo, poi tieni premuto qui sotto e tocca «Incolla»`, type: 'textarea', rows: 10 }] });
  if (!v || !v.text) return null;
  const list = parseList(v.text, { tow });
  return reviewSheet(list, { sideName, hasUnits });
}

function reviewSheet(list, { sideName, hasUnits }) {
  const units = list.units.map((u) => ({ ...u, use: true }));
  return new Promise((resolve) => {
    let result = null;
    const card = (u, i) => `<li class="mo-card li-unit${u.use ? '' : ' off'}" data-u="${i}">
        <div class="li-head"><input type="text" data-name aria-label="Nome dell'unità" value="${esc(u.name)}" autocomplete="off">
          <button type="button" data-use aria-label="${u.use ? 'Togli' : 'Rimetti'} ${esc(u.name || 'unità')}">${u.use ? '✕' : 'Rimetti'}</button></div>
        ${u.use ? `${u.note ? `<small class="meta">${esc(u.note)}</small>` : ''}
        <div class="chips">${u.items.map((it, k) => `<button type="button" class="chip" data-item="${k}" aria-pressed="${it.on}">${esc(it.name)}</button>`).join('')}
          <span class="li-add"><input type="text" data-new aria-label="Arma da aggiungere" placeholder="+ Arma" autocomplete="off" enterkeyhint="done"></span></div>` : ''}</li>`;
    const sheet = openSheet(`<h3 class="sheet-title">Lista di ${esc(sideName)}</h3>
      <p class="sheet-text" data-count></p>
      <ul class="mo-list" data-units></ul>
      <button type="button" class="mo-wide" data-plus>+ Unità</button>
      ${hasUnits ? '<label class="check li-replace"><input type="checkbox" data-replace><span>Togli prima le unità già in rosa (quelle già usate nel log restano)</span></label>' : ''}
      <button type="button" class="primary ph-main" data-ok>Aggiungi alla rosa</button>
      <button type="button" class="mo-wide" data-cancel>Annulla</button>`, { onClose: () => resolve(result) });
    const ul = sheet.querySelector('[data-units]');
    const count = () => {
      const n = units.filter((u) => u.use).length;
      sheet.querySelector('[data-count]').textContent = units.length
        ? `${n} unità. Le voci accese sono le armi che potrai scegliere al tavolo: tocca per accenderle o spegnerle.`
        : 'Non ho trovato unità in questo testo. Aggiungile qui sotto, oppure annulla e riprova.';
      sheet.querySelector('[data-ok]').disabled = !n;
    };
    const paint = (i) => { ul.children[i].outerHTML = card(units[i], i); count(); };
    const addWeapon = (i, input) => {
      const name = input.value.trim();
      input.value = '';
      if (!name) return false;
      units[i].items.push({ name, on: true });
      return true;
    };
    ul.innerHTML = units.map(card).join('');
    count();
    const at = (e) => { const li = e.target.closest('[data-u]'); return li ? Number(li.dataset.u) : -1; };
    ul.addEventListener('input', (e) => { if ('name' in e.target.dataset) units[at(e)].name = e.target.value; });
    ul.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const i = at(e);
      if ('new' in e.target.dataset && addWeapon(i, e.target)) { paint(i); ul.children[i].querySelector('[data-new]').focus(); }
    });
    sheet.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      const i = at(e), x = b.dataset;
      if ('use' in x) { units[i].use = !units[i].use; paint(i); }
      else if (x.item) { const it = units[i].items[x.item]; it.on = !it.on; b.setAttribute('aria-pressed', it.on); }
      else if ('plus' in x) {
        units.push({ name: '', note: '', items: [], use: true });
        ul.insertAdjacentHTML('beforeend', card(units[units.length - 1], units.length - 1));
        count();
        ul.lastElementChild.querySelector('[data-name]').focus();
      } else if ('cancel' in x) closeSheet();
      else if ('ok' in x) {
        ul.querySelectorAll('[data-new]').forEach((input) => addWeapon(Number(input.closest('[data-u]').dataset.u), input)); // scritta ma non confermata
        const rep = sheet.querySelector('[data-replace]');
        result = { faction: list.faction, replace: !!(rep && rep.checked),
          units: units.filter((u) => u.use && u.name.trim()).map((u) => ({ name: u.name.trim(), note: u.note, weapons: u.items.filter((it) => it.on).map((it) => it.name) })) };
        closeSheet();
      }
    });
  });
}
