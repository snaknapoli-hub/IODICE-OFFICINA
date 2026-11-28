// Service worker: tiene in memoria solo i file dell'app (mai i dati dei clienti).
// Le richieste all'API passano sempre dalla rete.
const VERSIONE = 'c8c547d-mx0baxyp';
const CACHE = 'officina-iodice-' + VERSIONE;
const FILE = ['./', './index.html', './styles.css', './app.js', './config.js', './lib/sync.js', './lib/diretto.js', './lib/core/money.js', './lib/core/domain.js',
  './manifest.webmanifest', './icons/logo.jpg', './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((x) => x.startsWith('officina-iodice-') && x !== CACHE).map((x) => caches.delete(x)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.includes('/api/')) return;
  // Prima la rete (aggiornamenti immediati), la copia locale solo senza connessione.
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok && r.type === 'basic') { const copia = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copia)); }
    return r;
  }).catch(() => caches.match(e.request).then((m) => m || caches.match('./index.html'))));
});
