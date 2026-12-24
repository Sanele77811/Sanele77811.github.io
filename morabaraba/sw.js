/**
 * Offline Service Worker for uMlabalaba (/morabaraba/ scope only).
 * Pre-caches all game code, icons, manifest, and wooden audio samples,
 * resolving cache-busted URLs (?v=...) offline via { ignoreSearch: true }.
 */

const CACHE_NAME = 'morabaraba-offline-v12';

const PRECACHE_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './rules.js',
  './ai.js',
  './sound.js',
  './manifest.webmanifest',
  './icons/apple-touch-icon-v2.png',
  './icons/icon-192-v2.png',
  './icons/icon-512-v2.png',
  './icons/favicon-32-v2.png',
  './sounds/move.wav',
  './sounds/capture.wav',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.all(
          PRECACHE_ASSETS.map((url) =>
            fetch(new Request(url, { cache: 'reload' })).then((res) => {
              if (res && res.ok) return cache.put(url, res);
              return cache.add(url);
            })
          )
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('morabaraba-') && key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Stale-while-revalidate with ignoreSearch so ?v=3/?v=4 URLs resolve cleanly offline
  event.respondWith(
    caches.match(request, { ignoreSearch: true }).then((cachedResponse) => {
      const cleanUrl = `${url.origin}${url.pathname}`;

      const networkFetch = fetch(request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200 && networkResponse.type === 'basic') {
            const copy = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(cleanUrl, copy));
          }
          return networkResponse;
        })
        .catch(() => {
          if (request.mode === 'navigate') {
            return caches.match('./index.html', { ignoreSearch: true });
          }
          return undefined;
        });

      if (cachedResponse) {
        event.waitUntil(networkFetch);
        return cachedResponse;
      }

      return networkFetch.then(
        (res) => res || caches.match('./index.html', { ignoreSearch: true })
      );
    })
  );
});
