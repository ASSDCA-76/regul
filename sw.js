// Service worker : affiche les alertes du PC Secours quand le téléphone est verrouillé
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', ev => ev.waitUntil(self.clients.claim()));
self.addEventListener('push', ev => {
  let d = {};
  try { d = ev.data ? ev.data.json() : {}; } catch (e) { d = { titre: 'PC Secours', corps: ev.data ? ev.data.text() : '' }; }
  ev.waitUntil(self.registration.showNotification(d.titre || 'PC Secours', {
    body: d.corps || '', tag: d.tag || 'pc', renotify: true, requireInteraction: !!d.urgent,
    vibrate: d.appel ? [1000, 400, 1000, 400, 1000, 400, 1000] : d.urgent ? [600, 200, 600, 200, 600, 200, 900] : [300, 100, 300],
    icon: 'static/icone-192.png', badge: 'static/icone-192.png', data: { url: d.url || '/' },
  }));
});
self.addEventListener('notificationclick', ev => {
  ev.notification.close();
  const url = (ev.notification.data && ev.notification.data.url) || '/';
  ev.waitUntil((async () => {
    const cible = new URL(url);
    const l = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of l) {
      const u = new URL(c.url);
      if (u.origin === cible.origin && u.pathname === cible.pathname && 'focus' in c) { await c.focus(); c.postMessage({ notif: true, test: cible.searchParams.has('notif') }); return; }
    }
    return self.clients.openWindow(url);
  })());
});
