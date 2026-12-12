'use strict';
// Service worker di Casa Smart: serve solo per gli avvisi (nessuna cache dei file, così gli aggiornamenti arrivano subito).
importScripts('alerts.js?v=2');

const CACHE = 'casa-notify';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

async function check(force) {
  const c = await caches.open(CACHE);
  const r = await c.match('data');
  if (!r) return 0;
  const data = await r.json();
  if (!data.enabled && !force) return 0;
  const today = localDayISO();
  if (!force && data.lastDay === today) return 0; // al massimo un avviso al giorno
  const list = casaAlerts(data);
  if (list.length || force) {
    const s = list.length ? alertsSummary(list) : { title: 'Casa Smart', body: 'Nessuna scadenza per oggi e domani. 👍' };
    await self.registration.showNotification(s.title, { body: s.body, tag: 'casa-avvisi', icon: 'icon.svg', badge: 'icon.svg', data: { url: './' } });
  }
  if (!force) { data.lastDay = today; await c.put('data', new Response(JSON.stringify(data))); }
  return list.length;
}

// controllo periodico in background (Chrome su Android, app installata sulla schermata Home)
self.addEventListener('periodicsync', (e) => { if (e.tag === 'casa-avvisi') e.waitUntil(check(false)); });
// dall'app: "Prova avviso" (force) oppure controllo all'apertura
self.addEventListener('message', (e) => { if (e.data?.type === 'check') e.waitUntil(check(!!e.data.force)); });

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((ws) => (ws.length ? ws[0].focus() : self.clients.openWindow('./'))));
});
