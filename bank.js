'use strict';
/* =====================================================================
   IMPORTAZIONE MOVIMENTI DALLA BANCA (ING Italia)
   Il file viene letto solo sul telefono. ING: CSV con ";" e colonne
   DATA CONTABILE;DATA VALUTA;USCITE;ENTRATE;CAUSALE;DESCRIZIONE OPERAZIONE
   (oppure .xls, che in realtà è una tabella HTML con una sola colonna IMPORTO).
   Usa le funzioni di app.js e casa.js.
   ===================================================================== */

let bankRules = store.get('casa.rules', {});  // negozio -> categoria scelta dall'utente
let bankLast = store.get('casa.lastImp', null); // ultima importazione, per poterla annullare

/* ---------- Lettura del file ---------- */
class BankFileError extends Error {}
function decodeBankFile(buf) {
  const b = new Uint8Array(buf);
  const starts = (...sig) => sig.every((v, i) => b[i] === v);
  if (starts(0x50, 0x4b) || starts(0xd0, 0xcf) || starts(0x25, 0x50, 0x44, 0x46)) throw new BankFileError('Questo tipo di file non lo so leggere. Quando scarichi i movimenti da ING scegli il formato CSV.');
  if (starts(0xff, 0xfe)) return new TextDecoder('utf-16le').decode(buf);
  if (starts(0xfe, 0xff)) return new TextDecoder('utf-16be').decode(buf);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { return new TextDecoder('windows-1252').decode(buf); }
}
function parseCsv(text, sep) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"' && cell.trim() === '') { q = true; cell = ''; }
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
function bankTable(text) {
  if (/<t[dr][\s>]/i.test(text)) {
    const doc = new DOMParser().parseFromString(text, 'text/html');
    return [...doc.querySelectorAll('tr')].map((tr) => [...tr.children].map((td) => td.textContent));
  }
  let best = [];
  for (const sep of [';', '\t', ',']) { const r = parseCsv(text, sep); if (findBankHeader(r) && (!best.length || r[0].length > best[0].length)) best = r; }
  return best.length ? best : parseCsv(text, ';');
}
function findBankHeader(rows) {
  for (let i = 0; i < Math.min(rows.length, 40); i++) {
    const h = rows[i].map((c) => norm(c));
    const col = (re) => h.findIndex((c) => re.test(c));
    const m = { i, date: col(/^data( contabile| operazione)?$/), out: col(/^(uscite|addebiti|dare)/), inc: col(/^(entrate|accrediti|avere)/), amt: col(/^importo/), why: col(/^causale/), desc: col(/^descrizione/) };
    if (m.date < 0) m.date = col(/^data/);
    if (m.date >= 0 && m.desc >= 0 && (m.amt >= 0 || m.out >= 0 && m.inc >= 0)) return m;
  }
  return null;
}
const bankNum = (s) => parseAmount(String(s ?? '').replace(/[\u2212\u2013]/g, '-').replace(/\s/g, ''));
function bankDate(s) {
  const m = String(s || '').trim().match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null;
}
// testo del file -> [{date, type, amount, why, desc, kind, who, mk, key}]
function parseBankText(text) {
  const rows = bankTable(text.replace(/^\uFEFF/, '')), h = findBankHeader(rows);
  if (!h) throw new BankFileError('Non riconosco le colonne di questo file. Controlla che sia la lista movimenti di ING in formato CSV.');
  const out = [], seen = {}; let bad = 0;
  for (const r of rows.slice(h.i + 1)) {
    const booked = bankDate(r[h.date]); if (!booked) continue;
    const desc = String(r[h.desc] || '').replace(/\s+/g, ' ').trim(), why = String(r[h.why] ?? '').replace(/\s+/g, ' ').trim();
    if (/^saldo\b/i.test(desc) || /^saldo\b/i.test(why)) continue;
    let v;
    if (h.out >= 0 && h.inc >= 0) {
      const o = bankNum(r[h.out]), n = bankNum(r[h.inc]);
      v = o ? -Math.abs(o) : n;
    } else v = bankNum(r[h.amt]);
    if (!v || !isFinite(v)) { bad++; continue; }
    // chiave stabile: due caffè uguali nello stesso giorno restano due movimenti distinti
    const base = `${booked}|${v.toFixed(2)}|${hash(norm(why + ' ' + desc))}`;
    seen[base] = (seen[base] || 0) + 1;
    const x = { date: booked, type: v < 0 ? 'out' : 'in', amount: Math.abs(v), why, desc, key: `${base}|${seen[base]}` };
    // per la carta si usa il giorno dell'acquisto, non quello della registrazione
    const real = bankDate(desc.match(/(\d{2}\/\d{2}\/\d{4})\s+alle ore/i)?.[1]);
    if (real && real <= booked && addDaysISO(real, 15) >= booked) x.date = real;
    out.push(Object.assign(x, bankWho(x)));
  }
  return { list: out, bad };
}

/* ---------- Chi è il negozio ---------- */
function bankWho({ why, desc, type }) {
  const w = norm(why), pick = (re) => (desc.match(re)?.[1] || '').trim();
  let kind = 'other', who = '';
  if (/^prelievo/.test(w)) { kind = 'cash'; who = 'Prelievo contanti'; }
  else if (/^giro/.test(w)) { kind = 'giro'; who = 'Giroconto'; }
  else if (/(acquisto|vendita|sottoscrizione).*(fondi|titoli)/.test(w)) { kind = 'invest'; who = 'Investimenti'; }
  else if (/carta di credito|^carta credito/.test(w) && !/canone/.test(w)) { kind = 'credit'; who = 'Carta di credito'; }
  else if (/stipendio|pensione/.test(w)) { kind = 'wage'; who = pick(/Anagrafica Ordinante (.+?)(?: Note:|$)/i) || 'Stipendio'; }
  else if (/^pagamento carta|\bpos\b/.test(w) || (/ presso /i.test(desc) && !/bonifico/.test(w))) {
    kind = 'card'; who = pick(/ presso (.+?)(?:\s+-\s+Transazione|[ .]*Tasso di cambio|$)/i);
  } else if (/bonifico|disposizione/.test(w)) {
    kind = type === 'in' ? 'bonin' : 'bonout';
    who = type === 'in' ? pick(/Anagrafica Ordinante (.+?)(?: Note:|$)/i) : pick(/A FAVORE DI (.+?)(?: C\.? ?BENEF|\s+NOTE:|$)/i);
    who = who ? `Bonifico ${type === 'in' ? 'da' : 'a'} ${niceName(who)}` : 'Bonifico';
  } else if (/creditor id/i.test(desc)) { kind = 'sdd'; who = pick(/Creditor id\.? [A-Z0-9]+ (.+?) Id Mandato/i); }
  else if (/a favore di/i.test(desc)) { kind = 'sdd'; who = pick(/a favore di (.+?)(?: di importo|,|$)/i); }
  else if (/bolli|canone|commission|interessi|imposta|spese|competenze/.test(w)) kind = 'bank';
  who = (who || why || desc).replace(/^(paypal|sumup|satispay|zettle|nexi|stripe|sq|izettle)\s*\*\s*/i, '').replace(/\s+/g, ' ').trim().slice(0, 60);
  const mk = norm(who).split(' ').filter((t) => t.length > 1 && !/\d/.test(t)).slice(0, 4).join(' ') || norm(who);
  return { kind, who: niceName(who), mk };
}
function niceName(s) { return s === s.toUpperCase() ? s.toLowerCase().replace(/(^|[\s.*'/-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase()) : s; }

/* ---------- Categoria automatica ---------- */
// vince la prima regola che corrisponde: le più specifiche stanno prima
const BANK_RULES = [
  ['abbonamenti', /netflix|spotify|disney|prime video|amazon prime|dazn|now tv|sky (italia|tv)|youtube|google (one|play|storage)|apple com|itunes|icloud|audible|openai|chatgpt|playstation|nintendo|xbox|\bsteam\b/],
  ['carburante', /\beni\b(?! (gas|luce|plenitude))|enilive|\bagip\b|\bq8\b|\besso\b|\btamoil\b|\bshell\b|\bip (gruppo|stazione|matic|station)|\bkuwait\b|api anonima|repsol|carburant|distributore|benzina|staz(ione)? (di )?serv|\bpetrol/],
  ['parcheggi', /autostrad|telepass|parchegg|parking|\bpark\b|easypark|mycicero|apcoa|\bsaba\b|unipolmove|pedagg/],
  ['trasporti', /trenitalia|\bitalo\b|trenord|\batm\b|\batac\b|\bgtt\b|\btper\b|\bamt\b|\banm\b|\btaxi\b|\buber\b(?! ?eats)|free ?now|flixbus|itabus|trasporti|\bbolt\b|\blime\b|enjoy/],
  ['viaggi', /booking|airbnb|expedia|\bhotel\b|albergo|ryanair|easyjet|ita airways|wizz|volotea|vueling|lufthansa|trivago|edreams|hostel|agriturismo|\bb ?b\b|camping|villaggio|traghett|moby|grimaldi/],
  ['farmacia', /farmaci|parafarm|pharm/],
  ['salute', /dentist|odonto|\bmedic|ospedal|clinic|\basl\b|\basst\b|\bats\b|laboratorio analisi|\banalisi\b|poliambul|fisioter|ottic|salmoiraghi|grandvision|sanitar|psicolog/],
  ['animali', /veterinar|arcaplanet|zooplus|\bpet\b|isola dei tesori|animali|toelett/],
  ['luce', /\benel\b|servizio elettrico|\bplenitude\b|eni gas|\ba2a\b|\bedison\b|\bsorgenia\b|iren\b|\bhera\b|\baxpo\b|\billumia\b|\boctopus\b|\bengie\b|\bacea\b|\bnen\b|\bpulsee\b|energia|\bluce\b|\bgas\b/],
  ['telefono', /\btim\b|telecom italia|vodafone|wind ?tre|\bwind\b|iliad|fastweb|\bho mobile\b|very mobile|kena|postemobile|coopvoce|tiscali|linkem|eolo|sky wifi|telefon/],
  ['acqua', /acquedott|servizi idrici|\bidric|\btari\b|rifiuti|\bamsa\b|\bama spa\b|acque\b|\bsmat\b|cap holding|\bmm spa\b/],
  ['condominio', /condomini/],
  ['affitto', /affitt|locazione|\bmutuo\b|rata mutuo|canone di loc/],
  ['assicurazioni', /assicura|unipol|generali|allianz|\baxa\b|zurich|\breale mutua\b|prima it|conte it|verti|genertel|\bcattolica\b|\brca\b/],
  ['tasse', /agenzia (delle )?entrate|\bf24\b|\bimu\b|\bbollo auto|\binps\b|\baci\b|comune di|multa|sanzion|\btribut|ministero|questura|regione /],
  ['consegne', /deliveroo|glovo|just ?eat|uber ?eats|foodinho|domino|too good to go/],
  ['alimentari', /esselunga|\bcoop\b|ipercoop|conad|carrefour|\blidl\b|\baldi\b|eurospin|\bmd\b|\bpam\b|panorama|\bdespar\b|interspar|eurospar|crai\b|sigma|bennet|\biper\b|famila|tigros|\bil gigante\b|penny|\bin s\b|\bnaturasi\b|\btodis\b|\bdeco\b|\bgros\b|\bprix\b|\bunes\b|u2 super|supermerc|supermarket|market\b|alimentar|macelleri|panetteri|panific|\bforno\b|ortofrutt|frutta|pescheri|salumeri|gastronom|enoteca|cortilia|\bbofrost\b|minimarket/],
  ['bar', /\bbar\b|caff|\bcafe\b|pasticceri|gelat|starbucks|colazion|bakery|autogrill|chef express|tabacc|distributori automatici|ivs italia|vending/],
  ['ristoranti', /ristorant|trattori|osteri|pizz|mcdonald|burger|\bkfc\b|sushi|\bpub\b|birreri|kebab|old wild west|roadhouse|piadin|rosticceri|tavola calda|\bgrill\b|bistro|poke|mensa|hamburg|food/],
  ['sport', /palestra|fitness|\bgym\b|decathlon|\bmcfit\b|virgin active|anytime|piscin|sport|crossfit|padel|tennis|cisalfa/],
  ['persona', /parrucch|barbier|barber|estetic|hair|acconciat|sephora|douglas|profumeri|acqua e sapone|tigota|\bkiko\b|nails|\bspa\b(?=.*(relax|benessere))|benessere|bottega verde/],
  ['figli', /\basilo\b|\bnido\b|prenatal|chicco|\btoys\b|giocattol|baby|imaginarium/],
  ['scuola', /scuola|universit|politecnico|libreri|feltrinelli|mondadori|\bibs\b|cartoler|\blibri\b|\bcors[oi]\b/],
  ['tecnologia', /mediaworld|unieuro|euronics|trony|expert|apple store|computer|elettronic|gamestop|monclick/],
  ['abbigliamento', /\bzara\b|\bh ?m\b|\bovs\b|calzedonia|intimissimi|benetton|\bbershka\b|pull ?bear|primark|uniqlo|zalando|vinted|shein|scarpe|calzatur|abbigliament|terranova|\bpiazza italia\b|\bnike\b|adidas|foot ?locker|yoox|kiabi|original marines|tezenis|golden point/],
  ['casa', /\bikea\b|leroy merlin|bricoman|tecnomat|\bobi\b|brico|maisons du monde|mondo convenienza|ferrament|casalingh|\bjysk\b|poltron|arred|colorific|self ?italia|\btiger\b|\baction\b|risparmio casa|lavanderi/],
  ['auto', /officina|gommist|autolavagg|carrozzer|\bnorauto\b|autoricamb|revision|car wash|midas|concessionari|motorizzazione/],
  ['svago', /cinema|teatro|ticket|museo|concert|the space|\buci\b|discotec|bowling|\bparco\b|gardaland|mirabilandia|lotto|sisal|snai|eventbrite/],
  ['regali', /fiori|fiorai|gioiell|regal|donazion|onlus|emergency|\bunicef\b|save the children|airc|telethon/],
  ['online', /amazon|amzn|ebay|temu|aliexpress|paypal|etsy|klarna|scalapay/],
];
const BANK_KIND_CAT = { cash: 'contanti', credit: 'carta', bank: 'banca' };
function bankCat(x) {
  const learned = bankRules[`${x.type}:${x.mk}`];
  if (learned && allCats().some((c) => c.id === learned && c.type === x.type)) return learned;
  if (x.type === 'in') return x.kind === 'wage' ? 'stipendio' : ['card', 'credit', 'sdd'].includes(x.kind) || /rimbors|storno/i.test(x.desc + x.why) ? 'rimborsi' : 'entrate';
  if (BANK_KIND_CAT[x.kind]) return BANK_KIND_CAT[x.kind];
  // nei bonifici conta il motivo ("affitto gennaio"), non il nome della persona
  const text = x.kind === 'bonout' ? norm(x.desc.split(/NOTE:/i)[1] || '') + ' ' + norm(x.who) : norm(x.who);
  return BANK_RULES.find(([, re]) => re.test(text))?.[0] || (x.kind === 'bonout' ? 'bonifici' : 'altro');
}
function learnBankCat(type, mk, catId) { bankRules[`${type}:${mk}`] = catId; store.set('casa.rules', bankRules); }

/* ---------- Confronto con ciò che c'è già ---------- */
function bankPlan(list) {
  const have = new Set(casa.tx.map((x) => x.bank).filter(Boolean));
  const manual = casa.tx.filter((x) => !x.bank), used = new Set();
  const plan = { fresh: [], twin: [], old: 0 };
  for (const x of [...list].sort((a, b) => a.date.localeCompare(b.date))) {
    if (have.has(x.key)) { plan.old++; continue; }
    // già segnato a mano o da scontrino: stesso importo, al massimo 3 giorni di differenza
    const gap = (m) => Math.abs((parseD(m.date) - parseD(x.date)) / 864e5);
    const tw = manual.filter((m) => !used.has(m.id) && m.type === x.type && Math.abs(m.amount - x.amount) < 0.005 && gap(m) <= 3.1).sort((a, b) => gap(a) - gap(b))[0];
    if (tw) { used.add(tw.id); plan.twin.push({ x, tw }); } else plan.fresh.push(x);
  }
  const g = {};
  plan.fresh.forEach((x) => {
    const id = `${x.type}:${x.mk}`;
    (g[id] ||= { id, type: x.type, mk: x.mk, kind: x.kind, who: x.who, items: [], cat: bankCat(x), on: !['giro', 'invest'].includes(x.kind) }).items.push(x);
  });
  const unk = (y) => (y.on && ['altro', 'bonifici'].includes(y.cat) ? 0 : y.on ? 1 : 2);
  plan.groups = Object.values(g).sort((a, b) => unk(a) - unk(b) || sum(b.items) - sum(a.items));
  return plan;
}

// spesa fissa pagata: collega il movimento e sposta avanti la prossima scadenza
const REC_GENERIC = ['bolletta', 'fattura', 'spesa', 'pagamento', 'canone', 'rata', 'abbonamento', 'casa'];
function bankMatchRec(x) {
  const text = ` ${norm(x.who + ' ' + x.desc)} `;
  return casa.rec.find((r) => {
    const d = Math.round((parseD(x.date) - parseD(r.next)) / 864e5);
    if (d < -12 || d > 25) return false;
    const named = norm(r.name).split(' ').some((w) => w.length > 3 && !REC_GENERIC.includes(w) && text.includes(` ${w} `));
    return (named && Math.abs(x.amount - r.amount) <= r.amount * 0.6) || (Math.abs(x.amount - r.amount) < 0.005 && Math.abs(d) <= 5 && x.kind !== 'card');
  });
}

function bankSave(plan) {
  const imp = newId(), recsBefore = {}, linked = [];
  let n = 0, paid = 0; const months = [];
  const add = (x, catId) => {
    const t = { id: newId(), created: Date.now(), type: x.type, amount: x.amount, date: x.date, cat: catId, note: x.who, src: 'banca', bank: x.key, mk: x.mk, imp };
    const r = x.type === 'out' ? bankMatchRec(x) : null;
    if (r) { recsBefore[r.id] ??= r.next; t.recId = r.id; r.next = addMonthsISO(r.next, r.freq || 1); paid++; }
    casa.tx.push(t); n++; months.push(monthKey(x.date));
  };
  const todo = [];
  plan.groups.filter((g) => g.on).forEach((g) => { if (g.touched) learnBankCat(g.type, g.mk, g.cat); g.items.forEach((x) => todo.push([x, g.cat])); });
  plan.twin.forEach(({ x, tw, add: again }) => { if (again) todo.push([x, bankCat(x)]); else { tw.bank = x.key; linked.push(tw.id); } });
  todo.sort((a, b) => a[0].date.localeCompare(b[0].date)).forEach(([x, c]) => add(x, c));
  bankLast = { id: imp, n, recs: recsBefore, linked, at: Date.now() };
  store.set('casa.lastImp', bankLast); store.set('casa.rec', casa.rec);
  if (months.length) moneyMonth = statsMonth = months.sort().at(-1);
  if (!store.set('casa.tx', casa.tx)) toast('⚠️ Memoria del telefono piena: movimenti non salvati', 5000);
  moneyCat = 'all'; showView('view-money'); casaRefresh();
  return { n, paid };
}
function bankUndo() {
  if (!bankLast || !confirm(`Tolgo i ${bankLast.n} movimenti dell'ultima importazione?`)) return;
  casa.tx = casa.tx.filter((x) => x.imp !== bankLast.id);
  casa.tx.forEach((x) => { if (bankLast.linked.includes(x.id)) delete x.bank; });
  casa.rec.forEach((r) => { if (bankLast.recs[r.id]) r.next = bankLast.recs[r.id]; });
  bankLast = null; store.del('casa.lastImp'); store.set('casa.rec', casa.rec); casaSave('tx');
  closeSheet(); setTimeout(() => toast('↩️ Importazione annullata'), 50);
}

/* ---------- Schermate ---------- */
function openBankImport() {
  openCSheet(`
    <h2>🏦 Importa da ING</h2>
    <ol class="bank-steps">
      <li>Entra nel tuo conto sul <b>sito</b> di ING.</li>
      <li>Apri il <b>Conto corrente</b>, poi <b>Altre azioni → Scarica i movimenti</b>.</li>
      <li>Scegli il formato <b>CSV</b> e scarica.</li>
      <li>Torna qui e scegli quel file.</li>
    </ol>
    <button type="button" class="btn primary full" data-action="pick">📂 Scegli il file</button>
    <p id="bank-status" class="muted small" style="margin-top:10px">Il file viene letto solo su questo dispositivo. Puoi ricaricare anche periodi già importati: i doppioni vengono saltati.</p>
    <div class="row">${bankLast ? '<button type="button" class="btn secondary" data-action="undo">↩️ Annulla l\'ultima</button>' : ''}<span class="grow"></span><button type="button" class="btn secondary" data-close>Chiudi</button></div>`, {
    actions: { pick() { const f = $('#bank-file'); f.value = ''; f.click(); }, undo: bankUndo },
  });
}
$('#bank-file').addEventListener('change', async (e) => {
  const file = e.target.files[0]; if (!file) return;
  const say = (t) => { const s = $('#bank-status'); if (s) s.textContent = t; else toast(t, 5000); };
  try {
    const { list, bad } = parseBankText(decodeBankFile(await file.arrayBuffer()));
    if (!list.length) { say('In questo file non ci sono movimenti.'); return; }
    openBankReview(bankPlan(list), bad);
  } catch (err) { say(err instanceof BankFileError ? err.message : 'Non riesco a leggere il file: ' + err.message); }
});

function openBankReview(plan, bad) {
  if (!plan.twin.length && (!plan.groups.length || (plan.old && !plan.groups.some((g) => g.on)))) {
    openCSheet('<h2>✅ Tutto già a posto</h2><p>I movimenti di questo file sono già nell\'app.</p><button type="button" class="btn primary full" data-close>Chiudi</button>');
    return;
  }
  const unknown = () => plan.groups.filter((g) => g.on && g.cat === 'altro' && ['card', 'sdd'].includes(g.kind));
  const catOpts = (g) => allCats().filter((c) => c.type === g.type).map((c) => `<option value="${c.id}" ${c.id === g.cat ? 'selected' : ''}>${c.e} ${esc(c.name)}</option>`).join('');
  const info = [plan.old && `${plan.old} già importati, saltati`, bad && `${bad} righe senza importo, saltate`].filter(Boolean).join(' · ');
  openCSheet(`
    <h2>🏦 Controlla e salva</h2>
    <p class="muted small">Correggi la categoria se serve: l'app se la ricorda per le prossime volte.${info ? '<br>' + info + '.' : ''}</p>
    <div id="bank-ai"></div>
    <div id="bank-groups"></div>
    ${plan.twin.length ? `<details class="bank-twin"><summary>${plan.twin.length} che avevi già segnato: non li aggiungo</summary>
      ${plan.twin.map(({ x, tw }, i) => `<label class="check"><input type="checkbox" data-twin="${i}"> <span>${esc(x.who)} · ${eur(x.amount)} · ${esc(shortDate(x.date))}<br><small class="muted">uguale a: ${esc(tw.note || cat(tw.cat).name)}. Spunta se è un'altra spesa</small></span></label>`).join('')}</details>` : ''}
    <div class="bank-foot"><button type="button" class="btn secondary" data-close>Annulla</button><button class="btn primary grow" id="bank-ok"></button></div>`, {
    init(form) {
      const count = () => { $('#bank-ok').textContent = `Salva ${plan.groups.filter((g) => g.on).reduce((n, g) => n + g.items.length, 0) + plan.twin.filter((t) => t.add).length} movimenti`; };
      const draw = () => {
        $('#bank-groups').innerHTML = plan.groups.map((g, i) => {
          const dates = g.items.length === 1 ? shortDate(g.items[0].date) : `${g.items.length} movimenti`;
          const why = g.kind === 'giro' ? ' · tra conti tuoi, non è una spesa' : g.kind === 'invest' ? ' · non è una spesa' : '';
          return `<div class="bank-row ${g.on ? '' : 'off'}">
            <input type="checkbox" data-on="${i}" ${g.on ? 'checked' : ''} aria-label="Importa ${esc(g.who)}">
            <div class="bank-main"><div class="bank-top"><b>${esc(g.who)}</b><span class="${g.type === 'in' ? 'in' : ''}">${g.type === 'in' ? '+' : '−'}${eur(sum(g.items))}</span></div>
            <small class="muted">${esc(dates)}${why}</small>
            <select data-gcat="${i}" class="${g.on && g.cat === 'altro' ? 'todo' : ''}" aria-label="Categoria di ${esc(g.who)}">${catOpts(g)}</select></div></div>`;
        }).join('');
        const u = unknown().length;
        $('#bank-ai').innerHTML = u && cleanKey(settings.geminiKey) ? `<button type="button" class="btn secondary full" data-action="ai">✨ Fatti aiutare da Gemini per ${u} ${u === 1 ? 'negozio' : 'negozi'}</button><p class="muted small" id="bank-ai-st">Gli mando solo il nome del negozio, niente importi né date.</p>` : '';
        count();
      };
      form.onchange = (e) => {
        const d = e.target.dataset;
        if (d.gcat) { const g = plan.groups[+d.gcat]; g.cat = e.target.value; g.touched = true; e.target.classList.toggle('todo', g.cat === 'altro'); }
        else if (d.on) { plan.groups[+d.on].on = e.target.checked; e.target.closest('.bank-row').classList.toggle('off', !e.target.checked); count(); }
        else if (d.twin) { plan.twin[+d.twin].add = e.target.checked; count(); }
      };
      plan.draw = draw; draw(); $('#csheet').scrollTop = 0;
    },
    submit() {
      const r = bankSave(plan);
      setTimeout(() => toast(`✅ ${r.n} movimenti importati${r.paid ? ` · ${r.paid} ${r.paid === 1 ? 'spesa fissa segnata come pagata' : 'spese fisse segnate come pagate'}` : ''}`, 4000), 50);
    },
    actions: { async ai() {
      const groups = unknown(), btn = $('#bank-ai button'); btn.disabled = true; btn.textContent = '✨ Ci penso…';
      try {
        const cats = allCats().filter((c) => c.type === 'out');
        const res = await geminiJson({
          system: `Assegna una categoria di spesa a ogni negozio o azienda italiana. Categorie (id: nome): ${cats.map((c) => `${c.id}: ${c.name}`).join('; ')}. Se non sai di cosa si tratta usa "altro". Rispondi con lo stesso numero "n" della riga.`,
          parts: [{ text: groups.map((g, i) => `${i}. ${g.who}`).join('\n') }],
          schema: { type: 'OBJECT', properties: { righe: { type: 'ARRAY', items: { type: 'OBJECT', properties: { n: { type: 'INTEGER' }, categoria_id: { type: 'STRING' } }, required: ['n', 'categoria_id'] } } }, required: ['righe'] },
          temperature: 0,
        });
        (res.righe || []).forEach((r) => { const g = groups[r.n]; if (g && r.categoria_id !== 'altro' && cats.some((c) => c.id === r.categoria_id)) { g.cat = r.categoria_id; g.touched = true; } });
        if (!$('#bank-groups')) return; // scheda chiusa nel frattempo
        plan.draw();
      } catch (err) { const st = $('#bank-ai-st'); if (st) { st.textContent = geminiErrorText(err); btn.disabled = false; btn.textContent = '✨ Riprova con Gemini'; } }
    } },
  });
}
document.querySelectorAll('[data-bank-import]').forEach((b) => b.addEventListener('click', openBankImport));

// categoria corretta dopo l'importazione: la ricorda e propone di sistemare gli altri dello stesso negozio
function bankRecat(tx) {
  if (!tx.mk) return;
  learnBankCat(tx.type, tx.mk, tx.cat);
  const same = casa.tx.filter((x) => x !== tx && x.mk === tx.mk && x.type === tx.type && x.cat !== tx.cat);
  if (same.length && confirm(`Metto in "${cat(tx.cat).name}" anche gli altri ${same.length} movimenti di ${tx.note || 'questo negozio'}?`)) same.forEach((x) => { x.cat = tx.cat; });
}

/* ---------- Cancellare i movimenti (con ripristino) ---------- */
function openWipe() {
  const trash = store.get('casa.txTrash', null);
  const hand = casa.tx.filter((x) => x.src !== 'banca').length, all = casa.tx.length;
  const btn = (act, label, n) => (n ? `<button type="button" class="btn danger full" style="margin-top:8px" data-action="${act}">${label} (${n})</button>` : '');
  openCSheet(`
    <h2>🗑️ Cancella movimenti</h2>
    <p>${all ? 'Toglie spese ed entrate di tutti i mesi. Spese fisse, budget, categorie e promemoria restano.' : 'Non ci sono movimenti da cancellare.'}</p>
    ${btn('all', 'Cancella tutto', all)}
    ${hand && hand < all ? btn('hand', 'Cancella solo quelli non importati da ING', hand) : ''}
    ${trash?.tx?.length ? `<button type="button" class="btn secondary full" style="margin-top:8px" data-action="back">↩️ Ripristina gli ultimi cancellati (${trash.tx.length})</button>` : ''}
    <div class="row"><span class="grow"></span><button type="button" class="btn secondary" data-close>Chiudi</button></div>`, {
    actions: { all: () => wipeTx(() => true), hand: () => wipeTx((x) => x.src !== 'banca'), back: restoreTx },
  });
}
function wipeTx(pick) {
  const gone = casa.tx.filter(pick);
  if (!gone.length || !confirm(`Cancello ${gone.length} movimenti?`)) return;
  // la copia si salva prima: se non c'è spazio non si cancella niente
  if (!store.set('casa.txTrash', { at: Date.now(), tx: gone })) { toast('Memoria piena: non ho cancellato niente', 4000); return; }
  casa.tx = casa.tx.filter((x) => !gone.includes(x));
  casaSave('tx'); closeSheet();
  setTimeout(() => toast('🗑️ Cancellati. Per ripensarci riapri "Cancella movimenti"', 4500), 50);
}
function restoreTx() {
  const t = store.get('casa.txTrash', null); if (!t) return;
  const ids = new Set(casa.tx.map((x) => x.id)), keys = new Set(casa.tx.map((x) => x.bank).filter(Boolean));
  // se nel frattempo il file ING è stato ricaricato, non si creano doppioni
  const back = t.tx.filter((x) => !ids.has(x.id) && !(x.bank && keys.has(x.bank)));
  casa.tx.push(...back);
  if (!store.set('casa.tx', casa.tx)) { toast('Memoria piena: non riesco a ripristinare', 4000); return; }
  store.del('casa.txTrash'); casaRefresh(); closeSheet();
  setTimeout(() => toast(`↩️ ${back.length} movimenti ripristinati`), 50);
}
$('#btn-wipe').addEventListener('click', openWipe);
