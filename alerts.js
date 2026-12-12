'use strict';
// Calcolo degli avvisi del giorno. Usato sia dall'app sia dal service worker (sw.js), che non può leggere localStorage:
// l'app gli passa una copia ridotta dei dati ({pantry, rem, rec}).
function casaAlerts(data, now = new Date()) {
  const t0 = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const dd = (iso) => (iso ? Math.round((new Date(iso + 'T00:00:00') - t0) / 864e5) : null);
  const when = (d) => (d < 0 ? (d === -1 ? 'ieri' : `${-d} giorni fa`) : d === 0 ? 'oggi' : d === 1 ? 'domani' : `tra ${d} giorni`);
  const out = [];
  (data.pantry || []).forEach((p) => {
    const d = dd(p.exp);
    // scaduti solo negli ultimi 2 giorni: non si insiste per sempre
    if (d != null && d >= -2 && d <= 1) out.push({ k: 'food', d, t: `🥫 ${p.name}: ${d < 0 ? 'scaduto ' + when(d) : 'scade ' + when(d)}` });
  });
  (data.rem || []).forEach((r) => {
    if (r.done || !r.date) return;
    const d = dd(r.date);
    if (d <= Math.max(0, r.lead ?? 1) && d >= -7) out.push({ k: 'rem', d, t: `⏰ ${r.title}: ${d < 0 ? 'in ritardo' : when(d)}${r.time && d >= 0 ? ' alle ' + r.time : ''}` });
  });
  (data.rec || []).forEach((r) => {
    const d = dd(r.next);
    if (d != null && d <= (r.remind ?? 3)) out.push({ k: 'bill', d, t: `💶 ${r.name}: ${d < 0 ? 'scaduta' : 'scade ' + when(d)}` });
  });
  return out.sort((a, b) => a.d - b.d);
}
function alertsSummary(list) {
  const shown = list.slice(0, 5).map((x) => x.t);
  if (list.length > 5) shown.push(`…e altri ${list.length - 5}`);
  return { title: list.length === 1 ? 'Casa Smart · 1 avviso' : `Casa Smart · ${list.length} avvisi`, body: shown.join('\n') };
}
function localDayISO(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
