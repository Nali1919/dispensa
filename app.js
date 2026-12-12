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
  if (id === 'view-shop') renderShopping();
  if (typeof casaOnView === 'function') casaOnView(id);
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
      <div class="info" data-edit="${p.id}"><div class="name">${esc(p.name)}</div><div class="meta">${meta}${expBadge(p.exp)}${p.opened ? '<span class="badge warn">aperto</span>' : ''}</div></div>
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
    else if (confirm(`Togliere "${p.name}" dalla dispensa?`)) {
      pantry = pantry.filter((x) => x !== p); savePantry();
      if (confirm(`"${p.name}" è finito. Aggiungerlo alla lista della spesa?`)) {
        toast(addToShopping([p.name]) ? '🛒 Aggiunto alla lista della spesa' : 'Era già nella lista');
      }
    }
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
let foodTouched = false, expTouched = false;
$('#sf-food-search').addEventListener('input', (e) => {
  const list = fillFoodSelect(e.target.value);
  $('#sf-food').value = e.target.value.trim() && list.length ? list[0].id : '';
  foodTouched = true; applyEstimate();
});
$('#sf-food').addEventListener('change', () => { foodTouched = true; applyEstimate(); });
// mentre scrivi il nome, se non hai scelto tu l'alimento, prova a indovinarlo
$('#sf-name').addEventListener('input', (e) => {
  if (foodTouched) return;
  const f = mapProductToFood({}, e.target.value);
  $('#sf-food').value = f ? f.id : '';
  applyEstimate();
});
$('#sf-exp').addEventListener('input', () => { expTouched = true; $('#sf-exp-hint').textContent = ''; });

/* ---- Scadenza stimata ---- */
function shelfDays(foodId) { const f = FOOD_BY_ID[foodId]; if (!f) return null; return SHELF_BY_ID[f.id] ?? SHELF_BY_CAT[f.c] ?? null; }
function estimateExp(foodId) {
  const days = shelfDays(foodId); if (days == null) return null;
  const d = new Date(); d.setDate(d.getDate() + days); return isoDate(d);
}
function shelfLabel(days) {
  if (days >= 365) { const y = Math.round(days / 365); return y === 1 ? 'circa 1 anno' : `circa ${y} anni`; }
  if (days >= 60) return `circa ${Math.round(days / 30)} mesi`;
  return days === 1 ? '1 giorno' : `${days} giorni`;
}
// imposta la scadenza stimata se l'utente non l'ha scritta lui
function applyEstimate() {
  if (expTouched) return;
  const id = $('#sf-food').value, exp = estimateExp(id);
  $('#sf-exp').value = exp || '';
  $('#sf-exp-hint').textContent = exp ? `📅 Scadenza stimata (${shelfLabel(shelfDays(id))} per ${FOOD_BY_ID[id].it}): correggila se la confezione dice diversamente, o leggila con 📷.` : '';
}

/* ---- Data di scadenza letta da una foto (Gemini) ---- */
const EXP_SCHEMA = {
  type: 'OBJECT',
  properties: { trovata: { type: 'BOOLEAN' }, data: { type: 'STRING', nullable: true }, testo_letto: { type: 'STRING' } },
  required: ['trovata', 'testo_letto'],
};
async function readExpiryFromPhoto(file) {
  const img = await imageToBase64(file, 1400, 0.85);
  const r = await geminiJson({
    system: 'Leggi date di scadenza stampate su confezioni alimentari italiane. Rispondi solo con il JSON richiesto.',
    parts: [
      { inlineData: { mimeType: 'image/jpeg', data: img } },
      { text: `Oggi è il ${isoDate(new Date())}. Trova la data di scadenza ("da consumarsi entro", "da consumarsi preferibilmente entro", TMC, EXP, BB) e restituiscila in "data" nel formato AAAA-MM-GG.
- Se manca il giorno (es. 03/2027 o MAR 27) usa l'ultimo giorno del mese.
- Anno a due cifre: 20xx. Se manca l'anno, scegli la prima data futura.
- Ignora date di produzione e lotti. Se non trovi una data metti trovata=false e data=null.
In "testo_letto" riporta il testo della data così come lo vedi.` },
    ],
    schema: EXP_SCHEMA, temperature: 0,
  });
  return r.trovata && /^\d{4}-\d{2}-\d{2}$/.test(r.data || '') ? r : { ...r, trovata: false };
}
$('#sf-exp-photo').addEventListener('click', () => {
  if (!requireKey($('#sf-exp-hint'))) return;
  $('#sf-exp-file').click();
});
$('#sf-exp-file').addEventListener('change', async (e) => {
  const file = e.target.files[0]; e.target.value = ''; if (!file) return;
  const hint = $('#sf-exp-hint'), btn = $('#sf-exp-photo');
  btn.disabled = true; hint.textContent = '🔎 Leggo la data…';
  try {
    const r = await readExpiryFromPhoto(file);
    if (r.trovata) {
      $('#sf-exp').value = r.data; expTouched = true;
      hint.textContent = `✅ Letta dalla foto: "${r.testo_letto}". Controlla che sia giusta.`;
    } else hint.textContent = `Non ho trovato una data leggibile${r.testo_letto ? ` (ho letto: "${r.testo_letto}")` : ''}. Riprova avvicinandoti e con più luce.`;
  } catch (err) { hint.textContent = geminiErrorText(err); }
  finally { btn.disabled = false; }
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
  $('#sf-exp-hint').textContent = '';
  expTouched = !!item || !!d.exp; // in modifica non tocco la data esistente
  applyEstimate();
  const img = $('#sf-img'); if (d.img) { img.src = d.img; img.hidden = false; } else img.hidden = true;
  $('#sf-save').textContent = item ? 'Salva' : 'Aggiungi';
  $('#sf-delete').hidden = !item;
  sheetCtx.extra = { img: d.img || null, code: d.code || null };
  $('#sheet').hidden = false; $('#sheet-backdrop').hidden = false;
}
function closeSheet() { $('#sheet').hidden = true; $('#sheet-backdrop').hidden = true; $('#settings').hidden = true; $('#bulk').hidden = true; $('#csheet').hidden = true; sheetCtx = null; bulkCtx = null; }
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
  const wasNew = !sheetCtx.item;
  let ticked = [];
  if (!wasNew) Object.assign(sheetCtx.item, data);
  else { pantry.push({ id: newId(), ...data, ...sheetCtx.extra, added: Date.now() }); ticked = markBought(data); logPurchase(data); }
  savePantry(); closeSheet();
  toast(wasNew ? `✅ ${data.name} aggiunto${ticked.length ? ' · spuntato dalla lista della spesa' : ''}` : 'Modifiche salvate');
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
    const safe = /^\d{6,14}$/.test(code) ? code : '';
    $('#scan-status').innerHTML = 'Prodotto non presente in Open Food Facts: inserisci i dati a mano.' + (safe
      ? `<br><a href="https://it.openfoodfacts.org/cgi/product.pl?type=search_or_add&action=process&code=${safe}" target="_blank" rel="noopener">➕ Aggiungilo a Open Food Facts</a> <span class="muted small">(account gratuito, servono le foto di fronte, ingredienti e valori nutrizionali)</span>`
      : '');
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
      <div id="rd-nutri">${store.get('kcal:' + m.idMeal) ? nutriBox(store.get('kcal:' + m.idMeal), 4) : '<button class="btn secondary" id="rd-kcal">🔥 Stima calorie</button>'}</div>
      <h3>Ingredienti</h3>
      <ul class="ing-list">${ingHtml}</ul>
      <h3>Preparazione</h3>
      <div id="rd-note"></div>
      <ol class="steps" id="rd-steps"><li class="muted">Traduco la ricetta…</li></ol>
      <div class="row wrap">
        <button class="btn secondary" id="rd-orig">Mostra originale (inglese)</button>
        ${m.strYoutube ? `<a class="btn secondary" href="${esc(m.strYoutube)}" target="_blank" rel="noopener">▶️ Video</a>` : ''}
        ${r.miss.length ? `<button class="btn secondary" id="rd-shop">🛒 Mancanti in lista</button>` : ''}
      </div>
      <button class="btn primary full" style="margin-top:16px" id="rd-cooked">🍽️ L'ho cucinata: aggiorna la dispensa</button>
    </div>`;
  $('#recipe-detail').hidden = false; $('#recipe-detail').scrollTop = 0;
  document.body.style.overflow = 'hidden';

  const steps = splitSteps(m.strInstructions || '');
  $('#rd-orig').addEventListener('click', () => { renderSteps(steps); $('#rd-note').innerHTML = ''; });
  $('#rd-cooked').addEventListener('click', () => cooked(r));
  // le ricette del ricettario non hanno calorie: stima su richiesta, ricordata sul telefono
  $('#rd-kcal')?.addEventListener('click', async () => {
    const n = await estimateNutrition(m.strMeal, r.ings.map((x) => `${x.name}: ${x.measure}`), 4);
    if (n) store.set('kcal:' + m.idMeal, n);
  });
  $('#rd-shop')?.addEventListener('click', (e) => shopMissing(e.target, r.miss.map((x) => itName(x.name)), cachedTitle(m.strMeal)));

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

function shopMissing(btn, names, recipeTitle) {
  const n = addToShopping(names, 'per: ' + recipeTitle);
  btn.disabled = true; btn.textContent = '🛒 In lista';
  toast(n ? `🛒 ${n} ${n === 1 ? 'ingrediente aggiunto' : 'ingredienti aggiunti'} alla lista della spesa` : 'Erano già tutti nella lista');
}

function cooked(r) {
  const { byName } = ownedSets();
  const used = new Set();
  r.ings.forEach((x) => (byName[x.name.toLowerCase()] || []).forEach((p) => used.add(p)));
  consumeItems(used);
}
// "L'ho cucinata": per ogni prodotto si sceglie quanto è stato usato
function consumeItems(used) {
  if (!used.size) { toast('Nessun prodotto della dispensa da aggiornare'); return; }
  const items = [...used];
  const opt = (p, v, label, on) => `<label class="seg-opt"><input type="radio" name="u-${p.id}" value="${v}" ${on ? 'checked' : ''}><span>${label}</span></label>`;
  openCSheet(`
    <h2>🍽️ Quanto hai usato?</h2>
    <p class="muted small">Scegli per ogni prodotto. "Un po'" lo lascia in dispensa segnato come aperto.</p>
    ${items.map((p) => `<div class="use-row">
      <div class="use-name">${esc(p.name)} <span class="muted small">· ne hai ${p.qty}</span></div>
      <div class="seg">${opt(p, 'none', 'Niente')}${opt(p, 'part', "Un po'", p.qty === 1)}${p.qty > 1 ? opt(p, 'one', '−1', true) : ''}${opt(p, 'all', p.qty > 1 ? 'Tutto' : 'Finito')}</div>
    </div>`).join('')}
    <label class="check" style="margin-top:10px"><input type="checkbox" name="toshop" checked> Metti i prodotti finiti nella lista della spesa</label>
    ${sheetButtons(false, 'Aggiorna dispensa')}`, {
    submit(form) {
      const finished = [];
      items.forEach((p) => {
        const v = form.elements['u-' + p.id]?.value || 'none';
        if (v === 'part') p.opened = p.opened || new Date().toISOString().slice(0, 10);
        if (v === 'one') { p.qty -= 1; p.opened = null; }
        if (v === 'all') p.qty = 0;
        if (p.qty <= 0) finished.push(p);
      });
      pantry = pantry.filter((p) => p.qty > 0);
      savePantry(); closeRecipe();
      const n = finished.length && form.elements.toshop.checked ? addToShopping(finished.map((p) => p.name), 'finito') : 0;
      setTimeout(() => toast(`Dispensa aggiornata${n ? ` · ${n} in lista della spesa` : ''}. Buon appetito! 😋`, 3000), 50);
    },
  });
}

/* ================= Ricette su richiesta (Google Gemini) ================= */
const GEMINI = 'https://generativelanguage.googleapis.com/v1beta/';
let savedRecipes = store.get('savedRecipes', []);

class GeminiError extends Error {}

async function geminiFetch(path, key, body, timeoutMs = 40000) {
  // troppo tempo senza risposta: si considera il modello sovraccarico
  const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let r;
  try {
    r = await fetch(GEMINI + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'x-goog-api-key': key, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
  } catch (e) {
    if (e.name !== 'AbortError') throw e;
    const err = new GeminiError('Gemini non ha risposto in tempo'); err.status = 504; err.reason = 'TIMEOUT'; throw err;
  } finally { clearTimeout(timer); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) {
    const reason = d.error?.details?.find((x) => x.reason)?.reason || d.error?.status || '';
    const err = new GeminiError(d.error?.message || 'HTTP ' + r.status);
    err.status = r.status; err.reason = reason; err.details = d.error?.details || [];
    throw err;
  }
  return d;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Sceglie i due modelli gratuiti disponibili per questa chiave: Flash (migliore) e Flash-Lite (limite più alto).
// I nomi cambiano nel tempo, quindi si leggono dall'elenco dei modelli.
async function geminiModels(key, refresh) {
  if (!refresh && settings.geminiModels?.all) return settings.geminiModels;
  let d;
  try { d = await geminiFetch('models?pageSize=200', key); } catch (e) {
    // se l'elenco non è leggibile ma la chiave è buona, si usano i nomi "sempre aggiornati" di Google
    if (isKeyError(e) || e.status === 403 || e.status === 429 || !e.status) throw e;
    return { flash: 'gemini-flash-latest', lite: 'gemini-flash-lite-latest', all: ['gemini-flash-lite-latest', 'gemini-flash-latest'] };
  }
  // tutti i modelli Gemini che generano testo (niente immagini, audio, voce, embedding…)
  const usable = (d.models || []).filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
    .map((m) => m.name.replace(/^models\//, ''))
    .filter((n) => /^gemini/.test(n) && !/(image|tts|audio|live|thinking|exp|8b|embed|robotics|computer|native)/.test(n));
  const names = usable.filter((n) => /flash/.test(n));
  const ver = (n) => parseFloat((n.match(/(\d+(?:\.\d+)?)/) || [0, 0])[1]);
  const best = (arr, alias) => (arr.includes(alias) ? alias : (arr.filter((n) => !/preview/.test(n)).sort((a, b) => ver(b) - ver(a))[0] || arr[0] || null));
  // ordine per l'elenco: Flash-Lite, Flash, poi Pro; dentro ogni gruppo prima gli alias "latest", poi le versioni più nuove, le anteprime in fondo
  const group = (n) => (/lite/.test(n) ? 0 : /flash/.test(n) ? 1 : 2);
  const all = usable.sort((a, b) => group(a) - group(b) || /latest/.test(b) - /latest/.test(a) || /preview/.test(a) - /preview/.test(b) || ver(b) - ver(a));
  const m = {
    flash: best(names.filter((n) => !/lite/.test(n)), 'gemini-flash-latest'),
    lite: best(names.filter((n) => /lite/.test(n)), 'gemini-flash-lite-latest'),
    all,
  };
  if (!m.flash && !m.lite) throw new GeminiError('Nessun modello Gemini disponibile per questa chiave.');
  settings.geminiModels = m; saveSettings();
  return m;
}

// Contatore giornaliero (indicativo, sul dispositivo) e stato "esaurito per oggi" di ciascun modello
function isoDate(d) { return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); }
// u.counts = richieste riuscite per modello, u.out = modelli col limite giornaliero esaurito
function geminiUsage() {
  const day = isoDate(new Date());
  const u = store.get('geminiUsage');
  return u && u.day === day && u.counts ? u : { day, counts: {}, out: {} };
}
function saveUsage(u) { store.set('geminiUsage', u); renderUsage(); }
const modelLabel = (n) => n.replace(/^gemini-/, '').replace(/-latest$/, '').replace(/-/g, ' ').replace(/\bflash\b/, 'Flash').replace(/\blite\b/, 'Lite').replace(/\bpro\b/, 'Pro') + (/-latest$/.test(n) ? ' (ultima versione)' : '');
function renderUsage() {
  const el = $('#s-usage'); if (!el) return;
  const u = geminiUsage();
  const parts = Object.entries(u.counts).map(([m, n]) => `${modelLabel(m)} ${n}${u.out[m] ? ' (esaurito)' : ''}`);
  Object.keys(u.out).filter((m) => !(m in u.counts)).forEach((m) => parts.push(`${modelLabel(m)} esaurito`));
  el.textContent = `Richieste Gemini oggi: ${parts.length ? parts.join(' · ') : 'nessuna'}. Conteggio indicativo, si azzera ogni giorno.`;
}
function isKeyError(e) { return e.reason === 'API_KEY_INVALID' || /API key (not valid|expired|invalid)/i.test(e.message || ''); }
function isDailyQuota(e) { return /PerDay|per day|daily/i.test(e.message + ' ' + JSON.stringify(e.details || [])); }

// Ordine dei modelli da provare: quello scelto nelle impostazioni (se c'è), poi
// solo testo → prima Flash-Lite (veloce, limite alto); con foto → prima Flash (legge meglio);
// poi gli altri modelli Flash disponibili come riserva se i primi sono sovraccarichi.
function modelChain(models, hasImage) {
  const pref = settings.geminiPreferred;
  const base = hasImage ? [models.flash, models.lite] : [models.lite, models.flash];
  const spare = (models.all || []).filter((n) => /flash/.test(n));
  const chain = [...new Set([pref, ...base, ...spare].filter(Boolean))];
  return chain.slice(0, 5);
}

// Una richiesta a Gemini, con passaggio automatico ad altri modelli gratuiti se uno è sovraccarico o esaurito
async function geminiGenerate(body) {
  const key = cleanKey(settings.geminiKey);
  if (!key) { const e = new GeminiError('Chiave mancante'); e.reason = 'NOKEY'; throw e; }
  let models = await geminiModels(key), refreshed = false, lastErr = null, overloaded = 0;
  const u = geminiUsage();
  const hasImage = (body.contents || []).some((c) => (c.parts || []).some((p) => p.inlineData));
  const chain = () => modelChain(models, hasImage).filter((m) => !u.out[m]);
  const deadline = Date.now() + 75000; // oltre questo tempo totale si smette di provare altri modelli
  for (let list = chain(), i = 0; i < list.length; i++) {
    const model = list[i], last = i === list.length - 1;
    // il primo modello ha più tempo; le riserve meno, così il totale resta ragionevole
    const timeout = Math.max(8000, Math.min(i === 0 ? 35000 : 20000, deadline - Date.now()));
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const d = await geminiFetch(`models/${model}:generateContent`, key, body, timeout);
        u.counts[model] = (u.counts[model] || 0) + 1; saveUsage(u);
        return d;
      } catch (e) {
        lastErr = e; e.model = model;
        if (e.status === 404 && !refreshed) { refreshed = true; models = await geminiModels(key, true); list = chain(); i = -1; break; }
        if (e.status === 404) break; // modello sparito: si prova il prossimo
        if (e.status === 429) { if (isDailyQuota(e)) { u.out[model] = true; saveUsage(u); } break; }
        if (e.status >= 500) {
          overloaded++;
          if (!last && Date.now() < deadline - 5000) break; // sovraccarico: subito il prossimo modello
          if (attempt < 1 && e.reason !== 'TIMEOUT') { await sleep(1500); continue; }
          e.reason = e.reason || 'OVERLOADED'; e.overloaded = overloaded; throw e;
        }
        // un modello che rifiuta la richiesta (non la chiave) non deve bloccare: si prova il prossimo
        if ([400, 401, 403].includes(e.status) && !isKeyError(e) && !last) break;
        throw e;
      }
    }
    if (Date.now() > deadline) break;
  }
  if (lastErr && !(lastErr.status === 429 && isDailyQuota(lastErr))) { lastErr.overloaded = overloaded; throw lastErr; }
  const e = new GeminiError('Limite giornaliero esaurito'); e.status = 429; e.reason = 'DAILY_OUT'; throw e;
}

// Richiesta con risposta JSON strutturata (testo e/o immagini)
async function geminiJson({ system, parts, schema, temperature = 0.4 }) {
  const d = await geminiGenerate({
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: 'user', parts }],
    generationConfig: { responseMimeType: 'application/json', responseSchema: schema, temperature },
  });
  const text = d.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  if (!text) throw new GeminiError(d.promptFeedback?.blockReason ? 'richiesta bloccata dai filtri di Gemini, prova a riformularla.' : 'risposta vuota, riprova.');
  return JSON.parse(text);
}

// Mostra il messaggio "inserisci la chiave" se manca; restituisce true se c'è
function requireKey(statusEl) {
  if (cleanKey(settings.geminiKey)) return true;
  statusEl.innerHTML = 'Per usare questa funzione inserisci la tua chiave gratuita di Google Gemini nelle <a href="#" class="go-settings">impostazioni ⚙️</a>.';
  statusEl.querySelector('.go-settings').addEventListener('click', (e) => { e.preventDefault(); openSettings(); });
  return false;
}

// Riduce una foto (lato massimo maxSide) e la restituisce in base64 JPEG, per inviarla velocemente
function imageToBase64(file, maxSide = 1600, quality = 0.82) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const s = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', quality).split(',')[1]);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Immagine non leggibile')); };
    img.src = url;
  });
}

// Valori nutrizionali stimati per UNA porzione
const NUTRI_SCHEMA = {
  type: 'OBJECT',
  properties: {
    kcal: { type: 'INTEGER' },
    proteine_g: { type: 'INTEGER' },
    carboidrati_g: { type: 'INTEGER' },
    grassi_g: { type: 'INTEGER' },
  },
  required: ['kcal', 'proteine_g', 'carboidrati_g', 'grassi_g'],
};
function nutriBox(n, porzioni) {
  if (!n || !(n.kcal > 0)) return '';
  return `<div class="nutri">
    <div class="nutri-k"><b>🔥 ${n.kcal}</b> kcal<small>a porzione${porzioni > 1 ? ` · ${n.kcal * porzioni} in tutto` : ''}</small></div>
    <div class="nutri-m"><span><b>${n.proteine_g} g</b>proteine</span><span><b>${n.carboidrati_g} g</b>carboidrati</span><span><b>${n.grassi_g} g</b>grassi</span></div>
    <small class="muted">Stima indicativa calcolata dagli ingredienti.</small>
  </div>`;
}
// Stima calorie su richiesta (ricettario o ricette vecchie): scrive il risultato in #rd-nutri
async function estimateNutrition(title, ingredients, porzioni) {
  const box = $('#rd-nutri');
  const st = document.createElement('p'); st.className = 'muted small';
  if (!requireKey(st)) { box.replaceChildren(st); return null; }
  const btn = box.querySelector('button'); if (btn) { btn.disabled = true; btn.textContent = '🔥 Calcolo…'; }
  try {
    const n = await geminiJson({
      system: 'Sei un nutrizionista. Stima in modo realistico i valori nutrizionali di UNA porzione della ricetta, partendo dagli ingredienti e dalle quantità (anche in inglese o in unità americane). Interi arrotondati.',
      parts: [{ text: `Ricetta: ${title}\nPorzioni: ${porzioni || 'stimale tu (di solito 4)'}\nIngredienti:\n${ingredients.join('\n')}` }],
      schema: NUTRI_SCHEMA, temperature: 0.2,
    });
    if (!(n.kcal > 0)) throw new GeminiError('stima non disponibile, riprova.');
    box.innerHTML = nutriBox(n, porzioni);
    return n;
  } catch (e) {
    if (btn) { btn.disabled = false; btn.textContent = '🔥 Stima calorie'; }
    st.textContent = geminiErrorText(e); box.append(st);
    return null;
  }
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
    nutrizione: NUTRI_SCHEMA,
  },
  required: ['titolo', 'descrizione', 'porzioni', 'tempo_minuti', 'difficolta', 'ingredienti', 'passaggi', 'nutrizione'],
};

function buildPrompt(request, people, onlyOwned, buyRule) {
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
      : buyRule || 'Puoi aggiungere al massimo 3 ingredienti da comprare, solo se migliorano davvero il piatto.',
    '',
    `RICHIESTA: ${request || 'Proponi tu la ricetta migliore con quello che ho, privilegiando ciò che scade prima.'}`,
  ].join('\n');
}

const AI_SYSTEM = `Sei uno chef casalingo italiano esperto. Crei ricette realistiche e collaudate, in italiano, con dosi precise in unità italiane (g, ml, cucchiai, q.b.).
Regole:
- Usa per quanto possibile gli ingredienti della dispensa, dando priorità a quelli che scadono prima. Non usare prodotti scaduti.
- Per ogni ingrediente indica "stato": "dispensa" se viene dalla dispensa (e metti in "rif_dispensa" il numero tra parentesi quadre), "base" per gli ingredienti sempre disponibili, "da_comprare" per tutto il resto.
- Non dichiarare mai "dispensa" un ingrediente che non è nell'elenco. Uova, burro, aglio, cipolla, farina, zucchero, latte, formaggi, erbe e spezie NON sono "base": se non sono in dispensa sono "da_comprare".
- Passaggi chiari e numerabili, uno per elemento, senza numerazione nel testo.
- "consiglio": un suggerimento breve (variante, conservazione o abbinamento).
- "nutrizione": stima realistica per UNA porzione (kcal, proteine, carboidrati, grassi in grammi), calcolata dalle quantità degli ingredienti, olio compreso.
- Se la richiesta non riguarda la cucina, proponi comunque una ricetta adatta alla dispensa.`;

/* ---- Verifica locale di "ce l'hai": non ci si fida di quello che dichiara Gemini ---- */
// parole che descrivono e non distinguono l'ingrediente
const ING_STOP = new Set(('di del della dello dei degli delle al alla allo ai agli alle con e ed in da per q.b qb un una uno ' +
  'fresco fresca freschi fresche bio biologico biologica intero intera interi grattugiato grattugiata tritato tritata tritati ' +
  'macinato macinata extra vergine extravergine grande grandi piccolo piccola piccoli medio media medie corta corti lunga lunghi ' +
  'tipo qualita classico classica naturale confezione g kg ml cl l pz spicchio spicchi foglie foglia mazzetto cucchiaio cucchiai').split(' '));
function ingStems(s) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .split(/[^a-z]+/).filter((w) => w.length >= 3 && !ING_STOP.has(w))
    .map((w) => (w.length >= 4 ? w.replace(/[aeiou]+$/, '').replace(/([cg])h$/, '$1') : w));
}
const BASIC_STEMS = new Set(['sal', 'pep', 'ol', 'acq']);
function isBasicIng(name) {
  if (!settings.basics) return false;
  const w = ingStems(name);
  return w.length > 0 && BASIC_STEMS.has(w[0]) && w.every((x) => BASIC_STEMS.has(x) || ['ner', 'gross', 'fin', 'oliv', 'marin', 'cald', 'fredd', 'tiepid', 'bollent'].includes(x));
}
function pantryStems(p) { return new Set(ingStems(`${p.name} ${FOOD_BY_ID[p.foodId]?.it || ''}`)); }
// stretto: tutte le parole significative dell'ingrediente si ritrovano nel prodotto ("pomodori secchi" ≠ "pomodori")
function pantryMatch(name) {
  const w = ingStems(name); if (!w.length) return null;
  const p = pantry.find((it) => { const s = pantryStems(it); return w.every((x) => s.has(x)); });
  return p ? p.id : null;
}
// stato verificato di un ingrediente: rif = numero della dispensa indicato da Gemini (può essere sbagliato)
function checkIngredient(name, rif, snapshot) {
  if (isBasicIng(name)) return { stato: 'base', pid: null };
  const id = Number.isInteger(rif) ? snapshot[rif] : null;
  const ref = id && pantry.find((p) => p.id === id);
  // il riferimento vale solo se il prodotto indicato ha almeno una parola in comune con l'ingrediente
  if (ref) { const s = pantryStems(ref); if (ingStems(name).some((x) => s.has(x))) return { stato: 'dispensa', pid: ref.id }; }
  const pid = pantryMatch(name);
  return pid ? { stato: 'dispensa', pid } : { stato: 'da_comprare', pid: null };
}

// cosa manca davvero per un'idea: ingredienti verificati + quelli che Gemini dice di comprare (senza doppioni)
function ideaMissing(idea, snapshot) {
  const out = [], seen = new Set();
  const add = (n) => { const k = ingStems(n).join(' ') || String(n).toLowerCase(); if (!seen.has(k)) { seen.add(k); out.push(n); } };
  (idea.ingredienti || []).forEach((x) => { if (x?.nome && checkIngredient(x.nome, x.rif_dispensa, snapshot).stato === 'da_comprare') add(x.nome); });
  (idea.da_comprare || []).forEach((n) => { if (n && !isBasicIng(n) && !pantryMatch(n)) add(n); });
  return out;
}

// collega gli ingredienti agli elementi della dispensa (per "L'ho cucinata") e corregge gli stati sbagliati
function linkIngredients(rec, snapshot) {
  if (!Array.isArray(rec?.ingredienti) || !Array.isArray(rec?.passaggi)) throw new GeminiError('risposta incompleta, riprova.');
  rec.ingredienti.forEach((x) => {
    const c = checkIngredient(x.nome, x.rif_dispensa, snapshot);
    x.pid = c.pid; x.stato = c.stato;
    delete x.rif_dispensa;
  });
  rec.creata = Date.now();
  return rec;
}

/* ---- Conversazione con lo chef: prima idee brevi, poi la ricetta di quella scelta ---- */
const IDEAS_SCHEMA = {
  type: 'OBJECT',
  properties: {
    modo: { type: 'STRING', enum: ['idee', 'ricetta'] },
    messaggio: { type: 'STRING', nullable: true },
    idee: {
      type: 'ARRAY', minItems: 1,
      items: {
        type: 'OBJECT',
        properties: {
          titolo: { type: 'STRING' },
          descrizione: { type: 'STRING' },
          tempo_minuti: { type: 'INTEGER' },
          difficolta: { type: 'STRING', enum: ['facile', 'media', 'difficile'] },
          ingredienti: {
            type: 'ARRAY', minItems: 1,
            items: { type: 'OBJECT', properties: { nome: { type: 'STRING' }, rif_dispensa: { type: 'INTEGER', nullable: true } }, required: ['nome'] },
          },
          da_comprare: { type: 'ARRAY', items: { type: 'STRING' } },
          usa_in_scadenza: { type: 'ARRAY', items: { type: 'STRING' } },
          kcal_porzione: { type: 'INTEGER' },
        },
        required: ['titolo', 'descrizione', 'tempo_minuti', 'difficolta', 'ingredienti', 'da_comprare', 'kcal_porzione'],
      },
    },
  },
  required: ['modo', 'messaggio', 'idee'],
};
const IDEAS_SYSTEM = `${AI_SYSTEM}
Stai conversando con l'utente per decidere cosa cucinare.
- Se la richiesta è generica ("cosa posso fare stasera", "un'idea per cena", "qualcosa di leggero"), rispondi con modo "idee": 4 proposte DIVERSE tra loro (per tipo di piatto, tempo, ingrediente principale), ciascuna con titolo, una riga di descrizione invitante, tempo, difficoltà, "da_comprare" (nomi degli ingredienti che mancano, vuoto se ha tutto) e "usa_in_scadenza" (nomi dei prodotti in scadenza che usa). Metti prima le idee che usano ciò che scade prima e richiedono meno acquisti. "messaggio": una frase breve e amichevole.
- Se l'utente nomina un piatto preciso (es. "carbonara per 2"), rispondi con modo "ricetta" e metti in "idee" UNA sola idea: quel piatto.
- In ogni idea "ingredienti" elenca TUTTI gli ingredienti necessari (nomi brevi in italiano, es. "uova", "parmigiano"), ciascuno con "rif_dispensa" = numero tra parentesi quadre se è in dispensa, altrimenti null.
- "idee" non deve mai essere vuoto.
- "kcal_porzione": stima realistica delle calorie di una porzione. "Più leggero" significa anche meno calorie.
- Se l'utente scarta le idee o chiede di cambiare ("più leggero", "senza forno", "più veloce", "altro"), proponi 4 idee NUOVE che rispettano la nuova richiesta e non ripetere quelle già proposte.`;

let chat = null; // { history: [...contents], ideas: [...], snapshot, people, onlyOwned }

function chatOptions() { return { people: +$('#ai-people').value, onlyOwned: $('#ai-only').checked }; }
function chatTurnText(text, first) {
  const { people, onlyOwned } = chatOptions();
  return first ? buildPrompt(text, people, onlyOwned) : `${text}\n(Persone: ${people}. ${onlyOwned ? 'Solo ingredienti della dispensa.' : 'Al massimo 3 ingredienti da comprare.'})`;
}

async function askRecipe(followUp) {
  const status = $('#ai-status');
  if (!requireKey(status)) return;
  const input = followUp ? $('#ai-refine') : $('#ai-prompt');
  const text = input.value.trim() || (followUp ? 'Proponimi altre idee diverse.' : 'Cosa posso fare stasera con quello che ho?');
  if (!followUp || !chat) chat = { history: [], ideas: [], snapshot: pantry.map((p) => p.id) };
  chat.history.push({ role: 'user', parts: [{ text: chatTurnText(text, chat.history.length === 0) }] });
  setChefBusy(true, followUp ? '👨‍🍳 Ci ripenso…' : '👨‍🍳 Lo chef sta pensando…');
  try {
    const d = await geminiGenerate({
      systemInstruction: { parts: [{ text: IDEAS_SYSTEM }] },
      contents: chat.history,
      generationConfig: { responseMimeType: 'application/json', responseSchema: IDEAS_SCHEMA, temperature: 0.9 },
    });
    const raw = d.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
    if (!raw) throw new GeminiError(d.promptFeedback?.blockReason ? 'richiesta bloccata dai filtri di Gemini, prova a riformularla.' : 'risposta vuota, riprova.');
    const res = JSON.parse(raw);
    chat.history.push({ role: 'model', parts: [{ text: raw }] });
    chefStatus('');
    if (followUp) input.value = '';
    if (!res.idee?.length) throw new GeminiError('nessuna idea ricevuta, riprova.');
    if (res.modo === 'ricetta' && !chat.ideas.length) {
      // piatto preciso: si va dritti alla ricetta completa
      await openIdea(res.idee[0], null, true);
      return;
    }
    res.idee.forEach((x) => { x.manca = ideaMissing(x, chat.snapshot); });
    chat.ideas = res.idee; chat.message = res.messaggio || '';
    chat.round = (chat.round || 0) + 1;
    renderIdeas();
    $('#ai-ideas').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (e) {
    chat.history.pop(); // la domanda senza risposta non resta nella conversazione
    if (!chat.history.length) chat = null;
    chefStatus(geminiErrorText(e));
  } finally {
    setChefBusy(false);
  }
}
function chefStatus(text) { $('#ai-status').textContent = text; const r = $('#ai-refine-status'); if (r) r.textContent = text; }
function setChefBusy(busy, msg) {
  ['#btn-ai', '#ai-refine-btn'].forEach((s) => { const b = $(s); if (b) b.disabled = busy; });
  document.querySelectorAll('[data-idea]').forEach((b) => { b.disabled = busy; });
  if (busy) chefStatus(msg);
}
function renderIdeas() {
  const el = $('#ai-ideas');
  if (!chat?.ideas?.length) { el.innerHTML = ''; return; }
  el.innerHTML = `
    <div class="group-title" style="margin-top:4px">💡 Idee per te${chat.round > 1 ? ` · giro ${chat.round}` : ''}</div>
    ${chat.message ? `<p class="muted small" style="margin:0 2px 8px">${esc(chat.message)}</p>` : ''}
    ${chat.ideas.map((x, i) => `
      <button class="idea" data-idea="${i}">
        <span class="idea-t">${esc(x.titolo)}</span>
        <span class="idea-d">${esc(x.descrizione)}</span>
        <span class="tags">
          <span class="badge ok">⏱ ${esc(x.tempo_minuti)} min</span>
          <span class="badge ok">${esc(x.difficolta)}</span>
          ${x.kcal_porzione > 0 ? `<span class="badge ok">🔥 ~${esc(x.kcal_porzione)} kcal</span>` : ''}
          <span class="badge ${(x.manca || x.da_comprare)?.length ? 'warn' : 'ok'}">${(x.manca || x.da_comprare)?.length ? '🛒 manca: ' + esc((x.manca || x.da_comprare).join(', ')) : '✅ hai tutto'}</span>
          ${x.usa_in_scadenza?.length ? `<span class="badge bad">⏰ usa ${esc(x.usa_in_scadenza.join(', '))}</span>` : ''}
        </span>
        <span class="idea-go">Ricetta ›</span>
      </button>`).join('')}
    <form id="ai-refine-form" class="refine" autocomplete="off">
      <label class="small muted" for="ai-refine">Non ti convince? Dimmi cosa vorresti</label>
      <div class="row">
        <input id="ai-refine" class="grow" placeholder="Es. più leggero, senza forno, in 15 minuti">
        <button class="btn primary" id="ai-refine-btn">Chiedi</button>
      </div>
      <div class="chips" style="margin-top:6px">
        ${['Più leggero', 'Più veloce', 'Senza forno', 'Più sostanzioso', 'Altre idee'].map((c) => `<button type="button" class="chip" data-refine="${c}">${c}</button>`).join('')}
      </div>
      <p id="ai-refine-status" class="muted small"></p>
      <button type="button" class="btn secondary full" id="ai-reset">↺ Ricomincia da capo</button>
    </form>`;
}
$('#ai-ideas').addEventListener('click', async (e) => {
  const chip = e.target.closest('[data-refine]');
  if (chip) { $('#ai-refine').value = chip.dataset.refine; askRecipe(true); return; }
  if (e.target.closest('#ai-reset')) { chat = null; renderIdeas(); $('#ai-prompt').focus(); return; }
  const b = e.target.closest('[data-idea]'); if (!b) return;
  openIdea(chat.ideas[+b.dataset.idea], b);
});
$('#ai-ideas').addEventListener('submit', (e) => { e.preventDefault(); askRecipe(true); });

// Ricetta completa dell'idea scelta (ricordata, così riaprirla non costa un'altra richiesta)
// direct = piatto chiesto per nome: niente lista di idee da mostrare
async function openIdea(idea, btn, direct) {
  if (idea.rec) { openAiRecipe(idea.rec); return; }
  const { people, onlyOwned } = chatOptions();
  const snapshot = chat.snapshot;
  const wishes = chat.history.filter((h) => h.role === 'user').slice(1).map((h) => h.parts[0].text.split('\n(')[0]);
  const request = `Ricetta completa di "${idea.titolo}": ${idea.descrizione}${wishes.length ? `\nTieni conto di queste richieste: ${wishes.join('; ')}.` : ''}`;
  if (direct) { chat = null; renderIdeas(); }
  setChefBusy(true, `👨‍🍳 Preparo la ricetta di ${idea.titolo}…`);
  const go = btn?.querySelector('.idea-go'); if (go) go.textContent = '…';
  try {
    const rec = linkIngredients(await geminiJson({ system: AI_SYSTEM, parts: [{ text: buildPrompt(request, people, onlyOwned) }], schema: AI_SCHEMA, temperature: 0.6 }), snapshot);
    rec.richiesta = idea.titolo;
    idea.rec = rec;
    chefStatus('');
    openAiRecipe(rec);
  } catch (err) {
    chefStatus(geminiErrorText(err));
  } finally {
    setChefBusy(false);
    if (go) go.textContent = 'Ricetta ›';
  }
}

function geminiErrorText(e) {
  if (e instanceof SyntaxError) return 'Gemini ha risposto in modo inatteso. Riprova.';
  if (!(e instanceof GeminiError)) {
    if (navigator.onLine === false) return 'Sei offline: controlla la connessione.';
    if (/header|ISO-8859|non ISO/i.test(e.message)) return 'La chiave contiene caratteri non validi: reincollala nelle impostazioni ⚙️.';
    return 'Impossibile contattare Gemini (' + (e.message || e) + '). Se usi un blocco pubblicità o una VPN, prova a disattivarli.';
  }
  if (e.reason === 'NOKEY') return 'Inserisci la chiave gratuita di Gemini nelle impostazioni ⚙️.';
  if (isKeyError(e) && keyLostDot(settings.geminiKey)) return KEY_DOT_MSG.replace('qui.', 'nelle impostazioni ⚙️.');
  if (isKeyError(e)) return `La chiave Gemini non è accettata da Google (${e.message}). Apri le impostazioni ⚙️ e usa "Prova la chiave".`;
  if (e.reason === 'DAILY_OUT') return 'Limite gratuito di oggi esaurito su tutti i modelli disponibili. Riprova domani (nessun costo).';
  if (e.status >= 500 && e.overloaded > 1) return `Gemini è sovraccarico: ho provato ${e.overloaded} modelli e nessuno ha risposto. Riprova tra un minuto, oppure scegli un altro modello in ⚙️ Impostazioni.`;
  if (e.status === 429) return 'Troppe richieste ravvicinate: aspetta un minuto e riprova.';
  if (e.status === 403) return 'Gemini ha rifiutato la richiesta: verifica che la chiave sia attiva su aistudio.google.com.';
  if (e.status >= 500) return 'Gemini è sovraccarico in questo momento: riprova tra poco, oppure scegli un altro modello in ⚙️ Impostazioni.';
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
      <div id="rd-nutri">${rec.nutrizione ? nutriBox(rec.nutrizione, rec.porzioni) : '<button class="btn secondary" id="rd-kcal">🔥 Stima calorie</button>'}</div>
      <div class="row wrap media-links">
        <a class="btn secondary" target="_blank" rel="noopener" href="https://www.google.com/search?tbm=isch&q=${encodeURIComponent(rec.titolo + ' ricetta')}">📷 Vedi foto</a>
        <a class="btn secondary" target="_blank" rel="noopener" href="https://www.youtube.com/results?search_query=${encodeURIComponent(rec.titolo + ' ricetta')}">▶️ Video</a>
      </div>
      <h3>Ingredienti</h3>
      <ul class="ing-list">${rec.ingredienti.map((x) => `<li class="${x.stato === 'da_comprare' ? 'miss' : ''}"><span class="mark">${label[x.stato] || '•'}</span><span class="nm">${esc(x.nome)}</span><span class="meas">${esc(x.quantita)}</span></li>`).join('')}</ul>
      <h3>Preparazione</h3>
      <ol class="steps">${rec.passaggi.map((s, i) => `<li>${esc(s)} <button class="step-ask" data-step="${i}" aria-label="Chiedi allo chef su questo passaggio">❓</button></li>`).join('')}</ol>
      ${rec.consiglio ? `<div class="note">💡 ${esc(rec.consiglio)}</div>` : ''}
      <h3 id="cook-title">👨‍🍳 Hai dubbi? Chiedi allo chef</h3>
      <p class="muted small" style="margin-top:-4px">Fai domande su questa ricetta: cotture, sostituzioni, come capire quando è pronta. Tocca ❓ accanto a un passaggio per farti spiegare quello.</p>
      <div id="cook-chat"></div>
      <div class="chips" id="cook-chips">
        ${['Come capisco quando è pronto?', 'Posso sostituire un ingrediente?', 'Si può preparare in anticipo?', 'Come lo conservo?', 'Con cosa lo abbino?'].map((q) => `<button type="button" class="chip" data-q="${esc(q)}">${esc(q)}</button>`).join('')}
      </div>
      <form id="cook-form" class="row" autocomplete="off" style="margin-top:8px">
        <input id="cook-q" class="grow" placeholder="Es. quanto deve cuocere il sugo?" style="margin:0">
        <button class="btn primary" id="cook-btn">Chiedi</button>
      </form>
      <p id="cook-status" class="muted small"></p>
      <p class="muted small">Ricetta creata dall'intelligenza artificiale: controlla dosi e cotture con buon senso.</p>
      <div class="row wrap">
        ${savedId ? `<button class="btn danger" id="ai-unsave">🗑 Elimina dai salvati</button>` : `<button class="btn secondary" id="ai-save">⭐ Salva ricetta</button>`}
        ${savedId ? '' : `<button class="btn secondary" id="ai-again">${chat?.ideas?.length ? '💡 Torna alle idee' : '🔄 Un\'altra'}</button>`}
        ${toBuy ? `<button class="btn secondary" id="ai-shop">🛒 Mancanti in lista</button>` : ''}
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
  $('#ai-again')?.addEventListener('click', () => {
    closeRecipe();
    if (chat?.ideas?.length) $('#ai-ideas').scrollIntoView({ block: 'start' });
    else askRecipe();
  });
  $('#ai-shop')?.addEventListener('click', (e) => shopMissing(e.target, rec.ingredienti.filter((x) => x.stato === 'da_comprare').map((x) => x.nome), rec.titolo));
  $('#rd-cooked').addEventListener('click', () => {
    const used = new Set(rec.ingredienti.map((x) => pantry.find((p) => p.id === x.pid)).filter(Boolean));
    consumeItems(used);
  });
  // ricette salvate prima delle calorie: stima su richiesta
  $('#rd-kcal')?.addEventListener('click', async () => {
    const n = await estimateNutrition(rec.titolo, rec.ingredienti.map((x) => `${x.nome}: ${x.quantita}`), rec.porzioni);
    if (!n || currentRecipe !== rec) return;
    rec.nutrizione = n;
    if (savedRecipes.some((s) => s.rec === rec)) store.set('savedRecipes', savedRecipes);
  });
  // domande allo chef su questa ricetta
  renderCookChat(rec);
  const ask = (q) => { $('#cook-q').value = q; askAboutRecipe(rec); };
  $('#cook-chips').addEventListener('click', (e) => { const c = e.target.closest('[data-q]'); if (c) ask(c.dataset.q); });
  $('#rd-body .steps').addEventListener('click', (e) => {
    const b = e.target.closest('[data-step]'); if (!b) return;
    const i = +b.dataset.step;
    ask(`Spiegami meglio il passaggio ${i + 1}: "${rec.passaggi[i]}". Come lo faccio bene e come capisco che è fatto?`);
    $('#cook-title').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  $('#cook-form').addEventListener('submit', (e) => { e.preventDefault(); askAboutRecipe(rec); });
}

/* ---- Domande allo chef su una ricetta (le risposte restano con la ricetta) ---- */
const COOK_SYSTEM = `Sei uno chef casalingo italiano che aiuta l'utente mentre prepara la ricetta qui sotto.
Rispondi in italiano, pratico e breve: al massimo 6-8 frasi o un breve elenco. Dai tempi, fuoco/temperature, segnali per capire a che punto sei (colore, consistenza, profumo) e trucchi utili.
Per le sostituzioni proponi alternative realistiche e di' cosa cambia. Se serve sicurezza alimentare (carne, uova, conservazione), sii chiaro.
Formattazione: solo testo, elenchi con "- " e grassetto con **parola**. Niente titoli.
Se la domanda non riguarda la cucina, riporta gentilmente il discorso sulla ricetta.`;
function recipeAsText(rec) {
  return `RICETTA: ${rec.titolo} (${rec.porzioni} persone, ${rec.tempo_minuti} min, ${rec.difficolta})
${rec.descrizione || ''}
Ingredienti:
${rec.ingredienti.map((x) => `- ${x.nome}: ${x.quantita}`).join('\n')}
Preparazione:
${rec.passaggi.map((s, i) => `${i + 1}. ${s}`).join('\n')}`;
}
// testo semplice con elenchi "- " e **grassetto** -> HTML sicuro
function chefText(t) {
  return esc(t.trim()).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').split(/\n+/)
    .map((l) => (/^\s*[-•*]\s+/.test(l) ? `<li>${l.replace(/^\s*[-•*]\s+/, '')}</li>` : `<p>${l}</p>`)).join('')
    .replace(/(<li>.*?<\/li>)+/g, (m) => `<ul>${m}</ul>`);
}
function renderCookChat(rec) {
  const el = $('#cook-chat'); if (!el) return;
  el.innerHTML = (rec.domande || []).map((d) => `<div class="bubble me">${esc(d.q)}</div><div class="bubble chef">${chefText(d.a)}</div>`).join('');
}
async function askAboutRecipe(rec) {
  const input = $('#cook-q'), status = $('#cook-status');
  const q = input.value.trim(); if (!q) { input.focus(); return; }
  if (!requireKey(status)) return;
  rec.domande = rec.domande || [];
  const contents = [];
  rec.domande.forEach((d, i) => {
    contents.push({ role: 'user', parts: [{ text: i === 0 ? `${recipeAsText(rec)}\n\nDOMANDA: ${d.q}` : d.q }] });
    contents.push({ role: 'model', parts: [{ text: d.a }] });
  });
  contents.push({ role: 'user', parts: [{ text: rec.domande.length ? q : `${recipeAsText(rec)}\n\nDOMANDA: ${q}` }] });
  // mostra subito la domanda, con lo chef "che scrive"
  $('#cook-chat').insertAdjacentHTML('beforeend', `<div class="bubble me">${esc(q)}</div><div class="bubble chef typing">👨‍🍳 …</div>`);
  input.value = ''; status.textContent = '';
  $('#cook-btn').disabled = true;
  $('#cook-chat .typing').scrollIntoView({ behavior: 'smooth', block: 'center' });
  try {
    const d = await geminiGenerate({ systemInstruction: { parts: [{ text: COOK_SYSTEM }] }, contents, generationConfig: { temperature: 0.5, maxOutputTokens: 700 } });
    const a = d.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('').trim();
    if (!a) throw new GeminiError(d.promptFeedback?.blockReason ? 'domanda bloccata dai filtri di Gemini, prova a riformularla.' : 'risposta vuota, riprova.');
    if (currentRecipe !== rec) return;
    rec.domande.push({ q, a });
    if (savedRecipes.some((s) => s.rec === rec)) store.set('savedRecipes', savedRecipes); // resta con la ricetta salvata
    renderCookChat(rec);
    const bubbles = document.querySelectorAll('#cook-chat .bubble.chef');
    bubbles[bubbles.length - 1]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (e) {
    if (currentRecipe !== rec) return;
    renderCookChat(rec); input.value = q;
    status.textContent = geminiErrorText(e);
  } finally {
    const b = $('#cook-btn'); if (b) b.disabled = false;
  }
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
$('#btn-ai').addEventListener('click', () => askRecipe());

/* ================= Lista della spesa ================= */
let shopping = store.get('shopping', []);
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random()));
const norm = (s) => (s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
// stessa cosa? prima per alimento collegato, altrimenti per nome
function sameThing(a, b) {
  if (a.foodId && b.foodId) return a.foodId === b.foodId;
  const x = norm(a.name), y = norm(b.name);
  if (!x || !y) return false;
  if (x === y) return true;
  const [s, l] = x.length < y.length ? [x, y] : [y, x];
  return s.length >= 4 && (' ' + l + ' ').includes(' ' + s); // "uova" ⊂ "uova bio", ma "te" non ⊂ "latte"
}
function saveShopping() { store.set('shopping', shopping); renderShopping(); }

// storico acquisti (per i suggerimenti "ti serve di nuovo?"): chiave -> {name, foodId, n, last}
let buyLog = store.get('buyLog', null);
const buyKey = (x) => x.foodId || 'n:' + norm(x.name);
function logPurchase(item) {
  const k = buyKey(item), e = (buyLog[k] ||= { name: item.name, foodId: item.foodId || null, n: 0, last: 0 });
  e.n++; e.last = Date.now(); e.name = item.name; delete e.hidden;
  store.set('buyLog', buyLog);
}
if (!buyLog) { buyLog = {}; pantry.forEach((p) => { buyLog[buyKey(p)] = { name: p.name, foodId: p.foodId || null, n: 1, last: p.added || Date.now() }; }); store.set('buyLog', buyLog); }
function shopSuggestions() {
  const todo = shopping.filter((s) => !s.done);
  return Object.entries(buyLog)
    .filter(([, e]) => !e.hidden && !pantry.some((p) => sameThing(p, e)) && !todo.some((s) => sameThing(s, e)))
    .sort(([, a], [, b]) => b.n - a.n || b.last - a.last).slice(0, 10);
}
const AISLES = ['Frutta', 'Verdura', 'Pesce', 'Carne', 'Salumi', 'Latticini e uova', 'Colazione e snack', 'Dispensa', 'Condimenti e spezie', 'Frutta secca', 'Bevande', 'Surgelati'];
const AISLE_EMOJI = { Frutta: '🍎', Verdura: '🥦', Pesce: '🐟', Carne: '🥩', Salumi: '🥓', 'Latticini e uova': '🧀', 'Colazione e snack': '🥐', Dispensa: '🥫', 'Condimenti e spezie': '🧂', 'Frutta secca': '🥜', Bevande: '🥤', Surgelati: '🧊', Altro: '🛒' };

// aggiunge nomi alla lista (salta quelli già presenti e non spuntati); restituisce quanti ne ha aggiunti
function addToShopping(names, from) {
  let added = 0;
  for (const raw of names) {
    const name = String(raw || '').trim(); if (!name) continue;
    const item = { id: newId(), name, foodId: mapProductToFood({}, name)?.id || null, done: false, from: from || '', added: Date.now() };
    if (shopping.some((s) => !s.done && sameThing(s, item))) continue;
    shopping.push(item); added++;
  }
  if (added) saveShopping();
  return added;
}
// quando un prodotto entra in dispensa, spunta la voce corrispondente della lista
function markBought(prod) {
  const hits = shopping.filter((s) => !s.done && sameThing(s, prod));
  hits.forEach((s) => { s.done = true; s.doneAt = Date.now(); });
  if (hits.length) saveShopping();
  return hits.map((s) => s.name);
}

function renderShopping() {
  const todo = shopping.filter((s) => !s.done), done = shopping.filter((s) => s.done);
  const badge = $('#shop-badge');
  badge.hidden = !todo.length; badge.textContent = todo.length;
  const row = (s) => {
    const f = FOOD_BY_ID[s.foodId];
    return `<div class="shop-item ${s.done ? 'done' : ''}" data-shop="${s.id}">
      <span class="box">${s.done ? '✓' : ''}</span>
      <span>${f ? f.e : '🛒'}</span>
      <span class="txt"><div class="nm">${esc(s.name)}</div>${s.from ? `<div class="from">${esc(s.from)}</div>` : ''}</span>
      <button class="x" data-del="${s.id}" aria-label="Elimina">✕</button>
    </div>`;
  };
  $('#shop-list').innerHTML = !shopping.length
    ? `<div class="empty"><div class="big-emoji">🛒</div><p>La lista è vuota.<br>Aggiungi voci qui sopra o dagli ingredienti mancanti di una ricetta.</p></div>`
    : (todo.length ? `<div class="group-title">Da comprare (${todo.length})</div>${aisleGroups(todo).map(([a, list]) => `<div class="aisle">${AISLE_EMOJI[a] || '🛒'} ${esc(a)}</div>${list.map(row).join('')}`).join('')}` : '<p class="muted" style="text-align:center">Hai preso tutto! 🎉</p>') +
      (done.length ? `<div class="group-title">Nel carrello (${done.length})</div>${done.map(row).join('')}` : '');
  $('#shop-actions').hidden = !shopping.length;
  $('#shop-to-pantry').hidden = !done.length;
  $('#shop-clear').hidden = !done.length;
  const sug = shopSuggestions();
  $('#shop-suggest').innerHTML = sug.length ? `<div class="card"><h2 style="font-size:1rem">🔁 Ti serve di nuovo?</h2>
    <p class="muted small" style="margin-top:0">Cose che compri e che ora non hai. Tocca per aggiungerle, ✕ per non vederle più.</p>
    <div class="chips">${sug.map(([k, e]) => `<span class="chip sug"><button type="button" data-sug="${esc(k)}">${FOOD_BY_ID[e.foodId]?.e || '🛒'} ${esc(e.name)}${e.n > 1 ? ` <small>×${e.n}</small>` : ''}</button><button type="button" class="x" data-sug-hide="${esc(k)}" aria-label="Non suggerire">✕</button></span>`).join('')}</div></div>` : '';
}
// raggruppa per reparto, nell'ordine in cui si gira il supermercato
function aisleGroups(list) {
  const g = {};
  list.forEach((s) => { const a = FOOD_BY_ID[s.foodId]?.c || 'Altro'; (g[a] ||= []).push(s); });
  return [...AISLES, 'Altro'].filter((a) => g[a]).map((a) => [a, g[a]]);
}
$('#shop-suggest').addEventListener('click', (e) => {
  const add = e.target.closest('[data-sug]'), hide = e.target.closest('[data-sug-hide]');
  if (add) { const x = buyLog[add.dataset.sug]; if (x) { addToShopping([x.name], 'di solito lo compri'); toast(`🛒 ${x.name} in lista`); } }
  if (hide) { const x = buyLog[hide.dataset.sugHide]; if (x) { x.hidden = true; store.set('buyLog', buyLog); renderShopping(); } }
});
$('#shop-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const v = $('#shop-input').value.trim(); if (!v) return;
  // più voci separate da virgola: "latte, uova, pane"
  const n = addToShopping(v.split(/[,;\n]/), '');
  $('#shop-input').value = '';
  if (!n) toast('Già presente nella lista');
});
$('#shop-list').addEventListener('click', (e) => {
  const del = e.target.closest('[data-del]');
  if (del) { shopping = shopping.filter((s) => s.id !== del.dataset.del); saveShopping(); return; }
  const it = e.target.closest('[data-shop]'); if (!it) return;
  const s = shopping.find((x) => x.id === it.dataset.shop);
  s.done = !s.done; s.doneAt = s.done ? Date.now() : null; saveShopping();
});
$('#shop-clear').addEventListener('click', () => { shopping = shopping.filter((s) => !s.done); saveShopping(); });
$('#shop-share').addEventListener('click', async () => {
  const todo = shopping.filter((s) => !s.done);
  if (!todo.length) { toast('Niente da comprare'); return; }
  const text = '🛒 Lista della spesa\n' + aisleGroups(todo).map(([a, l]) => `\n${AISLE_EMOJI[a] || ''} ${a}\n` + l.map((s) => '• ' + s.name).join('\n')).join('\n');
  try {
    if (navigator.share) await navigator.share({ title: 'Lista della spesa', text });
    else { await navigator.clipboard.writeText(text); toast('Lista copiata: incollala dove vuoi'); }
  } catch (err) { if (err?.name !== 'AbortError') toast('Condivisione non riuscita'); }
});
$('#shop-to-pantry').addEventListener('click', () => {
  const done = shopping.filter((s) => s.done);
  openBulk({
    title: 'Metti in dispensa', sub: 'I prodotti spuntati nella lista. Controlla e conferma.',
    rows: done.map((s) => ({ name: s.name, foodId: s.foodId, qty: 1, ref: s.id })),
    onSaved: (rows) => { const ids = new Set(rows.map((r) => r.ref)); shopping = shopping.filter((s) => !ids.has(s.id)); saveShopping(); },
  });
});

/* ================= Conferma di più prodotti ================= */
let bulkCtx = null;
const FOOD_OPTIONS = NONE_OPTION + [...new Set(FOODS.map((f) => f.c))].map((c) => `<optgroup label="${c}">${FOODS.filter((f) => f.c === c).sort((a, b) => a.it.localeCompare(b.it)).map((f) => `<option value="${f.id}">${f.e} ${esc(f.it)}</option>`).join('')}</optgroup>`).join('');

function openBulk({ title, sub, rows, onSaved }) {
  bulkCtx = { rows: rows.map((r) => ({ on: true, ...r, qty: r.qty || 1, exp: r.exp || estimateExp(r.foodId) || '', expTouched: !!r.exp })), onSaved };
  $('#bulk-title').textContent = title; $('#bulk-sub').textContent = sub || '';
  $('#bulk-list').innerHTML = bulkCtx.rows.map((r, i) => `
    <div class="bulk-item" data-i="${i}">
      <div class="bulk-top"><input type="checkbox" data-f="on" checked aria-label="Includi"><input data-f="name" value="${esc(r.name)}"></div>
      <div class="bulk-bottom">
        <select data-f="food" aria-label="Alimento">${FOOD_OPTIONS}</select>
        <input data-f="qty" type="number" min="1" value="${r.qty}" aria-label="Quantità">
        <input data-f="exp" type="date" value="${esc(r.exp)}" aria-label="Scadenza">
      </div>
      ${r.src ? `<div class="src">Scontrino: ${esc(r.src)}</div>` : ''}
    </div>`).join('');
  $('#bulk-list').querySelectorAll('.bulk-item').forEach((el, i) => { el.querySelector('[data-f=food]').value = bulkCtx.rows[i].foodId || ''; });
  updateBulkCount();
  $('#bulk').hidden = false; $('#sheet-backdrop').hidden = false;
}
function updateBulkCount() {
  const n = bulkCtx.rows.filter((r) => r.on).length;
  $('#bulk-save').textContent = n ? `Aggiungi ${n} ${n === 1 ? 'prodotto' : 'prodotti'}` : 'Aggiungi';
  $('#bulk-save').disabled = !n;
}
$('#bulk-list').addEventListener('input', (e) => {
  const el = e.target.closest('.bulk-item'); if (!el) return;
  const r = bulkCtx.rows[+el.dataset.i], f = e.target.dataset.f;
  if (f === 'on') { r.on = e.target.checked; el.classList.toggle('off', !r.on); updateBulkCount(); }
  else if (f === 'name') r.name = e.target.value;
  else if (f === 'qty') r.qty = Math.max(1, parseInt(e.target.value, 10) || 1);
  else if (f === 'exp') { r.exp = e.target.value; r.expTouched = true; }
  else if (f === 'food') {
    r.foodId = e.target.value || null;
    if (!r.expTouched) { r.exp = estimateExp(r.foodId) || ''; el.querySelector('[data-f=exp]').value = r.exp; }
  }
});
$('#bulk-cancel').addEventListener('click', closeSheet);
$('#bulk-save').addEventListener('click', () => {
  const rows = bulkCtx.rows.filter((r) => r.on && r.name.trim());
  const onSaved = bulkCtx.onSaved;
  let ticked = 0;
  for (const r of rows) {
    const item = { id: newId(), name: r.name.trim(), foodId: r.foodId || null, qty: r.qty, exp: r.exp || null, added: Date.now() };
    pantry.push(item); logPurchase(item);
    ticked += markBought(item).length;
  }
  savePantry(); onSaved?.(rows); closeSheet();
  toast(`✅ ${rows.length} ${rows.length === 1 ? 'prodotto aggiunto' : 'prodotti aggiunti'} alla dispensa${ticked ? ` · ${ticked} spuntati dalla lista` : ''}`, 3500);
});

/* ================= Scontrino (Gemini) ================= */
let receiptFiles = [];
function renderReceiptThumbs() {
  $('#receipt-thumbs').innerHTML = receiptFiles.map((f, i) => `<span class="th"><img src="${f.url}" alt="Foto ${i + 1}"><button data-rm="${i}" aria-label="Rimuovi">✕</button></span>`).join('');
  $('#btn-receipt-read').disabled = !receiptFiles.length;
  $('#btn-receipt-read').textContent = receiptFiles.length > 1 ? `Leggi scontrino (${receiptFiles.length} foto)` : 'Leggi scontrino';
}
$('#btn-receipt-add').addEventListener('click', () => { if (requireKey($('#receipt-status'))) $('#receipt-file').click(); });
$('#receipt-file').addEventListener('change', (e) => {
  for (const file of e.target.files) if (receiptFiles.length < 5) receiptFiles.push({ file, url: URL.createObjectURL(file) });
  e.target.value = ''; $('#receipt-status').textContent = receiptFiles.length >= 5 ? 'Massimo 5 foto per scontrino.' : '';
  renderReceiptThumbs();
});
$('#receipt-thumbs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-rm]'); if (!b) return;
  URL.revokeObjectURL(receiptFiles[+b.dataset.rm].url); receiptFiles.splice(+b.dataset.rm, 1); renderReceiptThumbs();
});

const RECEIPT_SCHEMA = {
  type: 'OBJECT',
  properties: {
    leggibile: { type: 'BOOLEAN' },
    totale: { type: 'NUMBER', nullable: true },
    data: { type: 'STRING', nullable: true },
    negozio: { type: 'STRING', nullable: true },
    articoli: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          nome: { type: 'STRING' },
          riga_scontrino: { type: 'STRING' },
          quantita: { type: 'INTEGER' },
          alimento_id: { type: 'STRING', nullable: true },
        },
        required: ['nome', 'riga_scontrino', 'quantita'],
      },
    },
  },
  required: ['leggibile', 'articoli'],
};
const RECEIPT_SYSTEM = `Leggi scontrini di supermercati italiani e restituisci SOLO alimenti e bevande acquistati.
Regole:
- Escludi prodotti non alimentari (detersivi, igiene, casa, cibo per animali, buste/shopper), sconti, resi, subtotali, totali, pagamenti, IVA, punti e buoni.
- "nome": il nome per esteso e leggibile in italiano, senza abbreviazioni né codici (es. "MOZZ.FDL 125G" → "Mozzarella fior di latte 125 g").
- "riga_scontrino": il testo della riga così come è stampato.
- "quantita": numero di pezzi. "2 x 0,89" → 2. Per i prodotti a peso (es. "0,450 kg") metti 1.
- Se lo stesso prodotto compare su più righe, unisci le righe sommando le quantità.
- "alimento_id": l'id più adatto dall'ELENCO ALIMENTI fornito, oppure null se nessuno è adatto.
- Se le foto sono più parti dello stesso scontrino, non duplicare le righe che si sovrappongono.
- "totale": l'importo TOTALE pagato in euro (numero, es. 43.2), quello dell'intero scontrino; null se non leggibile.
- "data": la data dello scontrino nel formato AAAA-MM-GG; null se non leggibile. "negozio": il nome del punto vendita; null se non leggibile.
- Se l'immagine non è uno scontrino leggibile, metti leggibile=false e articoli vuoto.`;

$('#btn-receipt-read').addEventListener('click', async () => {
  const status = $('#receipt-status'), btn = $('#btn-receipt-read');
  if (!requireKey(status) || !receiptFiles.length) return;
  btn.disabled = true; status.textContent = '🔎 Leggo lo scontrino… (può volerci qualche secondo)';
  try {
    const images = [];
    for (const r of receiptFiles) images.push({ inlineData: { mimeType: 'image/jpeg', data: await imageToBase64(r.file, 2000, 0.8) } });
    const list = FOODS.map((f) => `${f.id}: ${f.it}`).join('\n');
    const res = await geminiJson({
      system: RECEIPT_SYSTEM,
      parts: [...images, { text: `ELENCO ALIMENTI (id: nome):\n${list}\n\nEstrai gli articoli alimentari dallo scontrino nelle foto.` }],
      schema: RECEIPT_SCHEMA, temperature: 0,
    });
    const items = (res.articoli || []).filter((a) => a.nome?.trim());
    if (!res.leggibile || !items.length) {
      status.textContent = res.leggibile ? 'Non ho trovato alimenti in questo scontrino.' : 'Scontrino non leggibile: rifai la foto dritta, con più luce e senza riflessi.';
      return;
    }
    status.textContent = '';
    receiptFiles.forEach((r) => URL.revokeObjectURL(r.url)); receiptFiles = []; renderReceiptThumbs();
    openBulk({
      title: `🧾 ${items.length} prodotti trovati`,
      sub: 'Controlla nomi, alimenti, quantità e scadenze (stimate). Togli la spunta a quello che non vuoi aggiungere.',
      rows: items.map((a) => ({
        name: a.nome.trim(), qty: Math.max(1, a.quantita || 1), src: a.riga_scontrino,
        foodId: FOOD_BY_ID[a.alimento_id] ? a.alimento_id : (mapProductToFood({}, a.nome)?.id || null),
      })),
      // dopo aver aggiunto i prodotti, propone di registrare il totale come spesa (modulo Casa)
      onSaved: () => { if (res.totale > 0 && typeof casaOfferReceiptExpense === 'function') setTimeout(() => casaOfferReceiptExpense(res), 300); },
    });
  } catch (err) {
    status.textContent = geminiErrorText(err);
  } finally {
    btn.disabled = !receiptFiles.length;
  }
});

/* ================= Impostazioni ================= */
$('#btn-settings').addEventListener('click', openSettings);
function openSettings() {
  $('#s-gemini').value = settings.geminiKey || '';
  $('#s-basics').checked = settings.basics; $('#s-email').value = settings.email;
  renderUsage(); renderModelSelect();
  $('#settings').hidden = false; $('#sheet-backdrop').hidden = false;
}
// Toglie spazi e caratteri invisibili che il copia-incolla dal telefono può aggiungere
// (il punto resta: le chiavi nuove di AI Studio, dal 2026, iniziano con "AQ.")
// Le versioni precedenti dell'app toglievano il punto: una chiave "AQ…" senza punto va reincollata.
const keyLostDot = (k) => /^AQ[^.]/.test(k || '');
const KEY_DOT_MSG = 'La chiave salvata è rovinata: è una chiave nuova "AQ." ma le manca il punto (lo toglieva una versione precedente dell\'app). Ricopiala da aistudio.google.com/apikey con il pulsante "Copia" e incollala di nuovo qui.';
function cleanKey(k) { return (k || '').replace(/[^A-Za-z0-9_.-]/g, ''); }
function keyProblem(raw) {
  if (!raw.trim()) return '';
  if (/[…]|\.\.\./.test(raw)) return 'La chiave contiene dei puntini di sospensione: hai copiato la versione abbreviata. Su AI Studio apri la chiave e usa il pulsante "Copia".';
  const k = cleanKey(raw);
  if (keyLostDot(k)) return KEY_DOT_MSG;
  if (k.startsWith('AIza') && k.length !== 39) return `La chiave sembra incompleta (${k.length} caratteri invece di 39). Ricopiala con il pulsante "Copia" di AI Studio.`;
  if (!k.startsWith('AIza') && k.length < 30) return 'La chiave sembra troppo corta. Ricopiala con il pulsante "Copia" di AI Studio.';
  return '';
}
// Prova la chiave scritta nel campo: elenco modelli + una richiesta minima, e mostra l'esito preciso
$('#s-test').addEventListener('click', async () => {
  const out = $('#s-test-out'), key = cleanKey($('#s-gemini').value);
  if (!key) { out.textContent = 'Incolla prima la chiave qui sopra.'; return; }
  if (keyLostDot(key)) { out.innerHTML = `<b>${esc(KEY_DOT_MSG)}</b>`; $('#s-gemini').value = ''; $('#s-gemini').focus(); return; }
  const btn = $('#s-test'); btn.disabled = true;
  const lines = [];
  const show = () => { out.innerHTML = lines.map((l) => `<div>${l}</div>`).join(''); };
  const why = (e) => esc(`${e.status || ''} ${e.reason || ''} – ${e.message || e}`.trim());
  lines.push(`Chiave letta: ${esc(key.slice(0, 4))}…${esc(key.slice(-3))} (${key.length} caratteri)`); show();
  try {
    if (key !== settings.geminiKey) settings.geminiModels = null;
    const m = await geminiModels(key, true);
    lines.push(`✅ Chiave accettata da Google. ${m.all?.length || 0} modelli disponibili (principali: ${esc(m.lite || '—')} / ${esc(m.flash || '—')})`); show();
    renderModelSelect();
    let ok = false;
    for (const model of [m.flash, m.lite].filter(Boolean)) {
      try {
        await geminiFetch(`models/${model}:generateContent`, key, { contents: [{ role: 'user', parts: [{ text: 'Rispondi solo: OK' }] }], generationConfig: { maxOutputTokens: 5 } });
        lines.push(`✅ ${esc(model)} risponde.`); ok = true;
        // la chiave funziona: salvala subito (anche se poi si chiude toccando fuori)
        if (settings.geminiKey !== key) { settings.geminiKey = key; settings.geminiModels = m; }
        saveSettings(); $('#ai-status').textContent = '';
        break;
      } catch (e) { lines.push(`⚠️ ${esc(model)}: ${why(e)}`); show(); }
    }
    lines.push(ok ? '<b>Tutto a posto: chiave salvata, puoi chiudere.</b>' : '<b>La chiave va, ma i modelli non rispondono: riprova più tardi.</b>');
  } catch (e) {
    lines.push(`❌ Google rifiuta la chiave: ${why(e)}`);
    if (e.reason === 'API_KEY_INVALID' || /API key not valid|expired/i.test(e.message)) lines.push('<b>Crea una chiave nuova su aistudio.google.com/apikey, copiala con il pulsante "Copia" e incollala qui.</b>');
    else if (e.status === 403) lines.push('<b>La chiave esiste ma non è abilitata per Gemini: creala da aistudio.google.com/apikey (non dalla console Google Cloud).</b>');
  }
  show(); btn.disabled = false;
});
// Scelta manuale del modello: l'elenco viene dai modelli disponibili per la chiave
function renderModelSelect() {
  const sel = $('#s-model'), all = settings.geminiModels?.all || [];
  const pref = settings.geminiPreferred || '';
  const u = geminiUsage();
  const note = (n) => (/pro/.test(n) ? ' · limite gratuito basso' : /lite/.test(n) ? ' · veloce, limite alto' : /flash/.test(n) ? ' · più preciso' : '') + (/preview/.test(n) ? ' · anteprima' : '') + (u.out[n] ? ' · esaurito oggi' : '');
  const list = pref && !all.includes(pref) ? [pref, ...all] : all;
  sel.innerHTML = '<option value="">Automatico (consigliato)</option>' + list.map((n) => `<option value="${esc(n)}">${esc(modelLabel(n) + note(n))}</option>`).join('');
  sel.value = pref;
  $('#s-model-hint').textContent = all.length
    ? 'In automatico l\'app usa il modello più veloce e, se è sovraccarico, prova da sola gli altri. Se ne scegli uno, prova sempre prima quello (e poi gli altri come riserva).'
    : 'Premi ↻ (o "Prova la chiave") per caricare i modelli disponibili per la tua chiave.';
}
$('#s-model').addEventListener('change', (e) => {
  settings.geminiPreferred = e.target.value || null; saveSettings();
  toast(e.target.value ? `Modello preferito: ${modelLabel(e.target.value)}` : 'Modello: automatico');
});
$('#s-model-refresh').addEventListener('click', async (e) => {
  const key = cleanKey($('#s-gemini').value) || cleanKey(settings.geminiKey);
  if (!key) { $('#s-model-hint').textContent = 'Incolla prima la chiave qui sopra.'; return; }
  e.target.disabled = true; $('#s-model-hint').textContent = 'Carico i modelli…';
  try { await geminiModels(key, true); renderModelSelect(); toast(`${settings.geminiModels.all.length} modelli disponibili`); }
  catch (err) { $('#s-model-hint').textContent = geminiErrorText(err); }
  finally { e.target.disabled = false; }
});
$('#s-close').addEventListener('click', () => {
  const raw = $('#s-gemini').value;
  const problem = keyProblem(raw);
  if (problem && !confirm(problem + '\n\nSalvarla comunque?')) { $('#s-gemini').focus(); return; }
  const key = cleanKey(raw);
  if (key !== (settings.geminiKey || '')) { settings.geminiKey = key; settings.geminiModels = null; $('#ai-status').textContent = ''; }
  settings.basics = $('#s-basics').checked; settings.email = $('#s-email').value.trim();
  saveSettings(); quotaHit = false; closeSheet(); lastSearchVersion = -1;
});
$('#s-export').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify({ version: 5, pantry, savedRecipes, shopping, buyLog, weekMenu: store.get('weekMenu', null), casa: typeof casaExport === 'function' ? casaExport() : undefined }, null, 2)], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = `dispensa-${new Date().toISOString().slice(0, 10)}.json`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
$('#s-import').addEventListener('change', async (e) => {
  const file = e.target.files[0]; if (!file) return;
  try {
    const d = JSON.parse(await file.text());
    if (!Array.isArray(d.pantry)) throw new Error();
    if (!confirm(`Ripristinare il backup? Sostituisce i dati attuali (${d.pantry.length} prodotti in dispensa${d.casa ? `, ${(d.casa.tx || []).length} movimenti, ${(d.casa.rem || []).length} promemoria` : ''}).`)) return;
    pantry = d.pantry.filter((p) => p && p.id && p.name); savePantry();
    if (Array.isArray(d.savedRecipes)) { savedRecipes = d.savedRecipes.filter((s) => s?.rec?.titolo); store.set('savedRecipes', savedRecipes); renderSaved(); }
    if (d.buyLog && typeof d.buyLog === 'object') { buyLog = d.buyLog; store.set('buyLog', buyLog); }
    if (d.weekMenu?.giorni) store.set('weekMenu', d.weekMenu);
    if (Array.isArray(d.shopping)) { shopping = d.shopping.filter((s) => s && s.id && s.name); saveShopping(); }
    if (d.casa && typeof casaImport === 'function') casaImport(d.casa);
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
renderShopping();
