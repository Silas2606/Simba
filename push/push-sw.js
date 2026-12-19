// Push-Erinnerungen im Service Worker. Wird von sw.js per importScripts('push/push-sw.js') geladen.
// Die Nachricht kommt von der Edge Function simba-push-reminder als JSON:
// { title, body, tag, url }

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (x) { d = { body: e.data && e.data.text() }; }
  const base = self.registration.scope;
  e.waitUntil(self.registration.showNotification(d.title || 'Simba', {
    body: d.body || 'Bitte in die App schauen.',
    icon: new URL('icons/icon-192.png', base).href,
    badge: new URL('icons/icon-192.png', base).href,
    tag: d.tag || 'simba',
    renotify: true,
    data: { url: d.url || base },
  }));
});

// Antippen: offenes App-Fenster nach vorne holen, sonst die App öffnen
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || self.registration.scope;
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const own = wins.find((w) => w.url.startsWith(self.registration.scope));
    if (own) return own.focus();
    return self.clients.openWindow(url);
  })());
});

// Erneuert der Browser ein Abo, meldet die App es beim nächsten Öffnen selbst neu an
// (der Login-Code ist im Service Worker nicht bekannt).
