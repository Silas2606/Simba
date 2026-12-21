// Service Worker: zuerst das Netz fragen, offline die zuletzt geladene Version zeigen.
// Datenbank-Aufrufe (Supabase) werden nie gecacht.
const CACHE = 'simba-v4';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  const keys = await caches.keys();
  await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
  await self.clients.claim();
})()));

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  const cacheable = req.method === 'GET'
    && (url.origin === self.location.origin || ['fonts.googleapis.com', 'fonts.gstatic.com'].includes(url.hostname));
  if (!cacheable) return;
  e.respondWith((async () => {
    try {
      const res = await fetch(req, { cache: 'no-cache' });
      if (res.ok) (await caches.open(CACHE)).put(req, res.clone());
      return res;
    } catch (err) {
      const hit = await caches.match(req, { ignoreSearch: true });
      if (hit) return hit;
      throw err;
    }
  })());
});

// Push-Erinnerungen: Nachricht anzeigen und beim Antippen die App öffnen
importScripts('push/push-sw.js');
