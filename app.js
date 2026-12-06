'use strict';

/* ================= Utilità ================= */
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const FOOD_BY_ID = Object.fromEntries(FOODS.map((f) => [f.id, f]));
const EN_TO_IT = {};
FOODS.forEach((f) => f.en.forEach((n) => { EN_TO_IT[n.toLowerCase()] = f.it; }));

const store = {
  get(k, def) { try { const v = localStorage.getItem(k); return v == null ? def : JSON.parse(v); } catch { return def; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
  del(k) { try { localStorage.removeItem(k); } catch { /* */ } },
};

function hash(str) { let h = 5381; for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0; return (h >>> 0).toString(36); }

let toastTimer;
function toast(msg, ms = 2500) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}

// fetch JSON con cache in localStorage (ttl in giorni)
async function cachedJson(url, ttlDays) {
  const key = 'c:' + hash(url);
  const hit = store.get(key);
  if (hit && Date.now() - hit.t < ttlDays * 864e5) return hit.d;
  const r = await fetch(url);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const d = await r.json();
  if (!store.set(key, { t: Date.now(), d })) pruneCache();
  return d;
}
function pruneCache() {
  try {
    const keys = Object.keys(localStorage).filter((k) => k.startsWith('c:'));
    keys.slice(0, Math.ceil(keys.length / 2)).forEach((k) => localStorage.removeItem(k));
  } catch { /* */ }
}

async function pool(items, limit, fn) {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) { const idx = i++; try { out[idx] = await fn(items[idx], idx); } catch (e) { out[idx] = null; } }
  }));
  return out;
}

const today = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
function daysLeft(exp) { if (!exp) return null; return Math.round((new Date(exp + 'T00:00:00') - today()) / 864e5); }
function expBadge(exp) {
  const d = daysLeft(exp);
  if (d == null) return '';
  if (d < 0) return `<span class="badge bad">scaduto</span>`;
  if (d === 0) return `<span class="badge bad">scade oggi</span>`;
  if (d <= 3) return `<span class="badge warn">${d === 1 ? 'domani' : 'tra ' + d + ' gg'}</span>`;
  return `<span class="badge ok">${new Date(exp + 'T00:00:00').toLocaleDateString('it-IT', { day: 'numeric', month: 'short' })}</span>`;
}

/* ================= Stato ================= */
let pantry = store.get('pantry', []);
const settings = Object.assign({ basics: true, email: '' }, store.get('settings', {}));
let pantryVersion = 0;
function savePantry() { store.set('pantry', pantry); pantryVersion++; renderPantry(); }
function saveSettings() { store.set('settings', settings); }

/* ================= Navigazione ================= */
document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => showView(b.dataset.view)));
function showView(id) {
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === id));
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.view === id));
  if (id !== 'view-add') stopScan();
  if (id === 'view-recipes' && lastSearchVersion !== pantryVersion && pantry.length) findRecipes();
  window.scrollTo(0, 0);
}

/* ================= Dispensa ================= */
function renderPantry() {
  const list = $('#pantry-list');
  const expiring = pantry.filter((p) => { const d = daysLeft(p.exp); return d != null && d >= 0 && d <= 3; }).length;
  const expired = pantry.filter((p) => { const d = daysLeft(p.exp); return d != null && d < 0; }).length;
  $('#pantry-summary').innerHTML = pantry.length ? `
    <div class="stat"><b>${pantry.length}</b>prodotti</div>
    <div class="stat warn"><b>${expiring}</b>in scadenza</div>
    <div class="stat bad"><b>${expired}</b>scaduti</div>` : '';

  if (!pantry.length) {
    list.innerHTML = `<div class="empty"><div class="big-emoji">🧺</div><p>La dispensa è vuota.<br>Scansiona la spesa o aggiungi i prodotti sfusi.</p>
      <button class="btn primary" onclick="showView('view-add')">➕ Aggiungi prodotti</button></div>`;
    return;
  }
  const sorted = [...pantry].sort((a, b) => {
    const da = daysLeft(a.exp), db = daysLeft(b.exp);
    if (da == null && db == null) return a.name.localeCompare(b.name);
    if (da == null) return 1; if (db == null) return -1; return da - db;
  });
  const urgent = sorted.filter((p) => { const d = daysLeft(p.exp); return d != null && d <= 3; });
  const rest = sorted.filter((p) => !urgent.includes(p));
  const row = (p) => {
    const f = FOOD_BY_ID[p.foodId];
    const thumb = p.img ? `<img src="${esc(p.img)}" alt="" loading="lazy">` : (f ? f.e : '📦');
    const meta = f ? (f.it === p.name ? f.c : esc(f.it)) : '<span style="color:var(--warn)">altro (solo "Chiedi una ricetta")</span>';
    return `<div class="item" data-id="${p.id}">
      <div class="thumb">${thumb}</div>
      <div class="info" data-edit="${p.id}"><div class="name">${esc(p.name)}</div><div class="meta">${meta}${expBadge(p.exp)}</div></div>
      <div class="stepper"><button data-dec="${p.id}" aria-label="Meno">−</button><b>${p.qty}</b><button data-inc="${p.id}" aria-label="Più">+</button></div>
    </div>`;
  };
  list.innerHTML =
    (urgent.length ? `<div class="group-title">⏰ Da consumare presto</div>${urgent.map(row).join('')}` : '') +
    (rest.length ? `<div class="group-title">In dispensa</div>${rest.map(row).join('')}` : '');
}

$('#pantry-list').addEventListener('click', (e) => {
  const t = e.target.closest('[data-inc],[data-dec],[data-edit]'); if (!t) return;
  if (t.dataset.inc) { const p = pantry.find((x) => x.id === t.dataset.inc); p.qty++; savePantry(); }
  else if (t.dataset.dec) {
    const p = pantry.find((x) => x.id === t.dataset.dec);
    if (p.qty > 1) { p.qty--; savePantry(); }
    else if (confirm(`Togliere "${p.name}" dalla dispensa?`)) { pantry = pantry.filter((x) => x !== p); savePantry(); }
  } else if (t.dataset.edit) openSheet({ item: pantry.find((x) => x.id === t.dataset.edit) });
});

/* ================= Sheet aggiungi/modifica ================= */
let sheetCtx = null;
const NONE_OPTION = `<option value="">— Altro / non in elenco —</option>`;
function foodMatches(f, q) { return f.it.toLowerCase().includes(q) || f.k.some((k) => k.trim().includes(q) || q.includes(k.trim())); }
function fillFoodSelect(q = '', keep = '') {
  q = q.trim().toLowerCase();
  const list = q ? FOODS.filter((f) => foodMatches(f, q) || f.id === keep) : FOODS;
  const cats = [...new Set(list.map((f) => f.c))];
  $('#sf-food').innerHTML = NONE_OPTION +
    cats.map((c) => `<optgroup label="${c}">${list.filter((f) => f.c === c).sort((a, b) => a.it.localeCompare(b.it)).map((f) => `<option value="${f.id}">${f.e} ${esc(f.it)}</option>`).join('')}</optgroup>`).join('');
  return list;
}
fillFoodSelect();
let foodTouched = false;
$('#sf-food-search').addEventListener('input', (e) => {
  const list = fillFoodSelect(e.target.value);
  $('#sf-food').value = e.target.value.trim() && list.length ? list[0].id : '';
  foodTouched = true;
});
$('#sf-food').addEventListener('change', () => { foodTouched = true; });
// mentre scrivi il nome, se non hai scelto tu l'alimento, prova a indovinarlo
$('#sf-name').addEventListener('input', (e) => {
  if (foodTouched) return;
  const f = mapProductToFood({}, e.target.value);
  $('#sf-food').value = f ? f.id : '';
});

function openSheet({ item, prefill }) {
  sheetCtx = { item };
  const d = item || prefill || {};
  $('#sf-title').textContent = item ? 'Modifica prodotto' : 'Aggiungi alla dispensa';
  $('#sf-sub').textContent = d.sub || (d.code ? 'Codice ' + d.code : '');
  $('#sf-name').value = d.name || '';
  $('#sf-food-search').value = ''; fillFoodSelect();
  $('#sf-food').value = d.foodId || '';
  foodTouched = !!d.foodId;
  $('#sf-qty').value = d.qty || 1;
  $('#sf-exp').value = d.exp || '';
  const img = $('#sf-img'); if (d.img) { img.src = d.img; img.hidden = false; } else img.hidden = true;
  $('#sf-save').textContent = item ? 'Salva' : 'Aggiungi';
  $('#sf-delete').hidden = !item;
  sheetCtx.extra = { img: d.img || null, code: d.code || null };
  $('#sheet').hidden = false; $('#sheet-backdrop').hidden = false;
}
function closeSheet() { $('#sheet').hidden = true; $('#sheet-backdrop').hidden = true; $('#settings').hidden = true; sheetCtx = null; }
$('#sf-cancel').addEventListener('click', closeSheet);
$('#sheet-backdrop').addEventListener('click', closeSheet);
$('#sf-delete').addEventListener('click', () => {
  if (!sheetCtx?.item) return;
  pantry = pantry.filter((x) => x !== sheetCtx.item); savePantry(); closeSheet(); toast('Prodotto eliminato');
});
$('#item-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const data = {
    name: $('#sf-name').value.trim(), foodId: $('#sf-food').value || null,
    qty: Math.max(1, parseInt($('#sf-qty').value, 10) || 1), exp: $('#sf-exp').value || null,
  };
  if (sheetCtx.item) Object.assign(sheetCtx.item, data);
  else pantry.push({ id: crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random()), ...data, ...sheetCtx.extra, added: Date.now() });
  const wasNew = !sheetCtx.item;
  savePantry(); closeSheet();
  toast(wasNew ? `✅ ${data.name} aggiunto` : 'Modifiche salvate');
});

/* ================= Prodotti sfusi ================= */
let activeCat = 'Tutti';
function renderFoods() {
  const q = $('#food-search').value.trim().toLowerCase();
  const cats = ['Tutti', ...new Set(FOODS.map((f) => f.c))];
  $('#food-cats').innerHTML = cats.map((c) => `<button class="chip ${c === activeCat ? 'active' : ''}" data-cat="${c}">${c}</button>`).join('');
  const items = FOODS.filter((f) => (activeCat === 'Tutti' || f.c === activeCat) &&
    (!q || f.it.toLowerCase().includes(q) || f.k.some((k) => k.includes(q) || q.includes(k))));
  $('#food-grid').innerHTML = items.map((f) => `<button class="food-btn" data-food="${f.id}"><span>${f.e}</span>${esc(f.it)}</button>`).join('') ||
    '<p class="muted">Nessun alimento trovato.</p>';
}
$('#food-cats').addEventListener('click', (e) => { const c = e.target.closest('[data-cat]'); if (c) { activeCat = c.dataset.cat; renderFoods(); } });
$('#food-search').addEventListener('input', renderFoods);
$('#food-grid').addEventListener('click', (e) => {
  const b = e.target.closest('[data-food]'); if (!b) return;
  const f = FOOD_BY_ID[b.dataset.food];
  openSheet({ prefill: { name: f.it, foodId: f.id, sub: f.c } });
});

/* ================= Scanner codice a barre ================= */
let scanner = null, scanning = false;
async function startScan() {
  if (!window.Html5Qrcode) { toast('Libreria scanner non caricata: controlla la connessione'); return; }
  if (!window.isSecureContext) { $('#scan-status').textContent = 'La fotocamera funziona solo da un indirizzo https:// (o localhost).'; return; }
  $('#reader-wrap').hidden = false; $('#btn-scan').hidden = true; $('#scan-status').textContent = 'Inquadra il codice a barre…';
  const F = Html5QrcodeSupportedFormats;
  scanner = scanner || new Html5Qrcode('reader', {
    formatsToSupport: [F.EAN_13, F.EAN_8, F.UPC_A, F.UPC_E], verbose: false,
    experimentalFeatures: { useBarCodeDetectorIfSupported: true },
  });
  try {
    await scanner.start({ facingMode: 'environment' }, { fps: 10, qrbox: (w) => ({ width: Math.min(w * 0.85, 320), height: 140 }) },
      (code) => {
        if (!scanning) return;
        if (!validBarcode(code)) { $('#scan-status').textContent = 'Lettura non chiara, tieni fermo il telefono…'; return; }
        navigator.vibrate?.(80); stopScan(); lookupBarcode(code);
      }, () => {});
    scanning = true;
  } catch (err) {
    $('#scan-status').textContent = 'Impossibile accedere alla fotocamera: ' + (err?.message || err) + '. Puoi digitare il codice qui sotto.';
    $('#reader-wrap').hidden = true; $('#btn-scan').hidden = false;
  }
}
async function stopScan() {
  $('#reader-wrap').hidden = true; $('#btn-scan').hidden = false;
  if (scanner && scanning) { scanning = false; try { await scanner.stop(); } catch { /* */ } }
}
$('#btn-scan').addEventListener('click', startScan);
$('#btn-stop-scan').addEventListener('click', () => { stopScan(); $('#scan-status').textContent = ''; });
$('#form-code').addEventListener('submit', (e) => {
  e.preventDefault(); const c = $('#input-code').value.replace(/\D/g, '');
  if (c.length < 8) { toast('Il codice deve avere almeno 8 cifre'); return; }
  lookupBarcode(c);
});

async function lookupBarcode(code) {
  $('#scan-status').textContent = `Cerco il prodotto ${code}…`;
  let product;
  try {
    product = await fetchProduct(code);
  } catch (e) {
    $('#scan-status').textContent = e.message === 'busy'
      ? 'Open Food Facts è sovraccarico in questo momento. Riprova tra qualche secondo.'
      : navigator.onLine === false ? 'Sei offline: controlla la connessione e riprova.' : 'Errore di rete durante la ricerca. Riprova.';
    return;
  }
  $('#input-code').value = '';
  if (!product) {
    $('#scan-status').textContent = 'Prodotto non presente in Open Food Facts: inserisci i dati a mano.';
    openSheet({ prefill: { code, sub: `Codice ${code} non trovato: scegli tu l'alimento` } });
    return;
  }
  const name = product.product_name_it || product.product_name || product.generic_name_it || 'Prodotto ' + code;
  const brand = (product.brands || '').split(',')[0].trim();
  const food = mapProductToFood(product, name);
  $('#scan-status').textContent = '';
  openSheet({ prefill: {
    code, name: brand && !name.toLowerCase().includes(brand.toLowerCase()) ? `${name} ${brand}` : name,
    foodId: food?.id || null, img: product.image_front_small_url || null,
    sub: (product.quantity ? product.quantity + ' · ' : '') + (food ? 'Riconosciuto come: ' + food.it : 'Alimento non riconosciuto: sceglilo tu'),
  } });
}

// Restituisce il prodotto, null se non esiste nel database, oppure lancia un errore ('busy' o di rete).
// Open Food Facts risponde 404 quando il prodotto non c'è: non è un errore di rete.
async function fetchProduct(code) {
  const key = 'off:' + code;
  const hit = store.get(key);
  if (hit && Date.now() - hit.t < 30 * 864e5) return hit.p;
  const fields = 'product_name,product_name_it,generic_name_it,brands,categories_tags,image_front_small_url,quantity';
  const url = `https://world.openfoodfacts.org/api/v2/product/${code}.json?fields=${fields}`;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 1500 * attempt));
    let r;
    try { r = await fetch(url); } catch (e) { if (attempt === 2) throw e; continue; }
    if (r.status === 404) return null;
    if (r.status === 429 || r.status >= 500) { if (attempt === 2) throw new Error('busy'); continue; }
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const d = await r.json();
    if (d.status !== 1 || !d.product) return null;
    store.set(key, { t: Date.now(), p: d.product }); // in cache solo i prodotti trovati
    return d.product;
  }
}

// Verifica la cifra di controllo di EAN-8, UPC-A (12) ed EAN-13: scarta le letture sbagliate dello scanner
function validBarcode(code) {
  if (!/^(\d{8}|\d{12}|\d{13})$/.test(code)) return false;
  if (code.length === 8) return true; // 8 cifre può essere EAN-8 o UPC-E (checksum diverso): accetta
  const digits = code.split('').map(Number);
  const check = digits.pop();
  const sum = digits.reverse().reduce((s, d, i) => s + d * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check;
}

function mapProductToFood(p, name) {
  const tags = (p.categories_tags || []).filter((t) => t.startsWith('en:')).map((t) => t.slice(3)).reverse();
  for (const tag of tags) { const f = FOODS.find((x) => x.t.includes(tag)); if (f) return f; }
  // vince la parola chiave che compare per prima nel nome (in italiano il tipo di prodotto viene prima: "Sugo al basilico");
  // a parità di posizione, la più lunga ("latte di cocco" batte "latte")
  const n = ' ' + (name || '').toLowerCase() + ' ';
  let best = null, bestPos = Infinity, bestLen = 0;
  for (const f of FOODS) for (const k of f.k) {
    const pos = n.indexOf(k);
    if (pos < 0) continue;
    if (pos < bestPos || (pos === bestPos && k.length > bestLen)) { best = f; bestPos = pos; bestLen = k.length; }
  }
  return best;
}

/* ================= Traduzione (MyMemory) ================= */
let quotaHit = false;
function splitChunks(text, max = 450) {
  const sentences = text.match(/[^.!?\n]+[.!?]*\s*/g) || [text];
  const out = []; let cur = '';
  for (const s of sentences) {
    if ((cur + s).length > max && cur) { out.push(cur.trim()); cur = ''; }
    if (s.length > max) { for (let i = 0; i < s.length; i += max) out.push(s.slice(i, i + max)); continue; }
    cur += s;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
async function translateChunk(text) {
  const key = 'tr:' + hash(text);
  const hit = store.get(key); if (hit) return hit;
  if (quotaHit) throw new Error('quota');
  const url = 'https://api.mymemory.translated.net/get?langpair=en|it&q=' + encodeURIComponent(text) + (settings.email ? '&de=' + encodeURIComponent(settings.email) : '');
  const r = await fetch(url); const d = await r.json();
  if (d.quotaFinished || d.responseStatus === 429 || d.responseStatus === 403 || /MYMEMORY WARNING/i.test(d.responseData?.translatedText || '')) { quotaHit = true; throw new Error('quota'); }
  if (d.responseStatus !== 200) throw new Error(d.responseDetails || 'errore traduzione');
  const out = decodeEntities(d.responseData.translatedText);
  store.set(key, out);
  return out;
}
function decodeEntities(s) { const t = document.createElement('textarea'); t.innerHTML = s; return t.value; }
async function translate(text) {
  const chunks = splitChunks(text);
  const parts = [];
  for (const c of chunks) parts.push(await translateChunk(c)); // sequenziale: rispetta il servizio gratuito
  return parts.join(' ');
}

/* ================= Ricette (TheMealDB) ================= */
const MEALDB = 'https://www.themealdb.com/api/json/v1/1/';
let lastSearchVersion = -1, lastResults = [];

function ownedSets() {
  const owned = new Set();
  const byName = {}; // nome inglese -> item dispensa
  for (const p of pantry) {
    const f = FOOD_BY_ID[p.foodId]; if (!f) continue;
    f.en.forEach((n) => { owned.add(n.toLowerCase()); (byName[n.toLowerCase()] ||= []).push(p); });
  }
  if (settings.basics) BASICS.forEach((n) => owned.add(n.toLowerCase()));
  return { owned, byName };
}
function isOwned(name, owned) {
  const n = name.toLowerCase().trim();
  return owned.has(n) || owned.has(n.replace(/s$/, '')) || owned.has(n + 's') || owned.has(n.replace(/es$/, ''));
}
function mealIngredients(meal) {
  const out = [];
  for (let i = 1; i <= 20; i++) {
    const n = (meal['strIngredient' + i] || '').trim();
    if (n) out.push({ name: n, measure: (meal['strMeasure' + i] || '').trim() });
  }
  return out;
}

async function findRecipes() {
  const status = $('#recipe-status'), listEl = $('#recipe-list');
  const linked = pantry.filter((p) => FOOD_BY_ID[p.foodId]);
  if (!linked.length) {
    listEl.innerHTML = `<div class="empty"><div class="big-emoji">🍳</div><p>Aggiungi alla dispensa qualche prodotto collegato a un alimento per ricevere suggerimenti.</p></div>`;
    status.textContent = ''; return;
  }
  $('#btn-find').disabled = true;
  status.textContent = 'Cerco ricette con i tuoi ingredienti…';
  lastSearchVersion = pantryVersion;

  // gruppi di alimenti presenti (un alimento conta una volta), con bonus per quelli in scadenza
  const groups = {};
  for (const p of linked) {
    const d = daysLeft(p.exp);
    const urgent = d != null && d >= 0 && d <= 3;
    const g = (groups[p.foodId] ||= { food: FOOD_BY_ID[p.foodId], urgent: false });
    g.urgent = g.urgent || urgent;
  }
  const queries = [];
  Object.values(groups).forEach((g) => g.food.en.slice(0, 3).forEach((n) => queries.push({ g, n })));

  const hits = {}; // idMeal -> {meal, groups:Set}
  await pool(queries, 6, async ({ g, n }) => {
    const d = await cachedJson(MEALDB + 'filter.php?i=' + encodeURIComponent(n.replace(/ /g, '_')), 7);
    (d.meals || []).forEach((m) => { (hits[m.idMeal] ||= { meal: m, groups: new Set() }).groups.add(g.food.id); });
  });

  const italianOnly = $('#f-italian').checked;
  let cands = Object.values(hits).filter((h) => !italianOnly || h.meal.strArea === 'Italian');
  cands.forEach((h) => { h.pre = h.groups.size + [...h.groups].filter((id) => groups[id].urgent).length * 0.5; });
  cands.sort((a, b) => b.pre - a.pre);
  cands = cands.slice(0, 30);
  if (!cands.length) {
    $('#btn-find').disabled = false;
    status.textContent = '';
    listEl.innerHTML = `<div class="empty"><div class="big-emoji">🤔</div><p>Nessuna ricetta trovata${italianOnly ? ' nella cucina italiana' : ''}. Prova ad aggiungere altri ingredienti${italianOnly ? ' o togli il filtro' : ''}.</p></div>`;
    return;
  }
  status.textContent = `Analizzo ${cands.length} ricette…`;

  const { owned } = ownedSets();
  const details = await pool(cands, 6, async (h) => {
    const d = await cachedJson(MEALDB + 'lookup.php?i=' + h.meal.idMeal, 60);
    return d.meals?.[0];
  });
  const maxMissing = parseInt($('#f-missing').value, 10);
  lastResults = details.map((meal, i) => {
    if (!meal) return null;
    const ings = mealIngredients(meal);
    const have = ings.filter((x) => isOwned(x.name, owned));
    const miss = ings.filter((x) => !isOwned(x.name, owned));
    const urgentUsed = [...cands[i].groups].filter((id) => groups[id].urgent).length;
    return { meal, ings, have, miss, urgentUsed, score: have.length / ings.length * 10 - miss.length * 0.6 + urgentUsed * 1.5 };
  }).filter((r) => r && r.miss.length <= maxMissing).sort((a, b) => b.score - a.score);

  $('#btn-find').disabled = false;
  renderRecipes();
}

function itName(en) { const k = en.toLowerCase(); return EN_TO_IT[k] || EXTRA_IT[k] || en; }
const MEASURE_IT = [
  [/\b(as required|to taste|to serve|for frying|garnish|to garnish|as needed)\b/gi, 'q.b.'],
  [/\btbsp?s?\b|\btablespoons?\b|\btbls\b/gi, 'cucchiai'], [/\btsp?s?\b|\bteaspoons?\b/gi, 'cucchiaini'],
  [/\bcups?\b/gi, 'tazze'], [/\bpinch(es)?\b/gi, 'pizzico'], [/\bhandful\b/gi, 'manciata'], [/\bcloves?\b/gi, 'spicchi'],
  [/\bslices?\b/gi, 'fette'], [/\blarge\b/gi, 'grandi'], [/\bsmall\b/gi, 'piccoli'], [/\bmedium\b/gi, 'medi'],
  [/\bchopped\b/gi, 'tritato'], [/\bsliced\b/gi, 'affettato'], [/\bgrated\b/gi, 'grattugiato'], [/\bdiced\b/gi, 'a cubetti'],
  [/\bminced\b/gi, 'tritato'], [/\bjuice of\b/gi, 'succo di'], [/\bcan\b/gi, 'lattina'], [/\bpacket\b/gi, 'confezione'],
  [/\bbunch\b/gi, 'mazzetto'], [/\bsprigs?\b/gi, 'rametti'], [/\bdash\b/gi, 'goccio'], [/\bwhole\b/gi, 'intero'],
];
function itMeasure(m) { return MEASURE_IT.reduce((s, [re, it]) => s.replace(re, it), m); }

function renderRecipes() {
  const listEl = $('#recipe-list'), status = $('#recipe-status');
  if (!lastResults.length) {
    status.textContent = '';
    listEl.innerHTML = `<div class="empty"><div class="big-emoji">🛒</div><p>Nessuna ricetta con così pochi ingredienti mancanti. Aumenta il limite "Mancanti max".</p></div>`;
    return;
  }
  status.textContent = `${lastResults.length} ricette trovate, le più adatte in alto.`;
  listEl.innerHTML = lastResults.map((r, i) => {
    const pct = Math.round(r.have.length / r.ings.length * 100);
    const missTxt = r.miss.length ? 'Manca: ' + r.miss.slice(0, 4).map((x) => esc(itName(x.name))).join(', ') + (r.miss.length > 4 ? '…' : '') : '✅ Hai tutto!';
    return `<div class="recipe-card" data-r="${i}">
      <img src="${esc(r.meal.strMealThumb)}/preview" alt="" loading="lazy">
      <div class="rc-body">
        <h3 data-title="${r.meal.idMeal}">${esc(cachedTitle(r.meal.strMeal))}</h3>
        <div class="rc-meta">Hai ${r.have.length} di ${r.ings.length} ingredienti${r.urgentUsed ? ' · ⏰ usa prodotti in scadenza' : ''}</div>
        <div class="bar"><i style="width:${pct}%"></i></div>
        <div class="missing">${missTxt}</div>
      </div></div>`;
  }).join('');
  translateTitles();
}

function cachedTitle(t) { return store.get('tr:' + hash(t)) || t; }
async function translateTitles() {
  const todo = lastResults.slice(0, 15).filter((r) => !store.get('tr:' + hash(r.meal.strMeal)));
  await pool(todo, 2, async (r) => {
    const it = await translateChunk(r.meal.strMeal);
    document.querySelectorAll(`[data-title="${r.meal.idMeal}"]`).forEach((el) => { el.textContent = it; });
  });
}

$('#btn-find').addEventListener('click', findRecipes);
$('#f-italian').addEventListener('change', findRecipes);
$('#f-missing').addEventListener('change', findRecipes);
$('#recipe-list').addEventListener('click', (e) => { const c = e.target.closest('[data-r]'); if (c) openRecipe(lastResults[+c.dataset.r]); });

/* ================= Dettaglio ricetta ================= */
let currentRecipe = null;
async function openRecipe(r) {
  currentRecipe = r;
  const m = r.meal;
  const { owned } = ownedSets();
  $('#rd-title-bar').textContent = cachedTitle(m.strMeal);
  const ingHtml = r.ings.map((x) => {
    const ok = isOwned(x.name, owned);
    const it = itName(x.name);
    return `<li class="${ok ? '' : 'miss'}"><span class="mark">${ok ? '✅' : '🛒'}</span><span class="nm">${esc(it)}${it !== x.name ? ` <span class="muted small">(${esc(x.name)})</span>` : ''}</span><span class="meas">${esc(itMeasure(x.measure))}</span></li>`;
  }).join('');
  $('#rd-body').innerHTML = `
    <img class="hero" src="${esc(m.strMealThumb)}" alt="">
    <div class="rd-content">
      <h2 id="rd-title">${esc(cachedTitle(m.strMeal))}</h2>
      <div class="tags">${m.strArea ? `<span class="badge ok">${esc(m.strArea)}</span>` : ''}${m.strCategory ? `<span class="badge ok">${esc(m.strCategory)}</span>` : ''}
        <span class="badge ${r.miss.length ? 'warn' : 'ok'}">${r.miss.length ? r.miss.length + ' da comprare' : 'hai tutto'}</span></div>
      <h3>Ingredienti</h3>
      <ul class="ing-list">${ingHtml}</ul>
      <h3>Preparazione</h3>
      <div id="rd-note"></div>
      <ol class="steps" id="rd-steps"><li class="muted">Traduco la ricetta…</li></ol>
      <div class="row wrap">
        <button class="btn secondary" id="rd-orig">Mostra originale (inglese)</button>
        ${m.strYoutube ? `<a class="btn secondary" href="${esc(m.strYoutube)}" target="_blank" rel="noopener">▶️ Video</a>` : ''}
      </div>
      <button class="btn primary full" style="margin-top:16px" id="rd-cooked">🍽️ L'ho cucinata: aggiorna la dispensa</button>
    </div>`;
  $('#recipe-detail').hidden = false; $('#recipe-detail').scrollTop = 0;
  document.body.style.overflow = 'hidden';

  const steps = splitSteps(m.strInstructions || '');
  $('#rd-orig').addEventListener('click', () => { renderSteps(steps); $('#rd-note').innerHTML = ''; });
  $('#rd-cooked').addEventListener('click', () => cooked(r));

  try {
    const title = await translateChunk(m.strMeal);
    $('#rd-title').textContent = title; $('#rd-title-bar').textContent = title;
    const tr = [];
    for (const s of steps) { tr.push(await translate(s)); if (currentRecipe !== r) return; }
    renderSteps(tr);
  } catch (e) {
    if (currentRecipe !== r) return;
    renderSteps(steps);
    $('#rd-note').innerHTML = `<div class="note">${quotaHit
      ? 'Limite giornaliero del traduttore gratuito raggiunto: ricetta mostrata in inglese. Le ricette già tradotte restano disponibili. Puoi alzare il limite inserendo un\'email nelle impostazioni ⚙️.'
      : 'Traduzione non disponibile al momento: ricetta mostrata in inglese.'}</div>`;
  }
}
function splitSteps(text) {
  let parts = text.split(/\r?\n+/).map((s) => s.replace(/^\s*(step\s*\d+[:.)]?|\d+[.)])\s*/i, '').trim()).filter((s) => s.length > 2 && !/^step\s*\d+$/i.test(s));
  if (parts.length <= 1) parts = text.match(/[^.!?]+[.!?]+/g)?.map((s) => s.trim()) || [text];
  return parts;
}
function renderSteps(arr) { $('#rd-steps').innerHTML = arr.map((s) => `<li>${esc(s)}</li>`).join(''); }
function closeRecipe() { $('#recipe-detail').hidden = true; document.body.style.overflow = ''; currentRecipe = null; }
$('#btn-back').addEventListener('click', closeRecipe);

function cooked(r) {
  const { byName } = ownedSets();
  const used = new Set();
  r.ings.forEach((x) => (byName[x.name.toLowerCase()] || []).forEach((p) => used.add(p)));
  consumeItems(used);
}
function consumeItems(used) {
  if (!used.size) { toast('Nessun prodotto della dispensa da aggiornare'); return; }
  const names = [...used].map((p) => `• ${p.name} (${p.qty})`).join('\n');
  if (!confirm(`Scalo 1 unità da questi prodotti?\n\n${names}\n\nQuelli a quantità 1 verranno tolti.`)) return;
  used.forEach((p) => { p.qty -= 1; });
  pantry = pantry.filter((p) => p.qty > 0);
  savePantry(); closeRecipe(); toast('Dispensa aggiornata. Buon appetito! 😋');
}

/* ================= Ricette su richiesta (Google Gemini) ================= */
const GEMINI = 'https://generativelanguage.googleapis.com/v1beta/';
let savedRecipes = store.get('savedRecipes', []);

class GeminiError extends Error {}

async function geminiFetch(path, key, body) {
  const r = await fetch(GEMINI + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'x-goog-api-key': key, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) {
    const reason = d.error?.details?.find((x) => x.reason)?.reason || d.error?.status || '';
    const err = new GeminiError(d.error?.message || 'HTTP ' + r.status);
    err.status = r.status; err.reason = reason;
    throw err;
  }
  return d;
}

// Sceglie un modello "flash" disponibile per questa chiave (i nomi dei modelli cambiano nel tempo)
async function geminiModel(key, refresh) {
  if (!refresh && settings.geminiModel) return settings.geminiModel;
  const d = await geminiFetch('models?pageSize=200', key);
  const ok = (d.models || []).filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
    .map((m) => m.name.replace(/^models\//, ''))
    .filter((n) => /flash/.test(n) && !/(lite|image|tts|audio|live|thinking|exp|8b)/.test(n));
  const pick = ok.find((n) => n === 'gemini-flash-latest') ||
    ok.filter((n) => !/preview/.test(n)).sort((a, b) => parseFloat(b.replace(/[^\d.]/g, '')) - parseFloat(a.replace(/[^\d.]/g, '')))[0] || ok[0];
  if (!pick) throw new GeminiError('Nessun modello Gemini disponibile per questa chiave.');
  settings.geminiModel = pick; saveSettings();
  return pick;
}

const AI_SCHEMA = {
  type: 'OBJECT',
  properties: {
    titolo: { type: 'STRING' },
    descrizione: { type: 'STRING' },
    porzioni: { type: 'INTEGER' },
    tempo_minuti: { type: 'INTEGER' },
    difficolta: { type: 'STRING', enum: ['facile', 'media', 'difficile'] },
    ingredienti: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          nome: { type: 'STRING' },
          quantita: { type: 'STRING' },
          stato: { type: 'STRING', enum: ['dispensa', 'base', 'da_comprare'] },
          rif_dispensa: { type: 'INTEGER', nullable: true },
        },
        required: ['nome', 'quantita', 'stato'],
      },
    },
    passaggi: { type: 'ARRAY', items: { type: 'STRING' } },
    consiglio: { type: 'STRING' },
  },
  required: ['titolo', 'descrizione', 'porzioni', 'tempo_minuti', 'difficolta', 'ingredienti', 'passaggi'],
};

function buildPrompt(request, people, onlyOwned) {
  const lines = pantry.map((p, i) => {
    const d = daysLeft(p.exp);
    const exp = d == null ? '' : d < 0 ? ', SCADUTO' : d === 0 ? ', scade OGGI' : d <= 3 ? `, scade tra ${d} giorni` : '';
    const f = FOOD_BY_ID[p.foodId];
    return `[${i}] ${p.name}${f && f.it !== p.name ? ` (${f.it})` : ''}, quantità ${p.qty}${exp}`;
  });
  return [
    'DISPENSA ATTUALE (numero tra parentesi quadre = riferimento):',
    lines.length ? lines.join('\n') : '(vuota)',
    '',
    settings.basics ? 'Sempre disponibili in casa (stato "base"): sale, pepe, olio d\'oliva, acqua.' : 'Non dare per scontato nessun ingrediente oltre a quelli in dispensa.',
    `Persone: ${people}.`,
    onlyOwned
      ? 'VINCOLO: usa SOLO ingredienti della dispensa e quelli di base. Nessun ingrediente da comprare.'
      : 'Puoi aggiungere al massimo 3 ingredienti da comprare, solo se migliorano davvero il piatto.',
    '',
    `RICHIESTA: ${request || 'Proponi tu la ricetta migliore con quello che ho, privilegiando ciò che scade prima.'}`,
  ].join('\n');
}

const AI_SYSTEM = `Sei uno chef casalingo italiano esperto. Crei ricette realistiche e collaudate, in italiano, con dosi precise in unità italiane (g, ml, cucchiai, q.b.).
Regole:
- Usa per quanto possibile gli ingredienti della dispensa, dando priorità a quelli che scadono prima. Non usare prodotti scaduti.
- Per ogni ingrediente indica "stato": "dispensa" se viene dalla dispensa (e metti in "rif_dispensa" il numero tra parentesi quadre), "base" per gli ingredienti sempre disponibili, "da_comprare" per tutto il resto.
- Non dichiarare mai "dispensa" un ingrediente che non è nell'elenco.
- Passaggi chiari e numerabili, uno per elemento, senza numerazione nel testo.
- "consiglio": un suggerimento breve (variante, conservazione o abbinamento).
- Se la richiesta non riguarda la cucina, proponi comunque una ricetta adatta alla dispensa.`;

async function askRecipe() {
  const key = cleanKey(settings.geminiKey);
  const status = $('#ai-status');
  if (!key) {
    status.innerHTML = 'Per usare questa funzione inserisci la tua chiave gratuita di Google Gemini nelle <a href="#" id="go-settings">impostazioni ⚙️</a>.';
    $('#go-settings').addEventListener('click', (e) => { e.preventDefault(); openSettings(); });
    return;
  }
  const request = $('#ai-prompt').value.trim();
  const people = +$('#ai-people').value;
  const onlyOwned = $('#ai-only').checked;
  const snapshot = pantry.map((p) => p.id);
  $('#btn-ai').disabled = true; status.textContent = '👨‍🍳 Lo chef sta pensando…';
  try {
    let model = await geminiModel(key);
    const body = {
      systemInstruction: { parts: [{ text: AI_SYSTEM }] },
      contents: [{ role: 'user', parts: [{ text: buildPrompt(request, people, onlyOwned) }] }],
      generationConfig: { responseMimeType: 'application/json', responseSchema: AI_SCHEMA, temperature: 0.9 },
    };
    let d;
    for (let attempt = 0; ; attempt++) {
      try { d = await geminiFetch(`models/${model}:generateContent`, key, body); break; } catch (e) {
        if (attempt >= 2) throw e;
        if (e.status === 404) { model = await geminiModel(key, true); continue; }
        if (e.status === 503 || e.status === 500) { await new Promise((r) => setTimeout(r, 2000)); continue; }
        throw e;
      }
    }
    const text = d.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
    if (!text) throw new GeminiError(d.promptFeedback?.blockReason ? 'Richiesta bloccata dai filtri di Gemini: prova a riformularla.' : 'Risposta vuota da Gemini, riprova.');
    const rec = JSON.parse(text);
    if (!Array.isArray(rec.ingredienti) || !Array.isArray(rec.passaggi)) throw new GeminiError('risposta incompleta, riprova.');
    // collega gli ingredienti agli elementi della dispensa (per "L'ho cucinata")
    rec.ingredienti.forEach((x) => {
      const id = Number.isInteger(x.rif_dispensa) ? snapshot[x.rif_dispensa] : null;
      x.pid = id && pantry.some((p) => p.id === id) ? id : null;
      if (x.stato === 'dispensa' && !x.pid) x.stato = 'da_comprare';
      delete x.rif_dispensa;
    });
    rec.richiesta = request; rec.creata = Date.now();
    status.textContent = '';
    openAiRecipe(rec);
  } catch (e) {
    status.textContent = geminiErrorText(e);
  } finally {
    $('#btn-ai').disabled = false;
  }
}

function geminiErrorText(e) {
  if (e instanceof SyntaxError) return 'Gemini ha risposto in modo inatteso. Riprova.';
  if (!(e instanceof GeminiError)) {
    if (navigator.onLine === false) return 'Sei offline: controlla la connessione.';
    if (/header|ISO-8859|non ISO/i.test(e.message)) return 'La chiave contiene caratteri non validi: reincollala nelle impostazioni ⚙️.';
    return 'Impossibile contattare Gemini (' + (e.message || e) + '). Se usi un blocco pubblicità o una VPN, prova a disattivarli.';
  }
  if (e.reason === 'API_KEY_INVALID' || e.status === 400 && /key/i.test(e.message)) return 'La chiave Gemini non è valida: controllala nelle impostazioni ⚙️.';
  if (e.status === 429) return 'Hai raggiunto il limite gratuito di Gemini per ora. Riprova tra qualche minuto (o domani).';
  if (e.status === 403) return 'Gemini ha rifiutato la richiesta: verifica che la chiave sia attiva su aistudio.google.com.';
  if (e.status >= 500) return 'Gemini è sovraccarico in questo momento, riprova tra poco.';
  return 'Errore Gemini: ' + e.message;
}

function openAiRecipe(rec, savedId) {
  currentRecipe = rec;
  const label = { dispensa: '✅', base: '🧂', da_comprare: '🛒' };
  const toBuy = rec.ingredienti.filter((x) => x.stato === 'da_comprare').length;
  $('#rd-title-bar').textContent = rec.titolo;
  $('#rd-body').innerHTML = `
    <div class="ai-hero">👨‍🍳</div>
    <div class="rd-content">
      <h2>${esc(rec.titolo)}</h2>
      <p class="muted">${esc(rec.descrizione || '')}</p>
      <div class="tags">
        <span class="badge ok">⏱ ${esc(rec.tempo_minuti)} min</span>
        <span class="badge ok">👥 ${esc(rec.porzioni)}</span>
        <span class="badge ok">${esc(rec.difficolta)}</span>
        <span class="badge ${toBuy ? 'warn' : 'ok'}">${toBuy ? toBuy + ' da comprare' : 'hai tutto'}</span>
      </div>
      <h3>Ingredienti</h3>
      <ul class="ing-list">${rec.ingredienti.map((x) => `<li class="${x.stato === 'da_comprare' ? 'miss' : ''}"><span class="mark">${label[x.stato] || '•'}</span><span class="nm">${esc(x.nome)}</span><span class="meas">${esc(x.quantita)}</span></li>`).join('')}</ul>
      <h3>Preparazione</h3>
      <ol class="steps">${rec.passaggi.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
      ${rec.consiglio ? `<div class="note">💡 ${esc(rec.consiglio)}</div>` : ''}
      <p class="muted small">Ricetta creata dall'intelligenza artificiale: controlla dosi e cotture con buon senso.</p>
      <div class="row wrap">
        ${savedId ? `<button class="btn danger" id="ai-unsave">🗑 Elimina dai salvati</button>` : `<button class="btn secondary" id="ai-save">⭐ Salva ricetta</button>`}
        <button class="btn secondary" id="ai-again">🔄 Un'altra</button>
      </div>
      <button class="btn primary full" style="margin-top:16px" id="rd-cooked">🍽️ L'ho cucinata: aggiorna la dispensa</button>
    </div>`;
  $('#recipe-detail').hidden = false; $('#recipe-detail').scrollTop = 0;
  document.body.style.overflow = 'hidden';
  $('#ai-save')?.addEventListener('click', (e) => {
    savedRecipes.unshift({ id: String(Date.now()), rec }); store.set('savedRecipes', savedRecipes); renderSaved();
    e.target.disabled = true; e.target.textContent = '⭐ Salvata'; toast('Ricetta salvata');
  });
  $('#ai-unsave')?.addEventListener('click', () => {
    savedRecipes = savedRecipes.filter((s) => s.id !== savedId); store.set('savedRecipes', savedRecipes); renderSaved();
    closeRecipe(); toast('Ricetta eliminata');
  });
  $('#ai-again').addEventListener('click', () => { closeRecipe(); askRecipe(); });
  $('#rd-cooked').addEventListener('click', () => {
    const used = new Set(rec.ingredienti.map((x) => pantry.find((p) => p.id === x.pid)).filter(Boolean));
    consumeItems(used);
  });
}

function renderSaved() {
  const el = $('#ai-saved');
  if (!savedRecipes.length) { el.innerHTML = ''; return; }
  el.innerHTML = `<div class="saved-list"><div class="group-title" style="margin-top:0">⭐ Ricette salvate</div>${savedRecipes.map((s) => `
    <div class="saved-item" data-saved="${s.id}"><span>👨‍🍳</span><span class="grow">${esc(s.rec.titolo)}</span><span class="muted small">${esc(s.rec.tempo_minuti)} min</span></div>`).join('')}</div>`;
}
$('#ai-saved').addEventListener('click', (e) => {
  const it = e.target.closest('[data-saved]'); if (!it) return;
  const s = savedRecipes.find((x) => x.id === it.dataset.saved); if (s) openAiRecipe(s.rec, s.id);
});
$('#ai-chips').addEventListener('click', (e) => {
  const c = e.target.closest('[data-p]'); if (!c) return;
  $('#ai-prompt').value = c.dataset.p;
});
$('#btn-ai').addEventListener('click', askRecipe);

/* ================= Impostazioni ================= */
$('#btn-settings').addEventListener('click', openSettings);
function openSettings() {
  $('#s-gemini').value = settings.geminiKey || '';
  $('#s-basics').checked = settings.basics; $('#s-email').value = settings.email;
  $('#settings').hidden = false; $('#sheet-backdrop').hidden = false;
}
// Toglie spazi e caratteri invisibili che il copia-incolla dal telefono può aggiungere
function cleanKey(k) { return (k || '').replace(/[^A-Za-z0-9_-]/g, ''); }
function keyProblem(raw) {
  if (!raw.trim()) return '';
  if (/[…]|\.\.\./.test(raw)) return 'La chiave contiene dei puntini: hai copiato la versione abbreviata. Su AI Studio apri la chiave e usa il pulsante "Copia".';
  const k = cleanKey(raw);
  if (!k.startsWith('AIza')) return 'La chiave deve iniziare con "AIza". Controlla di aver copiato quella giusta.';
  if (k.length !== 39) return `La chiave sembra incompleta (${k.length} caratteri invece di 39). Ricopiala con il pulsante "Copia" di AI Studio.`;
  return '';
}
$('#s-close').addEventListener('click', () => {
  const raw = $('#s-gemini').value;
  const problem = keyProblem(raw);
  if (problem && !confirm(problem + '\n\nSalvarla comunque?')) { $('#s-gemini').focus(); return; }
  const key = cleanKey(raw);
  if (key !== (settings.geminiKey || '')) { settings.geminiKey = key; settings.geminiModel = null; $('#ai-status').textContent = ''; }
  settings.basics = $('#s-basics').checked; settings.email = $('#s-email').value.trim();
  saveSettings(); quotaHit = false; closeSheet(); lastSearchVersion = -1;
});
$('#s-export').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify({ version: 2, pantry, savedRecipes }, null, 2)], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = `dispensa-${new Date().toISOString().slice(0, 10)}.json`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
$('#s-import').addEventListener('change', async (e) => {
  const file = e.target.files[0]; if (!file) return;
  try {
    const d = JSON.parse(await file.text());
    if (!Array.isArray(d.pantry)) throw new Error();
    if (!confirm(`Sostituire la dispensa attuale con ${d.pantry.length} prodotti dal backup?`)) return;
    pantry = d.pantry.filter((p) => p && p.id && p.name); savePantry();
    if (Array.isArray(d.savedRecipes)) { savedRecipes = d.savedRecipes.filter((s) => s?.rec?.titolo); store.set('savedRecipes', savedRecipes); renderSaved(); }
    toast('Backup importato');
  } catch { toast('File di backup non valido'); }
  e.target.value = '';
});
$('#s-clear').addEventListener('click', () => {
  if (confirm('Eliminare tutti i prodotti dalla dispensa?')) { pantry = []; savePantry(); closeSheet(); toast('Dispensa svuotata'); }
});

/* ================= Avvio ================= */
renderPantry();
renderFoods();
renderSaved();
