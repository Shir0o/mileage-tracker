/* App-shell service worker. Decision logic lives in sw-core.js (unit tested).
 * To clear: DevTools > Application > Storage > Clear site data, or bump
 * CACHE_VERSION in sw-core.js (old caches are deleted on activate). */
importScripts('/sw-core.js');

const {
  CACHE_NAME,
  SHELL_URL,
  PRECACHE_URLS,
  classifyRequest,
  isCacheableResponse,
  isCacheableAsset,
  isOldCache,
} = self.SWCore;

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      // Best effort: a failed or redirected (e.g. Access login) response is
      // skipped and never stored; install still succeeds.
      await Promise.all(
        PRECACHE_URLS.map(async (url) => {
          try {
            const response = await fetch(new Request(url, { cache: 'reload', redirect: 'manual' }));
            if (isCacheableResponse(response)) await cache.put(url, response);
          } catch {
            /* offline during install: ignore */
          }
        }),
      );
      // The shell has no data compatibility concerns, so activate right away.
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(names.filter(isOldCache).map((name) => caches.delete(name)));
      await self.clients.claim();
    })(),
  );
});

async function navigate(request) {
  try {
    const response = await fetch(request);
    // Refresh the cached shell from a clean 200 only; redirects (Access) pass through.
    if (new URL(request.url).pathname === SHELL_URL && isCacheableResponse(response)) {
      const cache = await caches.open(CACHE_NAME);
      await cache.put(SHELL_URL, response.clone());
    }
    return response;
  } catch (error) {
    // Network failure only: serve the cached shell.
    const cached = await caches.match(SHELL_URL, { cacheName: CACHE_NAME });
    if (cached) return cached;
    throw error;
  }
}

async function asset(request) {
  const cached = await caches.match(request, { cacheName: CACHE_NAME });
  if (cached) return cached;
  const response = await fetch(request);
  if (isCacheableAsset(response)) {
    const cache = await caches.open(CACHE_NAME);
    await cache.put(request, response.clone());
  }
  return response;
}

self.addEventListener('fetch', (event) => {
  const strategy = classifyRequest(event.request, self.location.origin);
  if (strategy === 'navigate') event.respondWith(navigate(event.request));
  else if (strategy === 'asset') event.respondWith(asset(event.request));
  // 'bypass': do not call respondWith; the browser goes straight to the network.
});
