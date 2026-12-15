// Service worker: guarda la aplicación para abrirla rápido y sin conexión (los datos siempre vienen de Dropbox).
const CACHE = 'dineros-v1';
const SHELL = ['./', 'index.html', 'style.css', 'app.js', 'engine.js', 'dropbox.js', 'manifest.webmanifest',
  'vendor/jszip.min.js', 'vendor/chart.umd.js', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;   // Dropbox va directo a la red
  e.respondWith(fetch(e.request).then(r => {                                 // red primero, caché si no hay conexión
    const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r;
  }).catch(() => caches.match(e.request).then(r => r || caches.match('index.html'))));
});
