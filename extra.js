'use strict';
/* Funzioni aggiuntive: avvisi sul telefono, menu della settimana, inserimento a voce.
   Caricato dopo data.js, app.js, casa.js, alerts.js (usa le loro funzioni globali). */

/* =====================================================================
   AVVISI (notifiche)
   ===================================================================== */
const SW_OK = 'serviceWorker' in navigator;
const NOTIF_OK = 'Notification' in window;
let swReg = null;

function notifyData() {
  return {
    enabled: !!settings.notify,
    pantry: pantry.filter((p) => p.exp).map((p) => ({ name: p.name, exp: p.exp })),
    rem: casa.rem.filter((r) => !r.done).map((r) => ({ title: r.title, date: r.date, time: r.time, lead: r.lead, done: false })),
    rec: casa.rec.map((r) => ({ name: r.name, next: r.next, remind: r.remind })),
  };
}
// copia dei dati per il service worker (conserva il giorno dell'ultimo avviso)
async function syncNotifyData() {
  if (!('caches' in window)) return;
  try {
    const c = await caches.open('casa-notify');
    const old = await c.match('data').then((r) => (r ? r.json() : {})).catch(() => ({}));
    await c.put('data', new Response(JSON.stringify({ ...notifyData(), lastDay: old.lastDay || null })));
  } catch { /* spazio pieno o modalità privata: niente avvisi */ }
}
async function ensureSW() {
  if (!SW_OK) return null;
  if (swReg) return swReg;
  try { await navigator.serviceWorker.register('sw.js'); swReg = await navigator.serviceWorker.ready; } catch { swReg = null; }
  return swReg;
}
async function hasPeriodic() {
  const reg = await ensureSW();
  if (!reg || !('periodicSync' in reg)) return false;
  try { const st = await navigator.permissions.query({ name: 'periodic-background-sync' }); return st.state === 'granted'; } catch { return false; }
}
async function enableNotify() {
  const out = $('#s-notify-info');
  if (!SW_OK || !NOTIF_OK) { renderNotifyStatus(); return; }
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') { renderNotifyStatus(); return; }
  settings.notify = true; saveSettings();
  const reg = await ensureSW();
  await syncNotifyData();
  try { if (reg && 'periodicSync' in reg) await reg.periodicSync.register('casa-avvisi', { minInterval: 12 * 3600 * 1000 }); } catch { /* non concesso */ }
  out.textContent = 'Fatto.';
  renderNotifyStatus();
}
async function disableNotify() {
  settings.notify = false; saveSettings();
  await syncNotifyData();
  try { const reg = await ensureSW(); await reg?.periodicSync?.unregister('casa-avvisi'); } catch { /* */ }
  renderNotifyStatus();
}
async function testNotify() {
  await syncNotifyData();
  const reg = await ensureSW();
  if (!reg?.active) { toast('Avvisi non disponibili su questo browser'); return; }
  reg.active.postMessage({ type: 'check', force: true });
}
async function renderNotifyStatus() {
  const info = $('#s-notify-info'), on = $('#s-notify'), off = $('#s-notify-off'), test = $('#s-notify-test');
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  on.hidden = off.hidden = test.hidden = true;
  if (!SW_OK || !NOTIF_OK) {
    info.textContent = isIOS && !standalone
      ? 'Su iPhone gli avvisi funzionano solo se aggiungi l\'app alla schermata Home (Condividi → Aggiungi alla schermata Home) e la apri da lì.'
      : 'Questo browser non supporta gli avvisi.';
    return;
  }
  if (Notification.permission === 'denied') { info.textContent = 'Avvisi bloccati: riattivali dalle impostazioni del sito nel browser (icona accanto all\'indirizzo).'; return; }
  if (!settings.notify || Notification.permission !== 'granted') {
    info.textContent = 'Ricevi un avviso al giorno con prodotti che scadono, promemoria e bollette in arrivo.';
    on.hidden = false; return;
  }
  off.hidden = test.hidden = false;
  info.textContent = (await hasPeriodic())
    ? '✅ Attivi: il telefono controlla da solo una volta al giorno, anche ad app chiusa (l\'orario lo decide il telefono).'
    : '✅ Attivi, ma questo browser non controlla ad app chiusa: l\'avviso arriva quando apri l\'app. Su Android installa l\'app (menu ⋮ → Installa app) per gli avvisi automatici.';
}
$('#s-notify').addEventListener('click', enableNotify);
$('#s-notify-off').addEventListener('click', disableNotify);
$('#s-notify-test').addEventListener('click', testNotify);
$('#btn-settings').addEventListener('click', () => renderNotifyStatus());

// all'avvio: aggiorna i dati per il service worker; se il controllo in background non c'è, avvisa all'apertura (max 1 al giorno)
(async () => {
  if (!settings.notify || !SW_OK || !NOTIF_OK || Notification.permission !== 'granted') return;
  await syncNotifyData();
  const reg = await ensureSW();
  if (reg?.active && !(await hasPeriodic())) reg.active.postMessage({ type: 'check', force: false });
})();
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && settings.notify) syncNotifyData(); });

/* =====================================================================
   MENU DELLA SETTIMANA
   ===================================================================== */
const MENU_SCHEMA = {
  type: 'OBJECT',
  properties: {
    messaggio: { type: 'STRING' },
    giorni: {
      type: 'ARRAY', minItems: 1,
      items: {
        type: 'OBJECT',
        properties: {
          titolo: { type: 'STRING' },
          descrizione: { type: 'STRING' },
          tempo_minuti: { type: 'INTEGER' },
          kcal_porzione: { type: 'INTEGER' },
          ingredienti: {
            type: 'ARRAY', minItems: 1,
            items: { type: 'OBJECT', properties: { nome: { type: 'STRING' }, rif_dispensa: { type: 'INTEGER', nullable: true } }, required: ['nome'] },
          },
          usa_in_scadenza: { type: 'ARRAY', items: { type: 'STRING' } },
        },
        required: ['titolo', 'descrizione', 'tempo_minuti', 'kcal_porzione', 'ingredienti'],
      },
    },
  },
  required: ['messaggio', 'giorni'],
};
const MENU_SYSTEM = `${AI_SYSTEM}
Ora prepari il MENU DELLE CENE per più giorni, un piatto per sera, nell'ordine dei giorni indicati.
- Nei primi giorni usa i prodotti che scadono prima.
- Piatti vari: alterna pasta/riso, carne, pesce, legumi, uova, verdure; niente piatti ripetuti.
- Cerca di riusare gli stessi ingredienti da comprare in più sere, per fare una sola spesa piccola.
- Ricette da sera feriale: di solito entro 40 minuti.
- In "ingredienti" elenca TUTTI gli ingredienti (nomi brevi in italiano) con "rif_dispensa" = numero tra parentesi quadre se è in dispensa, altrimenti null.
- "messaggio": una frase breve sul menu (es. cosa smaltisce).`;

let weekMenu = store.get('weekMenu', null);
const DOW = ['dom', 'lun', 'mar', 'mer', 'gio', 'ven', 'sab'];
const DOW_LONG = ['domenica', 'lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato'];
function saveMenu() { store.set('weekMenu', weekMenu); renderMenu(); }
function menuDates(n) {
  const out = [], d = new Date();
  for (let i = 0; i < n; i++) { out.push(localDayISO(d)); d.setDate(d.getDate() + 1); }
  return out;
}
function menuDayLabel(iso, long) {
  const d = new Date(iso + 'T00:00:00');
  const rel = iso === localDayISO() ? 'Stasera' : '';
  return long ? `${DOW_LONG[d.getDay()]} ${d.getDate()}` : rel || `${DOW[d.getDay()]} ${d.getDate()}`;
}
function menuMissingAll() {
  const out = [];
  (weekMenu?.giorni || []).forEach((g) => { if (g.date >= localDayISO()) ideaMissing(g, weekMenu.snapshot).forEach((n) => { if (!out.some((x) => sameThing({ name: x }, { name: n }))) out.push(n); }); });
  return out;
}

async function makeMenu() {
  const status = $('#menu-status');
  if (!requireKey(status)) return;
  const n = +$('#menu-days').value, people = +$('#ai-people').value;
  const dates = menuDates(n);
  const snapshot = pantry.map((p) => p.id);
  const prev = weekMenu?.giorni?.map((g) => g.titolo) || [];
  const request = `Prepara il menu delle cene per ${n} sere: ${dates.map((d) => menuDayLabel(d, true)).join(', ')}.` +
    (prev.length ? `\nNon ripetere questi piatti del menu precedente: ${prev.join(', ')}.` : '');
  const btn = $('#btn-menu'); btn.disabled = true;
  status.textContent = '👨‍🍳 Lo chef sta pianificando la settimana…';
  try {
    const res = await geminiJson({
      system: MENU_SYSTEM,
      parts: [{ text: buildPrompt(request, people, $('#ai-only').checked, 'Puoi aggiungere gli ingredienti da comprare che servono, ma pochi e riusati in più sere.') }],
      schema: MENU_SCHEMA, temperature: 0.8,
    });
    const giorni = (res.giorni || []).filter((g) => g?.titolo).slice(0, n).map((g, i) => ({ ...g, date: dates[i] }));
    if (!giorni.length) throw new GeminiError('menu vuoto, riprova.');
    weekMenu = { created: Date.now(), people, snapshot, messaggio: res.messaggio || '', giorni };
    status.textContent = '';
    saveMenu();
  } catch (e) {
    status.textContent = geminiErrorText(e);
  } finally {
    btn.disabled = false;
  }
}

async function menuRecipe(i, btn) {
  const g = weekMenu?.giorni?.[i]; if (!g) return;
  if (g.rec) { openAiRecipe(g.rec); return; }
  const status = $('#menu-status');
  if (!requireKey(status)) return;
  const snapshot = pantry.map((p) => p.id);
  btn.disabled = true; btn.textContent = '…';
  status.textContent = `👨‍🍳 Preparo la ricetta di ${g.titolo}…`;
  try {
    const request = `Ricetta completa di "${g.titolo}": ${g.descrizione}\nIngredienti previsti: ${g.ingredienti.map((x) => x.nome).join(', ')}.`;
    const rec = linkIngredients(await geminiJson({
      system: AI_SYSTEM,
      parts: [{ text: buildPrompt(request, weekMenu.people || +$('#ai-people').value, false, 'Usa gli ingredienti previsti; non aggiungerne altri da comprare.') }],
      schema: AI_SCHEMA, temperature: 0.5,
    }), snapshot);
    rec.richiesta = g.titolo;
    g.rec = rec; store.set('weekMenu', weekMenu);
    status.textContent = '';
    openAiRecipe(rec);
  } catch (e) {
    status.textContent = geminiErrorText(e);
  } finally {
    btn.disabled = false; btn.textContent = 'Ricetta ›';
  }
}

function renderMenu() {
  const el = $('#menu-body');
  if (!weekMenu?.giorni?.length) { el.innerHTML = ''; return; }
  const today = localDayISO();
  const missing = menuMissingAll();
  el.innerHTML = `
    ${weekMenu.messaggio ? `<p class="muted small" style="margin:8px 2px">${esc(weekMenu.messaggio)}</p>` : ''}
    ${weekMenu.giorni.map((g, i) => {
      const manca = ideaMissing(g, weekMenu.snapshot);
      return `<div class="menu-day ${g.date < today ? 'past' : ''}">
        <div class="md-day">${esc(menuDayLabel(g.date))}</div>
        <div class="md-main">
          <b>${esc(g.titolo)}</b>
          <span class="muted small">${esc(g.descrizione)}</span>
          <span class="tags">
            <span class="badge ok">⏱ ${esc(g.tempo_minuti)} min</span>
            ${g.kcal_porzione > 0 ? `<span class="badge ok">🔥 ~${esc(g.kcal_porzione)} kcal</span>` : ''}
            <span class="badge ${manca.length ? 'warn' : 'ok'}">${manca.length ? '🛒 ' + esc(manca.join(', ')) : '✅ hai tutto'}</span>
            ${g.usa_in_scadenza?.length ? `<span class="badge bad">⏰ ${esc(g.usa_in_scadenza.join(', '))}</span>` : ''}
          </span>
        </div>
        <button type="button" class="btn secondary" data-menu-open="${i}">Ricetta ›</button>
      </div>`;
    }).join('')}
    <div class="row wrap" style="margin-top:10px">
      ${missing.length ? `<button type="button" class="btn primary grow" id="menu-shop">🛒 Metti in lista ciò che manca (${missing.length})</button>` : '<span class="badge ok" style="align-self:center">✅ Hai già tutto per il menu</span><span class="grow"></span>'}
      <button type="button" class="btn secondary" id="menu-clear" aria-label="Cancella il menu">🗑️</button>
    </div>`;
}
$('#btn-menu').addEventListener('click', makeMenu);
$('#menu-body').addEventListener('click', (e) => {
  const o = e.target.closest('[data-menu-open]');
  if (o) { menuRecipe(+o.dataset.menuOpen, o); return; }
  if (e.target.closest('#menu-shop')) {
    const n = addToShopping(menuMissingAll(), 'menu della settimana');
    toast(n ? `🛒 ${n} ${n === 1 ? 'ingrediente aggiunto' : 'ingredienti aggiunti'} alla lista della spesa` : 'Erano già tutti nella lista', 3000);
    return;
  }
  if (e.target.closest('#menu-clear') && confirm('Cancellare il menu della settimana?')) { weekMenu = null; store.del('weekMenu'); renderMenu(); }
});
renderMenu();

/* =====================================================================
   VOCE (riconoscimento vocale del browser)
   ===================================================================== */
const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
let activeRec = null;

function listen(btn, onFinal, onPartial) {
  if (activeRec) { activeRec.stop(); return; } // secondo tocco: ferma
  const rec = new SpeechRec();
  rec.lang = 'it-IT'; rec.interimResults = true; rec.continuous = false; rec.maxAlternatives = 1;
  let finalText = '';
  activeRec = rec; btn.classList.add('listening'); btn.textContent = '⏺';
  rec.onresult = (e) => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      if (e.results[i].isFinal) finalText += e.results[i][0].transcript; else interim += e.results[i][0].transcript;
    }
    onPartial?.((finalText + ' ' + interim).trim());
  };
  rec.onerror = (e) => {
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') toast('Microfono non consentito: abilitalo per questo sito nelle impostazioni del browser', 4000);
    else if (e.error === 'no-speech') toast('Non ho sentito niente, riprova');
    else if (e.error !== 'aborted') toast('Riconoscimento vocale non riuscito (' + e.error + ')');
  };
  rec.onend = () => {
    activeRec = null; btn.classList.remove('listening'); btn.textContent = '🎤';
    if (finalText.trim()) onFinal(finalText.trim());
  };
  try { rec.start(); } catch { activeRec = null; btn.classList.remove('listening'); btn.textContent = '🎤'; }
}

document.querySelectorAll('[data-mic]').forEach((b) => {
  if (!SpeechRec) { b.hidden = true; return; }
  b.addEventListener('click', () => {
    const input = document.getElementById(b.dataset.mic);
    const base = input.value.trim();
    const join = (t) => (base ? base + (input.tagName === 'TEXTAREA' ? ' ' : ', ') : '') + t;
    listen(b, (text) => {
      input.value = join(input.id === 'shop-input' ? text.replace(/\s+e\s+/gi, ', ') : text);
      if (b.dataset.micSubmit) document.getElementById(b.dataset.micSubmit).requestSubmit();
      else if (b.dataset.micClick) document.getElementById(b.dataset.micClick).click();
    }, (partial) => { input.value = join(partial); });
  });
});

// ---- Spesa detta a voce (o scritta) -> dispensa ----
const VOICE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    prodotti: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          nome: { type: 'STRING' },
          quantita: { type: 'INTEGER' },
          scadenza: { type: 'STRING', nullable: true },
          alimento_id: { type: 'STRING', nullable: true },
        },
        required: ['nome', 'quantita'],
      },
    },
  },
  required: ['prodotti'],
};
const NUM_WORDS = { un: 1, uno: 1, una: 1, due: 2, tre: 3, quattro: 4, cinque: 5, sei: 6, sette: 7, otto: 8, nove: 9, dieci: 10, dodici: 12 };
// senza chiave Gemini: divide per virgole/"e" e legge il numero iniziale
function parseVoiceSimple(text) {
  return text.split(/,|;|\be\b|\bpoi\b/i).map((s) => s.trim()).filter(Boolean).map((s) => {
    const m = s.match(/^(\d+|[a-zà]+)\s+(.*)$/i);
    let qty = 1, name = s;
    if (m && (/^\d+$/.test(m[1]) || NUM_WORDS[m[1].toLowerCase()])) { qty = /^\d+$/.test(m[1]) ? +m[1] : NUM_WORDS[m[1].toLowerCase()]; name = m[2]; }
    name = name.replace(/^(pacchi|pacco|confezioni|confezione|bottiglie|bottiglia|litri|litro|vasetti|vasetto|scatole|scatola|kg|chili|chilo|etti|etto)\s+(di\s+|d')?/i, '');
    return { nome: name.charAt(0).toUpperCase() + name.slice(1), quantita: qty, scadenza: null };
  });
}
$('#voice-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = $('#voice-input').value.trim(); if (!text) return;
  const status = $('#voice-status'), btn = e.target.querySelector('button[type=submit]');
  let items;
  if (cleanKey(settings.geminiKey)) {
    btn.disabled = true; status.textContent = 'Capisco cosa hai detto…';
    try {
      const list = FOODS.map((f) => `${f.id}: ${f.it}`).join('\n');
      const res = await geminiJson({
        system: `Estrai i prodotti alimentari da una frase in italiano (spesso dettata a voce, con errori di trascrizione).
- "nome": nome breve del prodotto con iniziale maiuscola (es. "Latte", "Uova", "Pasta"); "quantita": numero di pezzi/confezioni (1 se non detto; "un litro di latte" = 1).
- "scadenza": data in formato AAAA-MM-GG se detta ("scade il 20", "tra una settimana", "venerdì"), sempre nel futuro rispetto a oggi, altrimenti null.
- "alimento_id": l'id dell'elenco che corrisponde al prodotto, oppure null.`,
        parts: [{ text: `Oggi è ${DOW_LONG[new Date().getDay()]} ${localDayISO()}.\nELENCO ALIMENTI (id: nome):\n${list}\n\nFRASE: ${text}` }],
        schema: VOICE_SCHEMA, temperature: 0,
      });
      items = res.prodotti || [];
      status.textContent = '';
    } catch (err) {
      status.textContent = geminiErrorText(err) + ' Uso la lettura semplice.';
      items = parseVoiceSimple(text);
    } finally { btn.disabled = false; }
  } else items = parseVoiceSimple(text);
  items = items.filter((a) => a.nome?.trim());
  if (!items.length) { status.textContent = 'Non ho capito nessun prodotto, riprova.'; return; }
  $('#voice-input').value = '';
  openBulk({
    title: `🎤 ${items.length} ${items.length === 1 ? 'prodotto' : 'prodotti'}`,
    sub: 'Controlla e conferma. Le scadenze non dette sono stimate.',
    rows: items.map((a) => ({
      name: a.nome.trim(), qty: Math.max(1, a.quantita || 1),
      exp: /^\d{4}-\d{2}-\d{2}$/.test(a.scadenza || '') ? a.scadenza : '',
      foodId: FOOD_BY_ID[a.alimento_id] ? a.alimento_id : (mapProductToFood({}, a.nome)?.id || null),
    })),
  });
});
