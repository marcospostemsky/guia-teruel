// Subí VERSION cada vez que cambie un archivo de la app.
const VERSION = 'guia-app-v7';
const MAPS = 'guia-mapas';
const SHELL = ['./', 'index.html', 'styles.css', 'manifest.webmanifest', 'data/trips.json', 'data/amsterdam/trip.json', 'data/amsterdam/curios.json',
  'data/teruel/trip.json', 'data/teruel/curios.json',
  'js/app.js', 'js/geo.js', 'js/route.js', 'js/map.js', 'js/voice.js', 'js/compass.js', 'js/camera.js',
  'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION)
    .then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('guia-') && k !== VERSION && k !== MAPS).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const { request } = e;
  if (request.method !== 'GET' || new URL(request.url).origin !== location.origin) return;
  // Quien pide "reload" quiere la versión del servidor (guardar mapas de nuevo).
  if (request.cache === 'reload') return;
  e.respondWith(caches.match(request, { ignoreSearch: true }).then(hit =>
    hit || (request.mode === 'navigate' ? fetch(request).catch(() => caches.match('index.html')) : fetch(request))));
});
