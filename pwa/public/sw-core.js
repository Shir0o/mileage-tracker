/* Pure routing/caching decisions for the service worker (sw.js).
 * Classic script so it runs in the worker (importScripts) and in unit tests.
 * Safety rules: only same-origin GETs for the app shell are ever cached. API
 * traffic, Cloudflare Access paths/hosts, cross-origin, redirected and opaque
 * responses are never cached. */
(function (root) {
  // Bump to invalidate every cached shell; old caches are deleted on activate.
  var CACHE_VERSION = 'v1';
  var CACHE_PREFIX = 'mileage-shell-';
  var CACHE_NAME = CACHE_PREFIX + CACHE_VERSION;
  var SHELL_URL = '/';
  var PRECACHE_URLS = [
    '/',
    '/manifest.webmanifest',
    '/icon.svg',
    '/icon-192.png',
    '/icon-512.png',
    '/apple-touch-icon.png',
  ];
  var NEVER_CACHE_PATHS = ['/api', '/cdn-cgi', '/authorize'];

  function isNeverCachePath(pathname) {
    return NEVER_CACHE_PATHS.some(function (p) {
      return pathname === p || pathname.indexOf(p + '/') === 0;
    });
  }

  // Returns 'bypass' (network only, never cached), 'navigate' (network first,
  // cached shell only if the network throws) or 'asset' (cache first).
  function classifyRequest(request, origin) {
    if (request.method !== 'GET') return 'bypass';
    var url;
    try {
      url = new URL(request.url);
    } catch {
      return 'bypass';
    }
    if (url.origin !== origin) return 'bypass';
    if (isNeverCachePath(url.pathname)) return 'bypass';
    if (request.mode === 'navigate') return 'navigate';
    if (url.pathname.indexOf('/assets/') === 0 || PRECACHE_URLS.indexOf(url.pathname) !== -1) {
      return 'asset';
    }
    return 'bypass';
  }

  // Only plain, same-origin, non-redirected 200s may be stored.
  function isCacheableResponse(response) {
    if (!response || response.status !== 200) return false;
    if (response.type !== 'basic') return false; // rejects opaque, opaqueredirect, cors
    if (response.redirected) return false;
    if (response.url && /\/cdn-cgi\/access|cloudflareaccess\.com/.test(response.url)) return false;
    var cc = response.headers && response.headers.get('Cache-Control');
    if (cc && /no-store/i.test(cc)) return false;
    return true;
  }

  // A missing /assets/ file is answered with the app's HTML page (single-page
  // fallback). Storing that would keep serving a page where a script belongs.
  function isCacheableAsset(response) {
    if (!isCacheableResponse(response)) return false;
    var type = response.headers && response.headers.get('Content-Type');
    return !(type && /text\/html/i.test(type));
  }

  function isOldCache(name) {
    return name.indexOf(CACHE_PREFIX) === 0 && name !== CACHE_NAME;
  }

  root.SWCore = {
    CACHE_NAME: CACHE_NAME,
    CACHE_PREFIX: CACHE_PREFIX,
    SHELL_URL: SHELL_URL,
    PRECACHE_URLS: PRECACHE_URLS,
    classifyRequest: classifyRequest,
    isCacheableResponse: isCacheableResponse,
    isCacheableAsset: isCacheableAsset,
    isOldCache: isOldCache,
  };
})(typeof self !== 'undefined' ? self : globalThis);
