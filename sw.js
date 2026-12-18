// Service worker: permite instalar el CRM y abrir la interfaz sin conexión.
// Los datos NUNCA se guardan en caché: las llamadas a Google siempre van a la red.
const CACHE = 'crm-v3e';
const BASE = ['./', 'index.html', 'styles.css', 'app.js', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(BASE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((claves) => Promise.all(claves.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || /google\.com|googleusercontent\.com/.test(url.hostname)) return;

  if (url.origin === location.origin) {
    // Archivos propios: red primero (siempre ves la última versión) y caché si no hay conexión
    e.respondWith(fetch(req).then((res) => {
      const copia = res.clone();
      caches.open(CACHE).then((c) => c.put(req, copia));
      return res;
    }).catch(() => caches.match(req).then((r) => r || caches.match('index.html'))));
    return;
  }
  // Librerías de CDN: caché primero, se actualizan en segundo plano
  e.respondWith(caches.match(req).then((guardado) => {
    const red = fetch(req).then((res) => {
      if (res.ok) { const copia = res.clone(); caches.open(CACHE).then((c) => c.put(req, copia)); }
      return res;
    }).catch(() => guardado);
    return guardado || red;
  }));
});
