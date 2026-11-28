// Offline install. scripts/project/build stamps VERSION and ASSETS into dist/sw.js, so every deploy installs a
// fresh cache and drops the old one. This unbuilt copy precaches nothing and leaves every request to the network,
// so a local server never serves stale files.
const VERSION = 'dev';
const ASSETS = [];
const CACHE = 'semi-sim-' + VERSION;

self.addEventListener('install', event => {
  // Take over on the next launch instead of waiting for every home-screen window to close.
  self.skipWaiting();
  // 'reload' skips the HTTP cache, so a long-cached vendor file can never enter a new version's cache stale.
  if (ASSETS.length) event.waitUntil(caches.open(CACHE)
    .then(cache => cache.addAll(ASSETS.map(url => new Request(url, { cache: 'reload' })))));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(key => key.startsWith('semi-sim-') && key !== CACHE).map(key => caches.delete(key)))));
});

if (ASSETS.length) self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin) return;
  // A launch from the home screen or with ?debug=1 opens the shipped page.
  const scope = new URL('./', location).pathname;
  const page = request.mode === 'navigate' && (url.pathname === scope || url.pathname === scope + 'index.html');
  event.respondWith(caches.open(CACHE)
    .then(cache => cache.match(page ? 'index.html' : request))
    .then(hit => hit || fetch(request)));
});
