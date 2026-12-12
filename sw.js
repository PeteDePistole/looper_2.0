// Service worker: verkko ensin, välimuisti varalla → toimii offline ja päivittyy heti.
const CACHE = 'loopper-v62';
const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/app.css',
  './js/main.js',
  './js/audio/engine.js',
  './js/audio/looper-processor.js',
  './js/io/wav.js',
  './js/io/storage.js',
  './js/ui/track.js',
  './js/ui/icons.js',
  './js/ui/sheet.js',
  './js/ui/trim.js',
  './js/ui/master.js',
  './icons/mascot.png',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  // cache: 'no-cache' ohittaa selaimen HTTP-välimuistin (GitHub Pages: max-age=600)
  const fresh = SHELL.map((u) => new Request(u, { cache: 'no-cache' }));
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(fresh)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(
    fetch(req, { cache: 'no-cache' })   // tarkistetaan aina palvelimelta, ettei vanha versio jää näkyviin
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy));
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true })),
  );
});
