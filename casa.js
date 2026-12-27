'use strict';
/* =====================================================================
   Modulo Casa: movimenti (spese/entrate), ricorrenti, budget, promemoria,
   inserimento con testo libero (Gemini). Usa le utilità di app.js.
   ===================================================================== */

const CASA_DEFAULT_CATS = [
  { id: 'alimentari', name: 'Spesa alimentare', e: '🛒', type: 'out' },
  { id: 'bar', name: 'Bar e tabacchi', e: '☕', type: 'out' },
  { id: 'ristoranti', name: 'Ristoranti', e: '🍽️', type: 'out' },
  { id: 'consegne', name: 'Cibo a domicilio', e: '🛵', type: 'out' },
  { id: 'affitto', name: 'Affitto o mutuo', e: '🔑', type: 'out' },
  { id: 'condominio', name: 'Condominio', e: '🏢', type: 'out' },
  { id: 'luce', name: 'Luce e gas', e: '💡', type: 'out' },
  { id: 'acqua', name: 'Acqua e rifiuti', e: '🚰', type: 'out' },
  { id: 'telefono', name: 'Telefono e internet', e: '📱', type: 'out' },
  { id: 'casa', name: 'Casa e arredo', e: '🏠', type: 'out' },
  { id: 'carburante', name: 'Carburante', e: '⛽', type: 'out' },
  { id: 'auto', name: 'Auto e moto', e: '🚗', type: 'out' },
  { id: 'parcheggi', name: 'Parcheggi e pedaggi', e: '🅿️', type: 'out' },
  { id: 'trasporti', name: 'Mezzi, treni e taxi', e: '🚆', type: 'out' },
  { id: 'farmacia', name: 'Farmacia', e: '💊', type: 'out' },
  { id: 'salute', name: 'Visite e salute', e: '🩺', type: 'out' },
  { id: 'persona', name: 'Cura della persona', e: '💇', type: 'out' },
  { id: 'sport', name: 'Sport e palestra', e: '🏋️', type: 'out' },
  { id: 'abbigliamento', name: 'Vestiti e scarpe', e: '👕', type: 'out' },
  { id: 'tecnologia', name: 'Elettronica', e: '💻', type: 'out' },
  { id: 'online', name: 'Acquisti online', e: '📦', type: 'out' },
  { id: 'figli', name: 'Figli', e: '🧸', type: 'out' },
  { id: 'scuola', name: 'Scuola e libri', e: '📚', type: 'out' },
  { id: 'animali', name: 'Animali', e: '🐾', type: 'out' },
  { id: 'svago', name: 'Svago', e: '🎉', type: 'out' },
  { id: 'viaggi', name: 'Viaggi e vacanze', e: '✈️', type: 'out' },
  { id: 'abbonamenti', name: 'Abbonamenti', e: '📺', type: 'out' },
  { id: 'regali', name: 'Regali e donazioni', e: '🎁', type: 'out' },
  { id: 'assicurazioni', name: 'Assicurazioni', e: '🛡️', type: 'out' },
  { id: 'tasse', name: 'Tasse e multe', e: '🧾', type: 'out' },
  { id: 'banca', name: 'Costi della banca', e: '🏦', type: 'out' },
  { id: 'carta', name: 'Carta di credito', e: '💳', type: 'out' },
  { id: 'contanti', name: 'Contanti prelevati', e: '💶', type: 'out' },
  { id: 'bonifici', name: 'Bonifici a persone', e: '🤝', type: 'out' },
  { id: 'altro', name: 'Altro', e: '❔', type: 'out' },
  { id: 'stipendio', name: 'Stipendio', e: '💼', type: 'in' },
  { id: 'rimborsi', name: 'Rimborsi', e: '↩️', type: 'in' },
  { id: 'entrate', name: 'Altre entrate', e: '💰', type: 'in' },
];
const FREQ_LABEL = { 1: 'ogni mese', 2: 'ogni 2 mesi', 3: 'ogni 3 mesi', 6: 'ogni 6 mesi', 12: 'ogni anno' };
const REPEAT_LABEL = { none: 'non si ripete', day: 'ogni giorno', week: 'ogni settimana', month: 'ogni mese', month6: 'ogni 6 mesi', year: 'ogni anno', year2: 'ogni 2 anni' };
const LEAD_LABEL = { 0: 'il giorno stesso', 1: '1 giorno prima', 3: '3 giorni prima', 7: '1 settimana prima', 30: '1 mese prima' };

/* ---------- Stato ---------- */
const casa = {
  tx: store.get('casa.tx', []),       // {id, type:'out'|'in', amount, date, cat, note, recId?, src?, created}
  rec: store.get('casa.rec', []),     // {id, name, amount, cat, freq (mesi), next, remind (giorni)}
  rem: store.get('casa.rem', []),     // {id, title, kind:'appt'|'task', date, time, place, note, repeat, lead, done, doneAt}
  budget: store.get('casa.budget', {}), // {catId: importo}
  cats: store.get('casa.cats', []),   // categorie personali {id, name, e, type}
};
function casaSave(key) { store.set('casa.' + key, casa[key]); casaRefresh(); }
const allCats = () => [...CASA_DEFAULT_CATS, ...casa.cats];
const cat = (id) => allCats().find((c) => c.id === id) || { id, name: 'Altro', e: '📦', type: 'out' };

/* ---------- Date e importi ---------- */
const todayISO = () => isoDate(new Date());
const parseD = (s) => new Date(s + 'T00:00:00');
function addDaysISO(s, n) { const d = parseD(s); d.setDate(d.getDate() + n); return isoDate(d); }
function addMonthsISO(s, n) {
  const d = parseD(s), day = d.getDate();
  d.setDate(1); d.setMonth(d.getMonth() + n);
  d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
  return isoDate(d);
}
const diffDays = (s) => Math.round((parseD(s) - today()) / 864e5);
const monthKey = (s) => s.slice(0, 7);
const shiftMonth = (key, n) => addMonthsISO(key + '-01', n).slice(0, 7);
const fmtEUR = new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' });
const eur = (n) => fmtEUR.format(n || 0);
const eurShort = (n) => (n >= 1000 ? (n / 1000).toLocaleString('it-IT', { maximumFractionDigits: 1 }) + 'k' : Math.round(n).toString());
const sum = (arr) => arr.reduce((s, x) => s + (x.amount || 0), 0);
function monthLabel(key) { const [y, m] = key.split('-').map(Number); return new Date(y, m - 1, 1).toLocaleDateString('it-IT', { month: 'long', year: 'numeric' }); }
function dayLabel(s) {
  const d = diffDays(s);
  if (d === 0) return 'oggi'; if (d === -1) return 'ieri'; if (d === 1) return 'domani';
  return parseD(s).toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });
}
const shortDate = (s) => parseD(s).toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric', month: 'short' });
// "12,50" "12.50" "1.234,56" "€ 50" -> numero
function parseAmount(v) {
  const s = String(v).replace(/[^\d,.-]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.');
  const n = parseFloat(s);
  return isFinite(n) ? Math.round(n * 100) / 100 : NaN;
}
const isISO = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
const byDateTime = (a, b) => a.date.localeCompare(b.date) || (a.time || '99').localeCompare(b.time || '99');

/* ---------- Moduli e navigazione ---------- */
let casaMod = store.get('ui.mod', 'cucina');
const lastView = { cucina: 'view-pantry', casa: 'view-today' };
const CASA_VIEWS = ['view-today', 'view-money', 'view-rem', 'view-stats'];
function setModule(mod) {
  casaMod = mod; store.set('ui.mod', mod);
  document.querySelectorAll('.mod').forEach((b) => b.classList.toggle('active', b.dataset.mod === mod));
  document.querySelectorAll('.tab').forEach((t) => { t.hidden = t.dataset.mod !== mod; });
  showView(lastView[mod]);
}
document.querySelectorAll('.mod').forEach((b) => b.addEventListener('click', () => { if (b.dataset.mod !== casaMod) setModule(b.dataset.mod); }));
// chiamata da showView (app.js)
function casaOnView(id) {
  const tab = document.querySelector(`.tab[data-view="${id}"]`);
  if (tab) lastView[tab.dataset.mod] = id;
  if (id === 'view-today') renderToday();
  else if (id === 'view-money') renderMoney();
  else if (id === 'view-rem') renderRem();
  else if (id === 'view-stats') renderStats();
}
function casaRefresh() {
  updateCasaBadges();
  const v = document.querySelector('.view.active')?.id;
  if (CASA_VIEWS.includes(v)) casaOnView(v);
}

/* ---------- Badge ---------- */
const dueReminders = () => casa.rem.filter((r) => !r.done && r.date <= todayISO());
const dueRecurring = () => casa.rec.filter((r) => diffDays(r.next) <= 0);
function updateCasaBadges() {
  const n = dueReminders().length + dueRecurring().length;
  for (const id of ['#casa-badge', '#today-badge']) { const el = $(id); el.hidden = !n; el.textContent = n; }
}

/* ---------- Scheda generica ---------- */
let csheet = null;
function openCSheet(html, handlers = {}) {
  const form = $('#csheet-form');
  form.innerHTML = html; csheet = handlers;
  $('#csheet').hidden = false; $('#sheet-backdrop').hidden = false;
  handlers.init?.(form);
}
$('#csheet-form').addEventListener('submit', (e) => {
  e.preventDefault();
  if (csheet?.submit && csheet.submit(e.target) !== false) closeSheet();
});
$('#csheet-form').addEventListener('click', (e) => {
  if (e.target.closest('[data-close]')) { closeSheet(); return; }
  const a = e.target.closest('[data-action]');
  if (a) csheet?.actions?.[a.dataset.action]?.();
});
const sheetButtons = (canDelete, saveLabel = 'Salva') => `<div class="row">${canDelete ? '<button type="button" class="btn danger" data-action="del">Elimina</button>' : ''}<span class="grow"></span><button type="button" class="btn secondary" data-close>Annulla</button><button class="btn primary">${saveLabel}</button></div>`;
const options = (obj, sel) => Object.entries(obj).map(([v, l]) => `<option value="${v}" ${String(v) === String(sel) ? 'selected' : ''}>${l}</option>`).join('');

/* =====================================================================
   MOVIMENTI
   ===================================================================== */
let moneyMonth = todayISO().slice(0, 7), moneyCat = 'all';

function statCards(inc, out) {
  const bal = inc - out;
  return `<div class="stat good"><small>Entrate</small><b>${eur(inc)}</b></div>
    <div class="stat"><small>Uscite</small><b>${eur(out)}</b></div>
    <div class="stat ${bal < 0 ? 'bad' : 'good'}"><small>Saldo</small><b>${eur(bal)}</b></div>`;
}
function txRow(x) {
  const c = cat(x.cat);
  return `<div class="tx" data-edit-tx="${x.id}">
    <span class="ic">${c.e}</span>
    <span class="txt"><div class="t1">${esc(x.note || c.name)}</div><div class="t2">${esc(c.name)}${x.recId ? ' · 🔁 ricorrente' : ''}${x.src === 'scontrino' ? ' · 🧾 scontrino' : ''}${x.src === 'banca' ? ' · 🏦 ING' : ''}</div></span>
    <span class="amt ${x.type === 'in' ? 'in' : ''}">${x.type === 'in' ? '+' : '−'}${eur(x.amount)}</span>
  </div>`;
}
function renderMoney() {
  $('#money-month').textContent = monthLabel(moneyMonth);
  const inMonth = casa.tx.filter((x) => monthKey(x.date) === moneyMonth);
  $('#money-summary').innerHTML = statCards(sum(inMonth.filter((x) => x.type === 'in')), sum(inMonth.filter((x) => x.type === 'out')));
  const usedCats = [...new Set(inMonth.map((x) => x.cat))];
  if (moneyCat !== 'all' && !usedCats.includes(moneyCat)) moneyCat = 'all';
  $('#money-filter').innerHTML = usedCats.length > 1 ? ['all', ...usedCats].map((id) => `<button class="chip ${moneyCat === id ? 'active' : ''}" data-mcat="${id}">${id === 'all' ? 'Tutte' : cat(id).e + ' ' + esc(cat(id).name)}</button>`).join('') : '';
  const q = norm($('#money-search').value);
  const list = inMonth.filter((x) => (moneyCat === 'all' || x.cat === moneyCat) && (!q || norm(`${x.note} ${cat(x.cat).name}`).includes(q)))
    .sort((a, b) => b.date.localeCompare(a.date) || (b.created || 0) - (a.created || 0));
  if (!list.length) {
    $('#money-list').innerHTML = `<div class="empty"><div class="big-emoji">💶</div><p>${inMonth.length ? 'Nessun movimento con questi filtri.' : 'Nessun movimento in questo mese.<br>Tocca + per aggiungerne uno, o scrivilo nella schermata Oggi.'}</p></div>`;
  } else {
    const days = [...new Set(list.map((x) => x.date))];
    $('#money-list').innerHTML = days.map((d) => {
      const items = list.filter((x) => x.date === d);
      const spent = sum(items.filter((x) => x.type === 'out'));
      return `<div class="day-title"><span>${esc(dayLabel(d))}</span><span>${spent ? '−' + eur(spent) : ''}</span></div>${items.map(txRow).join('')}`;
    }).join('');
  }
  renderRecList();
}
function renderRecList() {
  const recs = [...casa.rec].sort((a, b) => a.next.localeCompare(b.next));
  $('#rec-list').innerHTML = recs.length ? recs.map(recRow).join('') :
    '<p class="muted small">Bollette, affitto, abbonamenti, assicurazioni: aggiungili qui e l\'app ti ricorda le scadenze.</p>';
}
function recRow(r) {
  const d = diffDays(r.next), c = cat(r.cat);
  const when = d < 0 ? `scaduta da ${-d} gg` : d === 0 ? 'scade oggi' : d === 1 ? 'scade domani' : `scade ${shortDate(r.next)}`;
  return `<div class="due">
    <span class="ic" style="font-size:1.3rem">${c.e}</span>
    <div class="txt" data-edit-rec="${r.id}" style="cursor:pointer"><div><b>${esc(r.name)}</b></div><div class="muted small" style="margin:0">${eur(r.amount)} · ${FREQ_LABEL[r.freq] || ''} · <span style="color:${d <= 0 ? 'var(--danger)' : d <= (r.remind ?? 3) ? 'var(--warn)' : 'inherit'}">${when}</span></div></div>
    <button class="btn ${d <= (r.remind ?? 3) ? 'primary' : 'secondary'}" data-pay="${r.id}">Pagata</button>
  </div>`;
}

function budgetMessage(catId, month) {
  const limit = casa.budget[catId]; if (!limit) return null;
  const spent = sum(casa.tx.filter((x) => x.type === 'out' && x.cat === catId && monthKey(x.date) === month));
  return { spent, limit, pct: spent / limit * 100 };
}
function budgetToast(data) {
  if (data.type !== 'out') { toast('✅ Entrata salvata'); return; }
  const b = budgetMessage(data.cat, monthKey(data.date));
  const name = cat(data.cat).name;
  if (b && b.pct >= 100) toast(`⛔ Budget ${name} superato: ${eur(b.spent)} su ${eur(b.limit)}`, 4000);
  else if (b && b.pct >= 80) toast(`⚠️ Hai usato il ${Math.round(b.pct)}% del budget ${name}`, 4000);
  else toast('✅ Spesa salvata');
}

function openTxForm(tx, preset = {}, title) {
  const x = tx || { type: 'out', amount: '', date: todayISO(), cat: 'altro', note: '', ...preset };
  let type = x.type, catId = x.cat;
  openCSheet(`
    <h2>${esc(title || (tx ? 'Modifica movimento' : 'Nuovo movimento'))}</h2>
    <div class="seg" id="tx-type"><button type="button" data-t="out" class="${type === 'out' ? 'on' : ''}">Uscita</button><button type="button" data-t="in" class="${type === 'in' ? 'on' : ''}">Entrata</button></div>
    <input name="amount" class="amount-input" inputmode="decimal" placeholder="0,00 €" value="${x.amount !== '' && x.amount != null ? String(x.amount).replace('.', ',') : ''}" aria-label="Importo" required>
    <div class="fieldset-title" style="margin-top:12px">Categoria</div>
    <div class="cat-grid" id="tx-cats"></div>
    <label>Data<input name="date" type="date" value="${esc(x.date)}" required></label>
    <label>Nota<input name="note" value="${esc(x.note || '')}" placeholder="Es. Esselunga, pieno di benzina…"></label>
    ${sheetButtons(!!tx)}`, {
    init(form) {
      const renderCats = () => {
        const cats = allCats().filter((c) => c.type === type);
        if (!cats.some((c) => c.id === catId)) catId = type === 'in' ? 'stipendio' : 'altro';
        form.querySelector('#tx-cats').innerHTML = cats.map((c) => `<button type="button" class="cat-btn ${c.id === catId ? 'on' : ''}" data-c="${c.id}"><span>${c.e}</span>${esc(c.name)}</button>`).join('');
      };
      renderCats(); form.querySelector('.cat-btn.on')?.scrollIntoView({ block: 'nearest' });
      form.querySelector('#tx-type').addEventListener('click', (e) => {
        const b = e.target.closest('[data-t]'); if (!b) return;
        type = b.dataset.t; form.querySelectorAll('#tx-type button').forEach((y) => y.classList.toggle('on', y === b)); renderCats();
      });
      form.querySelector('#tx-cats').addEventListener('click', (e) => { const b = e.target.closest('[data-c]'); if (b) { catId = b.dataset.c; renderCats(); } });
      if (!tx && !x.amount) setTimeout(() => form.elements.amount.focus(), 80);
    },
    submit(form) {
      const amount = parseAmount(form.elements.amount.value);
      if (!(amount > 0)) { toast('Inserisci un importo valido'); return false; }
      const data = { type, amount, cat: catId, date: form.elements.date.value || todayISO(), note: form.elements.note.value.trim() };
      if (tx) { const was = tx.cat; Object.assign(tx, data); if (was !== tx.cat) bankRecat(tx); }
      else casa.tx.push({ id: newId(), created: Date.now(), ...data, ...(preset.recId ? { recId: preset.recId } : {}), ...(preset.src ? { src: preset.src } : {}) });
      casaSave('tx');
      budgetToast(data);
      preset.onSaved?.(data);
    },
    actions: { del() { if (confirm('Eliminare questo movimento?')) { casa.tx = casa.tx.filter((t) => t !== tx); casaSave('tx'); closeSheet(); toast('Movimento eliminato'); } } },
  });
}

function openRecForm(rec, preset = {}) {
  const r = rec || { name: '', amount: '', cat: 'casa', freq: 1, next: todayISO(), remind: 3, ...preset };
  const outCats = Object.fromEntries(allCats().filter((c) => c.type === 'out').map((c) => [c.id, `${c.e} ${c.name}`]));
  openCSheet(`
    <h2>${rec ? 'Modifica spesa ricorrente' : 'Nuova spesa ricorrente'}</h2>
    <label>Nome<input name="name" value="${esc(r.name)}" placeholder="Es. Bolletta luce, affitto, Netflix" required></label>
    <div class="row">
      <label class="grow">Importo indicativo<input name="amount" inputmode="decimal" value="${r.amount !== '' ? String(r.amount).replace('.', ',') : ''}" placeholder="0,00" required></label>
      <label class="grow">Frequenza<select name="freq">${options(FREQ_LABEL, r.freq)}</select></label>
    </div>
    <label>Categoria<select name="cat">${options(outCats, r.cat)}</select></label>
    <div class="row">
      <label class="grow">Prossima scadenza<input name="next" type="date" value="${esc(r.next)}" required></label>
      <label class="grow">Avvisami<select name="remind">${options(LEAD_LABEL, r.remind ?? 3)}</select></label>
    </div>
    ${sheetButtons(!!rec)}`, {
    submit(form) {
      const amount = parseAmount(form.elements.amount.value);
      if (!(amount > 0)) { toast('Inserisci un importo valido'); return false; }
      const data = { name: form.elements.name.value.trim(), amount, cat: form.elements.cat.value, freq: +form.elements.freq.value, next: form.elements.next.value, remind: +form.elements.remind.value };
      if (rec) Object.assign(rec, data); else casa.rec.push({ id: newId(), ...data });
      casaSave('rec'); toast('✅ Spesa ricorrente salvata');
    },
    actions: { del() { if (confirm(`Eliminare "${rec.name}"? I pagamenti già registrati restano.`)) { casa.rec = casa.rec.filter((x) => x !== rec); casaSave('rec'); closeSheet(); } } },
  });
}
function payRec(rec) {
  openTxForm(null, {
    type: 'out', amount: rec.amount, cat: rec.cat, note: rec.name, date: todayISO(), recId: rec.id,
    onSaved() {
      rec.next = addMonthsISO(rec.next, rec.freq || 1);
      while (diffDays(rec.next) < -31) rec.next = addMonthsISO(rec.next, rec.freq || 1); // recupera scadenze molto vecchie
      casaSave('rec');
      setTimeout(() => toast(`✅ Pagata. Prossima scadenza: ${shortDate(rec.next)}`, 3500), 50);
    },
  }, `Pagamento: ${rec.name}`);
}

/* =====================================================================
   PROMEMORIA
   ===================================================================== */
function nextRepeat(date, repeat) {
  if (repeat === 'day') return addDaysISO(date, 1);
  if (repeat === 'week') return addDaysISO(date, 7);
  if (repeat === 'month') return addMonthsISO(date, 1);
  if (repeat === 'month6') return addMonthsISO(date, 6);
  if (repeat === 'year') return addMonthsISO(date, 12);
  if (repeat === 'year2') return addMonthsISO(date, 24);
  return null;
}
function remRow(r) {
  const d = diffDays(r.date);
  const late = !r.done && d < 0;
  const when = (late ? `in ritardo di ${-d} ${-d === 1 ? 'giorno' : 'giorni'} · ` : '') + shortDate(r.date) + (r.time ? ' · ' + r.time : '');
  return `<div class="rem ${late ? 'late' : ''} ${r.done ? 'done' : ''}">
    <button class="chk ${r.done ? 'on' : ''}" data-rem-done="${r.id}" aria-label="${r.done ? 'Segna da fare' : 'Fatto'}">${r.done ? '✓' : ''}</button>
    <span>${r.kind === 'appt' ? '📅' : '✅'}</span>
    <div class="txt" data-edit-rem="${r.id}"><div class="t1">${esc(r.title)}</div>
      <div class="t2">${esc(when)}${r.place ? ' · 📍 ' + esc(r.place) : ''}${r.repeat && r.repeat !== 'none' ? ' · 🔁 ' + REPEAT_LABEL[r.repeat] : ''}</div></div>
  </div>`;
}
function toggleRem(id) {
  const r = casa.rem.find((x) => x.id === id); if (!r) return;
  if (r.done) { r.done = false; r.doneAt = null; casaSave('rem'); return; }
  const next = nextRepeat(r.date, r.repeat);
  if (next) {
    let n = next; while (diffDays(n) < 0) n = nextRepeat(n, r.repeat);
    r.date = n; casaSave('rem'); toast(`✅ Fatto. Prossima volta: ${shortDate(n)}`);
  } else { r.done = true; r.doneAt = Date.now(); casaSave('rem'); toast('✅ Fatto'); }
}
function renderRem() {
  const open = casa.rem.filter((r) => !r.done).sort(byDateTime);
  const groups = [
    ['⚠️ In ritardo', (r) => diffDays(r.date) < 0],
    ['Oggi', (r) => diffDays(r.date) === 0],
    ['Domani', (r) => diffDays(r.date) === 1],
    ['Prossimi 7 giorni', (r) => diffDays(r.date) > 1 && diffDays(r.date) <= 7],
    ['Più avanti', (r) => diffDays(r.date) > 7],
  ];
  $('#rem-list').innerHTML = open.length ? groups.map(([t, f]) => {
    const items = open.filter(f);
    return items.length ? `<div class="group-title">${t}</div>${items.map(remRow).join('')}` : '';
  }).join('') : `<div class="empty"><div class="big-emoji">⏰</div><p>Nessun promemoria.<br>Tocca + oppure scrivi nella schermata Oggi, es. "dentista giovedì alle 15".</p></div>`;
  const done = casa.rem.filter((r) => r.done).sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0)).slice(0, 30);
  $('#rem-done-box').hidden = !done.length;
  $('#rem-done').innerHTML = done.map(remRow).join('');
}
function openRemForm(rem, preset = {}) {
  const r = rem || { title: '', kind: 'appt', date: todayISO(), time: '', place: '', note: '', repeat: 'none', lead: 1, ...preset };
  let kind = r.kind;
  openCSheet(`
    <h2>${rem ? 'Modifica promemoria' : 'Nuovo promemoria'}</h2>
    <div class="seg" id="rem-kind"><button type="button" data-k="appt" class="${kind === 'appt' ? 'on' : ''}">📅 Appuntamento</button><button type="button" data-k="task" class="${kind === 'task' ? 'on' : ''}">✅ Attività</button></div>
    <label>Cosa<input name="title" value="${esc(r.title)}" placeholder="Es. Dentista, rinnovare carta d'identità" required></label>
    <div class="row">
      <label class="grow"><span id="rem-date-lab">${kind === 'appt' ? 'Data' : 'Entro il'}</span><input name="date" type="date" value="${esc(r.date)}" required></label>
      <label style="width:118px" id="rem-time-box" ${kind === 'appt' ? '' : 'hidden'}>Ora<input name="time" type="time" value="${esc(r.time || '')}"></label>
    </div>
    <label>Luogo / note<input name="place" value="${esc(r.place || '')}" placeholder="Facoltativo"></label>
    <div class="row">
      <label class="grow">Ripeti<select name="repeat">${options(REPEAT_LABEL, r.repeat || 'none')}</select></label>
      <label class="grow">Avvisami<select name="lead">${options(LEAD_LABEL, r.lead ?? 1)}</select></label>
    </div>
    <p class="muted small">L'avviso compare nella schermata Oggi e con il numerino rosso su 🏠 Casa. Per una notifica anche ad app chiusa, aggiungilo al calendario del telefono.</p>
    <button type="button" class="btn secondary full" data-action="cal" style="margin-bottom:10px">📅 Aggiungi al calendario del telefono</button>
    ${sheetButtons(!!rem)}`, {
    init(form) {
      form.querySelector('#rem-kind').addEventListener('click', (e) => {
        const b = e.target.closest('[data-k]'); if (!b) return;
        kind = b.dataset.k; form.querySelectorAll('#rem-kind button').forEach((y) => y.classList.toggle('on', y === b));
        form.querySelector('#rem-time-box').hidden = kind !== 'appt';
        form.querySelector('#rem-date-lab').textContent = kind === 'appt' ? 'Data' : 'Entro il';
      });
      if (!rem && !r.title) setTimeout(() => form.elements.title.focus(), 80);
    },
    submit(form) {
      const data = {
        title: form.elements.title.value.trim(), kind, date: form.elements.date.value || todayISO(),
        time: kind === 'appt' ? form.elements.time.value : '', place: form.elements.place.value.trim(),
        repeat: form.elements.repeat.value, lead: +form.elements.lead.value,
      };
      if (!data.title) return false;
      if (rem) Object.assign(rem, data); else casa.rem.push({ id: newId(), done: false, created: Date.now(), ...data });
      casaSave('rem'); toast('✅ Promemoria salvato');
    },
    actions: {
      del() { if (confirm('Eliminare questo promemoria?')) { casa.rem = casa.rem.filter((x) => x !== rem); casaSave('rem'); closeSheet(); } },
      // usa i valori scritti nel modulo, anche se non ancora salvati
      cal() {
        const f = $('#csheet-form');
        const ev = { title: f.elements.title.value.trim(), kind, date: f.elements.date.value, time: kind === 'appt' ? f.elements.time.value : '', place: f.elements.place.value.trim(), repeat: f.elements.repeat.value, lead: +f.elements.lead.value };
        if (!ev.title || !ev.date) { toast('Scrivi prima cosa e quando'); return; }
        addToCalendar(ev);
      },
    },
  });
}

/* =====================================================================
   OGGI
   ===================================================================== */
function renderToday() {
  const open = casa.rem.filter((r) => !r.done).sort(byDateTime);
  const late = open.filter((r) => diffDays(r.date) < 0);
  const tod = open.filter((r) => diffDays(r.date) === 0);
  const soon = open.filter((r) => { const d = diffDays(r.date); return d > 0 && d <= Math.max(7, r.lead || 0); });
  const recDue = casa.rec.filter((r) => diffDays(r.next) <= (r.remind ?? 3)).sort((a, b) => a.next.localeCompare(b.next));
  const m = todayISO().slice(0, 7);
  const inMonth = casa.tx.filter((x) => monthKey(x.date) === m);
  const alerts = Object.keys(casa.budget).map((id) => ({ id, ...budgetMessage(id, m) })).filter((b) => b.limit && b.pct >= 80).sort((a, b) => b.pct - a.pct);

  let html = '';
  if (late.length) html += `<div class="group-title">⚠️ In ritardo</div>${late.map(remRow).join('')}`;
  html += `<div class="group-title">Oggi · ${new Date().toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' })}</div>`;
  html += tod.length ? tod.map(remRow).join('') : '<p class="muted" style="margin:0 4px 8px">Niente in programma per oggi. 🙂</p>';
  if (recDue.length) html += `<div class="group-title">🔁 Pagamenti in scadenza</div><div class="card" style="padding:4px 14px">${recDue.map(recRow).join('')}</div>`;
  if (soon.length) {
    html += `<div class="group-title">Prossimi giorni</div>${soon.slice(0, 8).map(remRow).join('')}`;
    if (soon.length > 8) html += `<button class="btn secondary full" data-goto="view-rem">Vedi tutti i promemoria</button>`;
  }
  html += `<div class="group-title">💶 ${esc(monthLabel(m))}</div><div class="summary money">${statCards(sum(inMonth.filter((x) => x.type === 'in')), sum(inMonth.filter((x) => x.type === 'out')))}</div>`;
  html += alerts.map((b) => `<div class="alert ${b.pct >= 100 ? 'bad' : 'warn'}">${b.pct >= 100 ? '⛔' : '⚠️'} <span><b>${esc(cat(b.id).name)}</b>: ${b.pct >= 100 ? `budget superato di ${eur(b.spent - b.limit)}` : `${Math.round(b.pct)}% del budget usato`} (${eur(b.spent)} su ${eur(b.limit)})</span></div>`).join('');
  html += `<div class="row wrap" style="margin-top:6px"><button class="btn secondary" data-new="tx">➕ Spesa</button><button class="btn secondary" data-new="rem">➕ Promemoria</button><button class="btn secondary" data-new="rec">➕ Bolletta / ricorrente</button></div>`;
  $('#today-body').innerHTML = html;
}

/* =====================================================================
   RIEPILOGO: grafici e budget
   ===================================================================== */
let statsMonth = todayISO().slice(0, 7);
function renderStats() {
  $('#stats-month').textContent = monthLabel(statsMonth);
  const m = casa.tx.filter((x) => monthKey(x.date) === statsMonth);
  const out = m.filter((x) => x.type === 'out');
  $('#stats-summary').innerHTML = statCards(sum(m.filter((x) => x.type === 'in')), sum(out));

  // Uscite per categoria: barre orizzontali ordinate, etichette dirette (una sola serie)
  const byCat = {};
  out.forEach((x) => { byCat[x.cat] = (byCat[x.cat] || 0) + x.amount; });
  const rows = Object.entries(byCat).sort((a, b) => b[1] - a[1]);
  const tot = sum(out), max = rows[0]?.[1] || 1;
  $('#stats-cats').innerHTML = rows.length ? rows.map(([id, v]) => {
    const pct = Math.round(v / tot * 100);
    return `<div class="hbar" data-tip="${esc(cat(id).name)}: ${eur(v)} · ${pct}%"><span class="lab">${cat(id).e} ${esc(cat(id).name)}</span><span class="val">${eur(v)}<small>${pct}%</small></span><div class="track"><div class="bar" style="width:${Math.max(1, v / max * 100)}%"></div></div></div>`;
  }).join('') : '<p class="muted">Nessuna uscita in questo mese.</p>';

  renderForecast();
  renderMonthBars();
  renderBudget();
  renderCatList();
}

// Barre raggruppate entrate/uscite degli ultimi 6 mesi (un solo asse, legenda, tooltip, tabella)
function renderMonthBars() {
  const months = Array.from({ length: 6 }, (_, i) => shiftMonth(statsMonth, i - 5));
  const data = months.map((k) => {
    const t = casa.tx.filter((x) => monthKey(x.date) === k);
    return { k, inc: sum(t.filter((x) => x.type === 'in')), out: sum(t.filter((x) => x.type === 'out')) };
  });
  const maxV = Math.max(...data.map((d) => Math.max(d.inc, d.out)));
  if (!maxV) { $('#stats-bars').innerHTML = '<p class="muted">Ancora nessun movimento negli ultimi 6 mesi.</p>'; return; }
  const step = niceStep(maxV / 3), top = Math.ceil(maxV / step) * step;
  const W = 340, H = 180, L = 34, B = 22, T = 8, plotH = H - B - T, colW = (W - L) / 6, bw = Math.min(16, colW / 2 - 6);
  const y = (v) => T + plotH - v / top * plotH;
  const bar = (x, v, cls) => { if (v <= 0) return ''; const h = Math.max(2, v / top * plotH), r = Math.min(4, h, bw / 2), y0 = T + plotH; return `<path d="M${x},${y0} V${y0 - h + r} Q${x},${y0 - h} ${x + r},${y0 - h} H${x + bw - r} Q${x + bw},${y0 - h} ${x + bw},${y0 - h + r} V${y0} Z" fill="var(${cls})"/>`; };
  let svg = '';
  for (let v = 0; v <= top + 1e-9; v += step) svg += `<line x1="${L}" x2="${W}" y1="${y(v)}" y2="${y(v)}" stroke="var(--grid)" stroke-width="1"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${eurShort(v)}</text>`;
  data.forEach((d, i) => {
    const cx = L + colW * i + colW / 2;
    svg += bar(cx - bw - 1, d.inc, '--series-1') + bar(cx + 1, d.out, '--series-2');
    const lab = parseD(d.k + '-01').toLocaleDateString('it-IT', { month: 'short' });
    svg += `<text x="${cx}" y="${H - 6}" text-anchor="middle" ${d.k === statsMonth ? 'style="font-weight:700"' : ''}>${lab}</text>`;
    svg += `<rect x="${L + colW * i}" y="${T}" width="${colW}" height="${plotH}" fill="transparent" data-tip="${esc(monthLabel(d.k))} · entrate ${eur(d.inc)} · uscite ${eur(d.out)}"/>`;
  });
  $('#stats-bars').innerHTML = `
    <div class="legend"><span><i style="background:var(--series-1)"></i>Entrate</span><span><i style="background:var(--series-2)"></i>Uscite</span></div>
    <svg class="chart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Entrate e uscite degli ultimi 6 mesi">${svg}</svg>
    <details class="table-toggle"><summary>Mostra come tabella</summary>
      <table class="mini-table"><tr><th>Mese</th><th>Entrate</th><th>Uscite</th><th>Saldo</th></tr>
      ${data.map((d) => `<tr><td>${esc(monthLabel(d.k))}</td><td>${eur(d.inc)}</td><td>${eur(d.out)}</td><td>${eur(d.inc - d.out)}</td></tr>`).join('')}</table>
    </details>`;
}
function niceStep(raw) {
  const p = Math.pow(10, Math.floor(Math.log10(raw || 1))), n = raw / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}

function renderBudget() {
  const ids = Object.keys(casa.budget).filter((id) => casa.budget[id] > 0);
  $('#stats-budget').innerHTML = ids.length ? ids.map((id) => {
    const b = budgetMessage(id, statsMonth), c = cat(id);
    const cls = b.pct >= 100 ? 'bad' : b.pct >= 80 ? 'warn' : '';
    const note = b.pct >= 100 ? `⛔ Superato di ${eur(b.spent - b.limit)}` : b.pct >= 80 ? `⚠️ ${Math.round(b.pct)}% usato · restano ${eur(b.limit - b.spent)}` : `Restano ${eur(b.limit - b.spent)}`;
    return `<div class="bud ${cls}"><div class="top"><span>${c.e} ${esc(c.name)}</span><span><b>${eur(b.spent)}</b> / ${eur(b.limit)}</span></div>
      <div class="track"><div class="fill" style="width:${Math.min(100, b.pct)}%"></div></div><div class="note">${note}</div></div>`;
  }).join('') : '<p class="muted small">Nessun budget impostato. Tocca "Modifica" per darti un tetto mensile per categoria.</p>';
}
function openBudgetForm() {
  const outCats = allCats().filter((c) => c.type === 'out');
  openCSheet(`
    <h2>🎯 Budget mensile</h2>
    <p class="muted small">Un tetto di spesa al mese per categoria. Lascia vuoto per nessun limite.</p>
    ${outCats.map((c) => `<div class="row" style="margin-top:6px;align-items:center"><span class="grow">${c.e} ${esc(c.name)}</span><input name="b_${c.id}" inputmode="decimal" placeholder="—" style="width:110px;margin:0;text-align:right" value="${casa.budget[c.id] ? String(casa.budget[c.id]).replace('.', ',') : ''}"></div>`).join('')}
    <div style="height:12px"></div>${sheetButtons(false)}`, {
    submit(form) {
      const b = {};
      outCats.forEach((c) => { const v = parseAmount(form.elements['b_' + c.id].value); if (v > 0) b[c.id] = v; });
      casa.budget = b; casaSave('budget'); toast('✅ Budget salvato');
    },
  });
}

function renderCatList() {
  $('#cat-list').innerHTML = allCats().map((c) => {
    const custom = casa.cats.some((x) => x.id === c.id);
    return `<div class="cat-row"><span style="font-size:1.2rem">${c.e}</span><span class="grow">${esc(c.name)}</span><span class="muted small" style="margin:0">${c.type === 'in' ? 'entrata' : 'uscita'}</span>${custom ? `<button data-cat-del="${c.id}" aria-label="Elimina categoria">🗑</button>` : ''}</div>`;
  }).join('');
}
function openCatForm() {
  let type = 'out';
  openCSheet(`
    <h2>🏷️ Nuova categoria</h2>
    <div class="seg" id="cat-type"><button type="button" data-t="out" class="on">Uscita</button><button type="button" data-t="in">Entrata</button></div>
    <div class="row"><label style="width:80px">Emoji<input name="e" maxlength="4" value="🏷️" style="text-align:center"></label><label class="grow">Nome<input name="name" placeholder="Es. Animali, Figli, Palestra" required></label></div>
    ${sheetButtons(false, 'Crea')}`, {
    init(form) {
      form.querySelector('#cat-type').addEventListener('click', (e) => {
        const b = e.target.closest('[data-t]'); if (!b) return;
        type = b.dataset.t; form.querySelectorAll('#cat-type button').forEach((y) => y.classList.toggle('on', y === b));
      });
    },
    submit(form) {
      const name = form.elements.name.value.trim(); if (!name) return false;
      casa.cats.push({ id: 'c_' + newId().replace(/-/g, '').slice(0, 10), name, e: form.elements.e.value.trim() || '🏷️', type });
      casaSave('cats'); toast('✅ Categoria creata');
    },
  });
}
function deleteCat(id) {
  const c = cat(id), used = casa.tx.filter((x) => x.cat === id).length;
  if (!confirm(`Eliminare la categoria "${c.name}"?${used ? `\n${used} movimenti passeranno in "${c.type === 'in' ? 'Altre entrate' : 'Altro'}".` : ''}`)) return;
  const fallback = c.type === 'in' ? 'entrate' : 'altro';
  casa.tx.forEach((x) => { if (x.cat === id) x.cat = fallback; });
  casa.rec.forEach((x) => { if (x.cat === id) x.cat = fallback; });
  delete casa.budget[id];
  casa.cats = casa.cats.filter((x) => x.id !== id);
  store.set('casa.tx', casa.tx); store.set('casa.rec', casa.rec); store.set('casa.budget', casa.budget); casaSave('cats');
}

/* ---------- Tooltip dei grafici (mouse e tocco) ---------- */
let tipTimer;
function showTip(el, x, y) {
  const tip = $('#chart-tip'); tip.textContent = el.dataset.tip; tip.hidden = false;
  tip.style.left = Math.min(window.innerWidth - 90, Math.max(90, x)) + 'px'; tip.style.top = y + 'px';
}
$('#view-stats').addEventListener('pointermove', (e) => {
  const el = e.target.closest('[data-tip]');
  if (!el) { if (e.pointerType === 'mouse') $('#chart-tip').hidden = true; return; }
  showTip(el, e.clientX, e.clientY);
  if (e.pointerType !== 'mouse') { clearTimeout(tipTimer); tipTimer = setTimeout(() => { $('#chart-tip').hidden = true; }, 2200); }
});
$('#view-stats').addEventListener('pointerdown', (e) => { const el = e.target.closest('[data-tip]'); if (el) { showTip(el, e.clientX, e.clientY); clearTimeout(tipTimer); tipTimer = setTimeout(() => { $('#chart-tip').hidden = true; }, 2200); } });
$('#view-stats').addEventListener('pointerleave', () => { $('#chart-tip').hidden = true; });
window.addEventListener('scroll', () => { $('#chart-tip').hidden = true; }, { passive: true });

/* =====================================================================
   TESTO LIBERO (Gemini)
   ===================================================================== */
const NL_SCHEMA = {
  type: 'OBJECT',
  properties: {
    elementi: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          tipo: { type: 'STRING', enum: ['promemoria', 'movimento', 'ricorrente'] },
          titolo: { type: 'STRING' },
          data: { type: 'STRING', nullable: true },
          ora: { type: 'STRING', nullable: true },
          luogo: { type: 'STRING', nullable: true },
          tipo_promemoria: { type: 'STRING', enum: ['appuntamento', 'attivita'], nullable: true },
          ripetizione: { type: 'STRING', enum: ['nessuna', 'giorno', 'settimana', 'mese', 'anno'], nullable: true },
          anticipo_giorni: { type: 'INTEGER', nullable: true },
          importo: { type: 'NUMBER', nullable: true },
          verso: { type: 'STRING', enum: ['uscita', 'entrata'], nullable: true },
          categoria_id: { type: 'STRING', nullable: true },
          frequenza_mesi: { type: 'INTEGER', nullable: true },
        },
        required: ['tipo', 'titolo'],
      },
    },
    non_capito: { type: 'STRING', nullable: true },
  },
  required: ['elementi'],
};
function nlSystem() {
  const now = new Date();
  return `Sei l'assistente di un'app italiana per promemoria e spese di casa. Trasforma il testo dell'utente in uno o più elementi.
Oggi è ${now.toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} (${isoDate(now)}), ore ${now.toTimeString().slice(0, 5)}.
Tipi:
- "promemoria": appuntamenti o cose da fare. "tipo_promemoria" = "appuntamento" se c'è un'ora o un incontro, altrimenti "attivita". "data" AAAA-MM-GG, "ora" HH:MM (null se assente), "luogo" se indicato, "ripetizione" (nessuna se non detto), "anticipo_giorni" tra 0, 1, 3, 7 (default 1; 7 per scadenze importanti come documenti o revisioni).
- "movimento": una spesa o un'entrata già avvenuta. "importo" in euro, "verso" uscita/entrata, "data" (default oggi), "categoria_id" dall'elenco, "titolo" = descrizione breve (es. "Benzina").
- "ricorrente": spesa che si ripete (bollette, affitto, abbonamenti). "titolo" = nome, "importo", "categoria_id", "frequenza_mesi" tra 1, 2, 3, 6, 12, "data" = prossima scadenza.
Regole per le date: "giovedì" = il prossimo giovedì (oggi escluso se già passato l'orario); "domani", "dopodomani", "tra una settimana", "il 20" = il prossimo giorno 20. Mai date passate per i promemoria.
Categorie (id: nome, tipo):
${allCats().map((c) => `${c.id}: ${c.name} (${c.type === 'in' ? 'entrata' : 'uscita'})`).join('\n')}
Se il testo non contiene nulla di utile, restituisci elementi vuoto e spiega brevemente in "non_capito".`;
}
const REPEAT_MAP = { nessuna: 'none', giorno: 'day', settimana: 'week', mese: 'month', anno: 'year' };
function nlToPreset(el) {
  const catOk = (id, type) => (allCats().some((c) => c.id === id && c.type === type) ? id : null);
  if (el.tipo === 'movimento') {
    const type = el.verso === 'entrata' ? 'in' : 'out';
    return { kind: 'tx', preset: { type, amount: el.importo || '', cat: catOk(el.categoria_id, type) || (type === 'in' ? 'entrate' : 'altro'), date: isISO(el.data) ? el.data : todayISO(), note: el.titolo } };
  }
  if (el.tipo === 'ricorrente') {
    return { kind: 'rec', preset: { name: el.titolo, amount: el.importo || '', cat: catOk(el.categoria_id, 'out') || 'casa', freq: [1, 2, 3, 6, 12].includes(el.frequenza_mesi) ? el.frequenza_mesi : 1, next: isISO(el.data) ? el.data : todayISO(), remind: 3 } };
  }
  return { kind: 'rem', preset: {
    title: el.titolo, kind: el.tipo_promemoria === 'attivita' ? 'task' : 'appt', date: isISO(el.data) ? el.data : todayISO(),
    time: /^\d{2}:\d{2}$/.test(el.ora || '') ? el.ora : '', place: el.luogo || '', repeat: REPEAT_MAP[el.ripetizione] || 'none',
    lead: [0, 1, 3, 7, 30].includes(el.anticipo_giorni) ? el.anticipo_giorni : 1,
  } };
}
function describePreset({ kind, preset: p }) {
  if (kind === 'tx') return `${p.type === 'in' ? '💰' : '💶'} ${p.note}: ${p.amount ? eur(p.amount) : '?'} (${cat(p.cat).name}, ${dayLabel(p.date)})`;
  if (kind === 'rec') return `🔁 ${p.name}: ${p.amount ? eur(p.amount) : '?'} ${FREQ_LABEL[p.freq]}, prossima ${shortDate(p.next)}`;
  return `${p.kind === 'appt' ? '📅' : '✅'} ${p.title}: ${shortDate(p.date)}${p.time ? ' ' + p.time : ''}`;
}
function saveFromPreset({ kind, preset: p }) {
  if (kind === 'tx') { if (!(p.amount > 0)) return false; casa.tx.push({ id: newId(), created: Date.now(), ...p }); store.set('casa.tx', casa.tx); }
  else if (kind === 'rec') { if (!(p.amount > 0)) return false; casa.rec.push({ id: newId(), ...p }); store.set('casa.rec', casa.rec); }
  else { casa.rem.push({ id: newId(), done: false, created: Date.now(), ...p }); store.set('casa.rem', casa.rem); }
  return true;
}
$('#nl-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = $('#nl-input').value.trim(), status = $('#nl-status');
  if (!text) return;
  if (!requireKey(status)) return;
  $('#nl-btn').disabled = true; status.textContent = '✨ Interpreto…';
  try {
    const res = await geminiJson({ system: nlSystem(), parts: [{ text }], schema: NL_SCHEMA, temperature: 0.1 });
    const items = (res.elementi || []).filter((x) => x.titolo).map(nlToPreset);
    if (!items.length) { status.textContent = res.non_capito || 'Non ho capito: prova a scrivere es. "dentista giovedì alle 15" o "benzina 50 euro".'; return; }
    status.textContent = '';
    if (items.length === 1) {
      const it = items[0];
      const after = () => { $('#nl-input').value = ''; };
      if (it.kind === 'tx') openTxForm(null, { ...it.preset, onSaved: after }, 'Controlla e salva');
      else if (it.kind === 'rec') { openRecForm(null, it.preset); }
      else openRemForm(null, it.preset);
      // per promemoria e ricorrenti il testo si svuota al salvataggio
      if (it.kind !== 'tx') csheet.afterSave = after;
      return;
    }
    if (!confirm(`Ho capito ${items.length} elementi:\n\n${items.map(describePreset).join('\n')}\n\nLi aggiungo?`)) return;
    const ok = items.filter(saveFromPreset).length;
    casaRefresh(); $('#nl-input').value = '';
    toast(`✅ ${ok} ${ok === 1 ? 'elemento aggiunto' : 'elementi aggiunti'}${ok < items.length ? ` (${items.length - ok} senza importo, saltati)` : ''}`, 3500);
  } catch (err) {
    status.textContent = geminiErrorText(err);
  } finally {
    $('#nl-btn').disabled = false;
  }
});
// svuota il testo libero quando si salva un promemoria/ricorrente creato da lì
$('#csheet-form').addEventListener('submit', () => { const f = csheet?.afterSave; if (f) setTimeout(f, 0); }, true);

/* ---------- Scontrino della dispensa → spesa (chiamata da app.js) ---------- */
function casaOfferReceiptExpense(res) {
  openTxForm(null, {
    type: 'out', amount: Math.round(res.totale * 100) / 100, cat: 'alimentari',
    date: isISO(res.data) && diffDays(res.data) <= 0 ? res.data : todayISO(),
    note: res.negozio ? `Spesa ${res.negozio}` : 'Spesa alimentare', src: 'scontrino',
  }, '🧾 Registrare lo scontrino come spesa?');
}

/* ---------- Backup (chiamate da app.js) ---------- */
function casaExport() { return { tx: casa.tx, rec: casa.rec, rem: casa.rem, budget: casa.budget, cats: casa.cats, rules: bankRules }; }
function casaImport(d) {
  for (const k of ['tx', 'rec', 'rem', 'cats']) if (Array.isArray(d[k])) { casa[k] = d[k].filter((x) => x && x.id); store.set('casa.' + k, casa[k]); }
  if (d.budget && typeof d.budget === 'object') { casa.budget = d.budget; store.set('casa.budget', casa.budget); }
  if (d.rules && typeof d.rules === 'object') { bankRules = d.rules; store.set('casa.rules', bankRules); }
  casaRefresh();
}

/* ---------- Click nelle schermate Casa ---------- */
document.querySelector('main').addEventListener('click', (e) => {
  const t = e.target.closest('[data-rem-done],[data-edit-rem],[data-pay],[data-edit-rec],[data-edit-tx],[data-mcat],[data-mnav],[data-snav],[data-goto],[data-new],[data-cat-del]');
  if (!t) return;
  const d = t.dataset;
  if (d.remDone) toggleRem(d.remDone);
  else if (d.editRem) openRemForm(casa.rem.find((x) => x.id === d.editRem));
  else if (d.pay) payRec(casa.rec.find((x) => x.id === d.pay));
  else if (d.editRec) openRecForm(casa.rec.find((x) => x.id === d.editRec));
  else if (d.editTx) openTxForm(casa.tx.find((x) => x.id === d.editTx));
  else if (d.mcat) { moneyCat = d.mcat; renderMoney(); }
  else if (d.mnav) { moneyMonth = shiftMonth(moneyMonth, +d.mnav); moneyCat = 'all'; renderMoney(); }
  else if (d.snav) { statsMonth = shiftMonth(statsMonth, +d.snav); renderStats(); }
  else if (d.goto) showView(d.goto);
  else if (d.new === 'tx') openTxForm();
  else if (d.new === 'rem') openRemForm();
  else if (d.new === 'rec') openRecForm();
  else if (d.catDel) deleteCat(d.catDel);
});
$('#fab-money').addEventListener('click', () => openTxForm());
$('#fab-rem').addEventListener('click', () => openRemForm());
$('#btn-add-rec').addEventListener('click', () => openRecForm());
$('#btn-budget').addEventListener('click', openBudgetForm);
$('#btn-cat-add').addEventListener('click', openCatForm);
$('#money-search').addEventListener('input', renderMoney);
// quando si torna sull'app (es. il giorno dopo) aggiorna date e avvisi
document.addEventListener('visibilitychange', () => { if (!document.hidden) casaRefresh(); });

/* =====================================================================
   FOTO DI SCONTRINI E BOLLETTE (Gemini)
   ===================================================================== */
const DOC_SCHEMA = {
  type: 'OBJECT',
  properties: {
    tipo: { type: 'STRING', enum: ['scontrino', 'bolletta', 'altro'] },
    fornitore: { type: 'STRING', nullable: true },
    descrizione: { type: 'STRING' },
    importo: { type: 'NUMBER', nullable: true },
    data: { type: 'STRING', nullable: true },
    scadenza: { type: 'STRING', nullable: true },
    periodicita_mesi: { type: 'INTEGER', nullable: true },
    categoria_id: { type: 'STRING' },
    leggibile: { type: 'BOOLEAN' },
  },
  required: ['tipo', 'descrizione', 'categoria_id', 'leggibile'],
};
function docSystem() {
  return `Leggi la foto di uno scontrino, una ricevuta, una fattura o una bolletta italiana. Oggi è ${todayISO()}.
- "tipo": "bolletta" per luce, gas, acqua, telefono/internet, rifiuti, condominio o simili da pagare entro una scadenza; "scontrino" per acquisti già pagati; altrimenti "altro".
- "importo": il TOTALE da pagare o pagato, in euro (non l'IVA né i parziali).
- "data": data del documento AAAA-MM-GG. "scadenza": per le bollette la data di scadenza del pagamento.
- "periodicita_mesi": per le bollette ogni quanti mesi arriva (1, 2, 3, 6 o 12), se si capisce dal periodo fatturato.
- "fornitore": negozio o azienda. "descrizione": breve, es. "Benzina Eni", "Bolletta luce Enel", "Farmacia".
- "categoria_id" scegli da: ${allCats().filter((c) => c.type === 'out').map((c) => `${c.id} (${c.name})`).join(', ')}.
- "leggibile": false se la foto non è un documento di spesa o non si legge il totale.`;
}
document.addEventListener('click', (e) => { if (e.target.closest('[data-casa-photo]')) { const f = $('#casa-photo-file'); f.value = ''; f.click(); } });
$('#casa-photo-file').addEventListener('change', async (e) => {
  const file = e.target.files[0]; if (!file) return;
  const status = $('#nl-status');
  if (!requireKey(status)) { showView('view-today'); return; }
  toast('📸 Leggo il documento…', 6000);
  try {
    const img = await imageToBase64(file, 1800, 0.82);
    const r = await geminiJson({ system: docSystem(), parts: [{ inlineData: { mimeType: 'image/jpeg', data: img } }, { text: 'Leggi questo documento.' }], schema: DOC_SCHEMA, temperature: 0.1 });
    $('#toast').hidden = true;
    if (!r.leggibile || !(r.importo > 0)) { toast('Non riesco a leggere il totale: prova una foto più dritta e illuminata, o inseriscilo a mano.', 4500); return; }
    const catId = allCats().some((c) => c.id === r.categoria_id && c.type === 'out') ? r.categoria_id : 'altro';
    const amount = Math.round(r.importo * 100) / 100;
    const note = r.descrizione || r.fornitore || '';
    if (r.tipo === 'bolletta') { openBillChoice({ amount, catId, note, date: isISO(r.data) ? r.data : todayISO(), due: isISO(r.scadenza) ? r.scadenza : null, freq: [1, 2, 3, 6, 12].includes(r.periodicita_mesi) ? r.periodicita_mesi : 2 }); return; }
    openTxForm(null, { type: 'out', amount, cat: catId, note, date: isISO(r.data) && diffDays(r.data) <= 0 ? r.data : todayISO(), src: 'foto' }, '📸 Controlla e salva');
  } catch (err) {
    $('#toast').hidden = true;
    toast(geminiErrorText(err), 5000);
  }
});
// Bolletta letta dalla foto: già pagata, da pagare (ricorrente) o entrambe
function openBillChoice(b) {
  const GENERIC = ['bolletta', 'fattura', 'spesa', 'pagamento', 'canone'];
  const existing = casa.rec.find((r) => norm(r.name).split(' ').some((w) => w.length > 3 && !GENERIC.includes(w) && norm(b.note).includes(w)));
  openCSheet(`
    <h2>🧾 Bolletta letta</h2>
    <p><b>${esc(b.note)}</b><br>${eur(b.amount)}${b.due ? ` · scadenza <b>${esc(shortDate(b.due))}</b>` : ''}</p>
    <p class="muted small">Cosa vuoi fare?</p>
    <button type="button" class="btn primary full" data-action="paid">✅ L'ho già pagata: registra la spesa</button>
    <button type="button" class="btn secondary full" style="margin-top:8px" data-action="rec">🔁 ${existing ? `Aggiorna "${esc(existing.name)}" con questa scadenza` : 'Da pagare: aggiungila alle spese ricorrenti'}</button>
    <div class="row" style="margin-top:12px"><span class="grow"></span><button type="button" class="btn secondary" data-close>Annulla</button></div>`, {
    actions: {
      paid() { openTxForm(null, { type: 'out', amount: b.amount, cat: b.catId, note: b.note, date: todayISO(), src: 'foto', ...(existing ? { recId: existing.id } : {}) }, '📸 Controlla e salva'); },
      rec() {
        if (existing) openRecForm(existing);
        else openRecForm(null, { name: b.note, amount: b.amount, cat: b.catId, freq: b.freq, next: b.due || todayISO(), remind: 3 });
        if (existing) { const f = $('#csheet-form'); f.elements.amount.value = String(b.amount).replace('.', ','); if (b.due) f.elements.next.value = b.due; }
      },
    },
  });
}

/* =====================================================================
   CALENDARIO DEL TELEFONO (notifiche vere anche ad app chiusa)
   ===================================================================== */
const RRULE = { day: 'DAILY', week: 'WEEKLY', month: 'MONTHLY', month6: 'MONTHLY;INTERVAL=6', year: 'YEARLY', year2: 'YEARLY;INTERVAL=2' };
const isApple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
function calDates(ev) {
  const d = ev.date.replace(/-/g, '');
  if (!ev.time) return { allDay: true, start: d, end: addDaysISO(ev.date, 1).replace(/-/g, '') };
  const [h, m] = ev.time.split(':').map(Number);
  const end = new Date(parseD(ev.date).getTime() + (h * 60 + m + 60) * 6e4);
  const fmt = (dt) => `${isoDate(dt).replace(/-/g, '')}T${String(dt.getHours()).padStart(2, '0')}${String(dt.getMinutes()).padStart(2, '0')}00`;
  return { allDay: false, start: `${d}T${String(h).padStart(2, '0')}${String(m).padStart(2, '0')}00`, end: fmt(end) };
}
function addToCalendar(ev) {
  const { allDay, start, end } = calDates(ev);
  const details = `Promemoria da Casa Smart${ev.lead ? ` · avviso ${LEAD_LABEL[ev.lead] || ''}` : ''}`;
  if (!isApple()) {
    // Android e computer: Google Calendar con l'evento già compilato
    const p = new URLSearchParams({ action: 'TEMPLATE', text: ev.title, dates: `${start}/${end}`, details, location: ev.place || '', ctz: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Rome' });
    if (RRULE[ev.repeat]) p.set('recur', `RRULE:FREQ=${RRULE[ev.repeat]}`);
    window.open('https://calendar.google.com/calendar/render?' + p.toString(), '_blank', 'noopener');
    return;
  }
  // iPhone: file .ics, che Safari apre con "Aggiungi al calendario"
  const icsEsc = (s) => String(s).replace(/[\\;,]/g, (c) => '\\' + c).replace(/\n/g, '\\n');
  const alarm = ev.lead ? `-P${ev.lead}D` : (allDay ? '-PT0M' : '-PT1H');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Casa Smart//IT', 'BEGIN:VEVENT',
    `UID:${newId()}@casasmart`, `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`,
    allDay ? `DTSTART;VALUE=DATE:${start}` : `DTSTART:${start}`, allDay ? `DTEND;VALUE=DATE:${end}` : `DTEND:${end}`,
    `SUMMARY:${icsEsc(ev.title)}`, ev.place ? `LOCATION:${icsEsc(ev.place)}` : '', `DESCRIPTION:${icsEsc(details)}`,
    RRULE[ev.repeat] ? `RRULE:FREQ=${RRULE[ev.repeat]}` : '',
    'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsEsc(ev.title)}`, `TRIGGER:${alarm}`, 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR'].filter(Boolean);
  downloadFile(lines.join('\r\n'), `${ev.title.replace(/[^\w\- ]+/g, '').trim() || 'promemoria'}.ics`, 'text/calendar');
}
function downloadFile(text, name, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/* =====================================================================
   SCADENZE PRONTE
   ===================================================================== */
const PRESETS = [
  ['🚗 Auto', [
    ['Revisione auto', 'year2', 30, 'La prima dopo 4 anni dall\'immatricolazione'],
    ['Bollo auto', 'year', 7], ['Assicurazione auto', 'year', 30], ['Tagliando auto', 'year', 7],
    ['Cambio gomme', 'month6', 7, 'Invernali dal 15 novembre, estive dal 15 aprile'],
  ]],
  ['🪪 Documenti', [
    ['Rinnovo carta d\'identità', 'none', 30], ['Rinnovo patente', 'none', 30], ['Rinnovo passaporto', 'none', 30], ['Tessera sanitaria', 'none', 30],
  ]],
  ['🏠 Casa', [
    ['Manutenzione caldaia', 'year', 7], ['Pulizia filtri condizionatore', 'year', 7], ['Lettura contatori', 'month6', 1], ['Cambio filtro cappa', 'month6', 3],
  ]],
  ['❤️ Salute e famiglia', [
    ['Controllo dal dentista', 'month6', 7], ['Visita oculistica', 'year', 7], ['Vaccino del cane/gatto', 'year', 7], ['Antiparassitario animale', 'month', 1],
  ]],
];
function openPresets() {
  openCSheet(`
    <h2>🚗 Scadenze pronte</h2>
    <p class="muted small">Tocca una scadenza: si apre già compilata, scegli solo la data. Si ripete da sola e ti avvisa in anticipo.</p>
    ${PRESETS.map(([group, items]) => `<div class="fieldset-title">${group}</div><div class="preset-grid">${items.map(([t, rep, , hint]) => `<button type="button" class="preset" data-action="p_${encodeURIComponent(t)}"><b>${esc(t)}</b><small>${esc(REPEAT_LABEL[rep])}${hint ? ' · ' + esc(hint) : ''}</small></button>`).join('')}</div>`).join('')}
    <div class="row" style="margin-top:12px"><span class="grow"></span><button type="button" class="btn secondary" data-close>Chiudi</button></div>`, {
    actions: new Proxy({}, {
      get(_, key) {
        if (!String(key).startsWith('p_')) return undefined;
        const title = decodeURIComponent(String(key).slice(2));
        const item = PRESETS.flatMap(([, it]) => it).find(([t]) => t === title);
        return () => {
          openRemForm(null, { title, kind: 'task', repeat: item[1], lead: item[2], date: todayISO(), place: item[3] || '' });
          // apre subito il calendario per scegliere la data (serve farlo durante il tocco)
          const d = $('#csheet-form').elements.date;
          try { d.showPicker?.(); } catch { d.focus(); }
          toast('📅 Scegli la data della scadenza', 2500);
        };
      },
    }),
  });
}

/* =====================================================================
   PREVISIONE DI FINE MESE E CONFRONTO COL MESE PRECEDENTE
   ===================================================================== */
function renderForecast() {
  const el = $('#stats-forecast'), cur = todayISO().slice(0, 7);
  const isCur = statsMonth === cur;
  const prevKey = shiftMonth(statsMonth, -1);
  // per il mese in corso si confronta lo stesso periodo (1 → oggi) del mese prima
  const day = isCur ? new Date().getDate() : 31;
  const outOf = (k, upTo) => casa.tx.filter((x) => x.type === 'out' && monthKey(x.date) === k && +x.date.slice(8) <= upTo);
  const now = outOf(statsMonth, day), prev = outOf(prevKey, day);
  let html = '';
  if (isCur && now.length) {
    const dim = new Date(+cur.slice(0, 4), +cur.slice(5), 0).getDate();
    const variable = sum(now.filter((x) => !x.recId));
    const fixedSoFar = sum(now.filter((x) => x.recId));
    const endISO = `${cur}-${String(dim).padStart(2, '0')}`;
    const billsAhead = casa.rec.filter((r) => r.next > todayISO() && r.next <= endISO);
    const forecast = variable / day * dim + fixedSoFar + sum(billsAhead);
    html += `<div class="card forecast"><div class="muted small">📈 Previsione di fine mese</div>
      <div class="fc-big">≈ ${eur(Math.round(forecast))} <small>di uscite</small></div>
      <div class="muted small">Finora ${eur(sum(now))} in ${day} ${day === 1 ? 'giorno' : 'giorni'} (circa ${eur(variable / day)} al giorno di spese varie)${billsAhead.length ? ` + ${billsAhead.length === 1 ? 'una bolletta' : billsAhead.length + ' bollette'} in arrivo: ${eur(sum(billsAhead))}` : ''}.</div></div>`;
  }
  // confronto per categoria
  const by = (arr) => arr.reduce((o, x) => ((o[x.cat] = (o[x.cat] || 0) + x.amount), o), {});
  const a = by(now), b = by(prev);
  const diffs = [...new Set([...Object.keys(a), ...Object.keys(b)])]
    .map((id) => ({ id, d: (a[id] || 0) - (b[id] || 0), was: b[id] || 0 }))
    .filter((x) => Math.abs(x.d) >= 5).sort((x, y) => Math.abs(y.d) - Math.abs(x.d)).slice(0, 4);
  if (diffs.length && prev.length) {
    const prevName = monthLabel(prevKey).split(' ')[0];
    html += `<div class="card"><div class="muted small" style="margin-bottom:6px">↔️ Rispetto a ${esc(prevName)}${isCur ? ' (stesso periodo)' : ''}: ${sum(now) >= sum(prev) ? '▲' : '▼'} ${eur(Math.abs(sum(now) - sum(prev)))} in totale</div>
      ${diffs.map((x) => `<div class="cmp-row"><span>${cat(x.id).e} ${esc(cat(x.id).name)}</span><span class="${x.d > 0 ? 'up' : 'down'}">${x.d > 0 ? '▲ +' : '▼ −'}${eur(Math.abs(x.d))}${x.was ? ` <small>(${x.d > 0 ? '+' : '−'}${Math.round(Math.abs(x.d) / x.was * 100)}%)</small>` : ' <small>(nuova)</small>'}</span></div>`).join('')}</div>`;
  }
  el.innerHTML = html;
}

/* =====================================================================
   ESPORTA PER EXCEL / GOOGLE FOGLI
   ===================================================================== */
function openExport() {
  const y = moneyMonth.slice(0, 4);
  openCSheet(`
    <h2>📤 Esporta movimenti</h2>
    <p class="muted small">Un file che si apre con Excel o Google Fogli (colonne: data, tipo, categoria, descrizione, importo).</p>
    <button type="button" class="btn secondary full" data-action="month">Solo ${esc(monthLabel(moneyMonth))}</button>
    <button type="button" class="btn secondary full" style="margin-top:8px" data-action="year">Tutto il ${y}</button>
    <button type="button" class="btn secondary full" style="margin-top:8px" data-action="all">Tutti i movimenti</button>
    <div class="row" style="margin-top:12px"><span class="grow"></span><button type="button" class="btn secondary" data-close>Annulla</button></div>`, {
    actions: {
      month() { exportCsv((x) => monthKey(x.date) === moneyMonth, `movimenti-${moneyMonth}`); },
      year() { exportCsv((x) => x.date.startsWith(y), `movimenti-${y}`); },
      all() { exportCsv(() => true, 'movimenti-tutti'); },
    },
  });
}
async function exportCsv(filter, name) {
  const rows = casa.tx.filter(filter).sort((a, b) => a.date.localeCompare(b.date));
  if (!rows.length) { toast('Nessun movimento in questo periodo'); return; }
  // formato italiano: separatore ";" e virgola decimale, così Excel lo apre già in colonne
  const cell = (s) => `"${String(s ?? '').replace(/"/g, '""')}"`;
  const num = (n) => (n || 0).toFixed(2).replace('.', ',');
  const lines = [['Data', 'Tipo', 'Categoria', 'Descrizione', 'Importo', 'Ricorrente'].join(';'),
    ...rows.map((x) => [x.date.split('-').reverse().join('/'), x.type === 'in' ? 'Entrata' : 'Uscita', cell(cat(x.cat).name), cell(x.note), (x.type === 'in' ? '' : '-') + num(x.amount), x.recId ? 'sì' : ''].join(';'))];
  const text = '﻿' + lines.join('\r\n');
  const file = new File([text], name + '.csv', { type: 'text/csv' });
  closeSheet();
  // sul telefono: menu "Condividi" (WhatsApp, Drive, email…), altrimenti download
  if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  downloadFile(text, name + '.csv', 'text/csv');
  toast(`📤 ${rows.length} movimenti esportati`);
}
$('#btn-export').addEventListener('click', openExport);
$('#btn-presets').addEventListener('click', openPresets);

/* ---------- Avvio ---------- */
updateCasaBadges();
setModule(casaMod);
