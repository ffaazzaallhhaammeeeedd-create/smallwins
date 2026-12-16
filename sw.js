/* =================================================================
   SmallWins — service worker
   Lets the app open offline and be installed to a phone's home screen.

   Strategy:
   - Same-origin files (the app itself): network first, so updates arrive as
     soon as you're online; the cached copy is used when you're offline.
   - Fonts and other cross-origin files: cache first.
   Served from the site root so its scope covers the whole app.
   ================================================================= */
const CACHE = 'smallwins-cache-v2';
const SHELL = [
  './',
  './index.html',
  './css/styles.css',
  './js/store.js',
  './js/jar.js',
  './js/app.js',
  './js/pwa.js',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function store(request, response) {
  if (response && (response.ok || response.type === 'opaque')) {
    const copy = response.clone();
    caches.open(CACHE).then((cache) => cache.put(request, copy));
  }
  return response;
}

function networkFirst(request) {
  return fetch(request)
    .then((response) => store(request, response))
    .catch(() => caches.match(request).then((hit) => hit || caches.match('./index.html')));
}

function cacheFirst(request) {
  return caches.match(request).then((hit) => hit || fetch(request).then((response) => store(request, response)));
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const sameOrigin = new URL(req.url).origin === self.location.origin;
  event.respondWith(sameOrigin ? networkFirst(req) : cacheFirst(req));
});
