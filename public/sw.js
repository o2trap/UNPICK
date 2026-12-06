/* unpick service worker.
 *
 * Purpose: make the installed / home-screen app open offline and keep the app shell
 * (JS/CSS, ONNX Runtime, encoders, icons) on the device. It deliberately does NOT touch the
 * model files: /models/* requests are never intercepted, and the app's own model cache
 * ("drumless-models-v1", managed by src/lib/storage/model-cache.ts) is never read or deleted here.
 *
 * Cross-origin isolation: the site is served with COOP same-origin + COEP require-corp so
 * that multithreaded WASM works. Only same-origin requests are handled, and cached entries
 * are the original network Response objects, so the COOP/COEP headers stay on the response
 * the page receives and crossOriginIsolated stays true when the app is opened from cache.
 *
 * Bump SHELL_VERSION when anything under /ort/ or /encoders/ changes (those file names are not
 * content-hashed). /_next/static/* is content-hashed, so a normal deploy needs no bump. /icons/*
 * is not hashed either, so it is served stale-while-revalidate: a changed icon reaches returning
 * users on their next visit without a version bump.
 */
// v2: worker scripts are cached per URL fragment and re-wrapped (see workerScript below).
const SHELL_VERSION = "v2";
// Legacy prefix from the app's old name (DRUMLESS), kept so existing users' shell caches are
// recognised and cleaned up on activate. The model cache "drumless-models-v1" is likewise kept
// so existing users keep their downloaded models.
const CACHE_PREFIX = "drumless-shell-";
const STATIC_CACHE = `${CACHE_PREFIX}static-${SHELL_VERSION}`;
const PAGES_CACHE = `${CACHE_PREFIX}pages-${SHELL_VERSION}`;

/** Path prefixes served cache-first. */
const CACHE_FIRST_PREFIXES = ["/_next/static/", "/ort/", "/encoders/"];
/** Path prefixes served from cache immediately and refreshed in the background. */
const REVALIDATE_PREFIXES = ["/icons/"];
/** Never intercepted, whatever else matches. */
const BYPASS_PREFIXES = ["/models/", "/sw.js"];
/** Upper bound on entries in the static cache; older hashed chunks from past deploys are trimmed. */
const MAX_STATIC_ENTRIES = 400;
const MAX_PAGE_ENTRIES = 30;

self.addEventListener("install", () => {
  // Nothing is precached: the first visit fills the cache at runtime (see "message" below).
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([STATIC_CACHE, PAGES_CACHE]);
      const names = await caches.keys();
      // Only our own old shell caches. The model cache has a different prefix and is left alone.
      await Promise.all(names.filter((n) => n.startsWith(CACHE_PREFIX) && !keep.has(n)).map((n) => caches.delete(n)));
      await self.clients.claim();
    })(),
  );
});

function isBypassed(url) {
  return BYPASS_PREFIXES.some((p) => url.pathname.startsWith(p));
}

function isCacheFirst(url) {
  return CACHE_FIRST_PREFIXES.some((p) => url.pathname.startsWith(p));
}

function isRevalidated(url) {
  return REVALIDATE_PREFIXES.some((p) => url.pathname.startsWith(p));
}

/** Static cache entries: hashed/versioned files and icons. */
function isStaticCached(url) {
  return isCacheFirst(url) || isRevalidated(url);
}

/** Only complete, same-origin, non-redirected 200 responses are stored. */
function isCacheable(response) {
  return !!response && response.status === 200 && response.type === "basic" && !response.redirected;
}

async function trim(cacheName, max) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  // Cache Storage keeps insertion order, so the first keys are the oldest.
  for (let i = 0; i < keys.length - max; i++) await cache.delete(keys[i]);
}

function pageKey(url) {
  // One entry per path: query strings on navigations don't change the HTML shell here.
  return new URL(url.pathname, url.origin).href;
}

async function cacheFirst(request) {
  const cache = await caches.open(STATIC_CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (isCacheable(response)) {
    await cache.put(request, response.clone());
    trim(STATIC_CACHE, MAX_STATIC_ENTRIES).catch(() => {});
  }
  return response;
}

/**
 * Worker scripts need special handling. Turbopack starts EVERY module worker from the same
 * /_next/static/chunks/turbopack-worker-<hash>.js file and passes the worker's own chunk list in
 * the URL fragment (#params=...). Two things break with plain cache-first:
 *   1. Cache Storage ignores fragments, so the analysis, separation and export workers would all
 *      get whichever entry was stored first.
 *   2. A Response that carries its own URL (any network or cached Response) makes the worker's
 *      self.location that URL, which has no fragment, so the worker loses its params.
 * So the cache key encodes the fragment, and the page always gets a fresh URL-less Response
 * (the browser then uses the request URL, fragment included).
 */
function isWorkerScript(request, url) {
  return request.destination === "worker" || request.destination === "sharedworker" || url.pathname.includes("turbopack-worker");
}

function workerKey(url) {
  const u = new URL(url.href);
  const frag = u.hash;
  u.hash = "";
  if (frag) u.searchParams.set("__sw_fragment", frag);
  return u.href;
}

async function rewrap(response) {
  const body = await response.arrayBuffer();
  return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
}

async function workerScript(request, url) {
  const cache = await caches.open(STATIC_CACHE);
  const key = workerKey(url);
  const hit = await cache.match(key);
  if (hit) return rewrap(hit);
  const response = await fetch(request);
  if (isCacheable(response)) {
    await cache.put(key, response.clone());
    trim(STATIC_CACHE, MAX_STATIC_ENTRIES).catch(() => {});
  }
  return rewrap(response);
}

async function staleWhileRevalidate(event) {
  const cache = await caches.open(STATIC_CACHE);
  const hit = await cache.match(event.request);
  const refresh = fetch(event.request).then(async (response) => {
    if (isCacheable(response)) await cache.put(event.request, response.clone());
    return response;
  });
  if (hit) {
    event.waitUntil(refresh.catch(() => {}));
    return hit;
  }
  return refresh;
}

async function networkFirstPage(request, url) {
  const cache = await caches.open(PAGES_CACHE);
  try {
    const response = await fetch(request);
    if (isCacheable(response)) {
      await cache.put(pageKey(url), response.clone());
      trim(PAGES_CACHE, MAX_PAGE_ENTRIES).catch(() => {});
    }
    return response;
  } catch (err) {
    const hit = (await cache.match(pageKey(url))) || (await cache.match(new URL("/", url.origin).href));
    if (hit) return hit;
    throw err;
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  if (request.headers.has("range")) return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (isBypassed(url)) return;

  if (request.mode === "navigate") {
    event.respondWith(networkFirstPage(request, url));
    return;
  }
  if (isCacheFirst(url) && isWorkerScript(request, url)) {
    event.respondWith(workerScript(request, url));
  } else if (isCacheFirst(url)) {
    event.respondWith(cacheFirst(request));
  } else if (isRevalidated(url)) {
    event.respondWith(staleWhileRevalidate(event));
  }
  // Everything else (RSC payloads, manifest, API-less data) goes straight to the network.
});

/**
 * The page that registered us was loaded before we controlled it, so its own assets were not
 * seen by the fetch handler. The page posts { type: "CACHE_URLS", urls } with the same-origin
 * resources it already loaded; we store the eligible ones so the app opens offline after one visit.
 */
self.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || data.type !== "CACHE_URLS" || !Array.isArray(data.urls)) return;
  event.waitUntil(
    (async () => {
      const staticCache = await caches.open(STATIC_CACHE);
      const pagesCache = await caches.open(PAGES_CACHE);
      for (const raw of data.urls.slice(0, 500)) {
        let url;
        try {
          url = new URL(String(raw), self.location.origin);
        } catch {
          continue;
        }
        if (url.origin !== self.location.origin || isBypassed(url)) continue;
        const page = data.pages && Array.isArray(data.pages) && data.pages.includes(raw);
        try {
          if (page) {
            const key = pageKey(url);
            if (await pagesCache.match(key)) continue;
            const res = await fetch(url.href, { credentials: "same-origin" });
            if (isCacheable(res)) await pagesCache.put(key, res);
          } else if (isStaticCached(url)) {
            if (await staticCache.match(url.href)) continue;
            const res = await fetch(url.href, { credentials: "same-origin" });
            if (isCacheable(res)) await staticCache.put(url.href, res);
          }
        } catch {
          /* offline or failed: it will be cached on next use */
        }
      }
      await trim(STATIC_CACHE, MAX_STATIC_ENTRIES);
    })(),
  );
});
