// NCLEX Trainer Service Worker - Offline App Shell

const CACHE_NAME = 'nclex-v1';
// Served for every navigation when offline.
const SHELL_URL = '/index.html';

// Caches the assets the page names before the page itself, so that the cached shell never
// names files that are missing.
async function storeShell(response) {
  const html = await response.clone().text();
  const assets = [...html.matchAll(/<(?:script|link)\b[^>]*?\s(?:src|href)=["'](\/assets\/[^"']+)["']/g)]
    .map((match) => match[1]);
  const cache = await caches.open(CACHE_NAME);
  const missing = [];
  for (const asset of assets) {
    if (!(await cache.match(asset))) missing.push(asset);
  }
  await cache.addAll(missing);
  await cache.put(SHELL_URL, response);
}

// The first visit's scripts and styles load before this worker controls the page.
async function precache() {
  const response = await fetch(SHELL_URL, { cache: 'no-cache' });
  if (!response.ok) throw new Error(`Could not fetch the app shell: ${response.status}`);
  await storeShell(response);
}

function store(key, response) {
  const clone = response.clone();
  caches.open(CACHE_NAME)
    .then((cache) => cache.put(key, clone))
    .catch((e) => console.warn('Could not cache:', e));
}

// Install - cache the app shell and its assets
self.addEventListener('install', (event) => {
  event.waitUntil(precache());
  self.skipWaiting();
});

// Activate - clean old caches
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
      );
    })
  );
  self.clients.claim();
});

// Fetch - network first, fallback to cache
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Books are up to 144 MB and nothing expires Cache Storage, so they are left to the browser
  if (url.pathname.startsWith('/books/')) return;

  // API requests: network only (queued offline by sync-queue)
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(
      fetch(request).catch(() => {
        const message = navigator.onLine
          ? "Can't reach the server right now. Please wait a moment and try again."
          : "You're offline.";
        return new Response(
          JSON.stringify({ error: 'offline', message }),
          {
            status: 503,
            headers: { 'Content-Type': 'application/json' },
          }
        );
      })
    );
    return;
  }

  if (request.method !== 'GET' || url.origin !== self.location.origin || !/^https?:$/.test(url.protocol)) {
    return;
  }

  // Pages: network first. Offline, every route gets the latest shell.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok && response.headers.get('Content-Type')?.includes('text/html')) {
            // Cloned now, as the page reads the original.
            event.waitUntil(storeShell(response.clone()).catch((e) => console.warn('Could not cache:', e)));
          }
          return response;
        })
        .catch(async () => (await caches.match(SHELL_URL)) || Response.error())
    );
    return;
  }

  // Static assets: network first, cache fallback
  event.respondWith(
    fetch(request)
      .then((response) => {
        // Cache successful responses
        if (response.ok) store(request, response);
        return response;
      })
      .catch(async () => (await caches.match(request)) || Response.error())
  );
});
