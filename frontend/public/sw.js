// Lets the app open and read without a connection. Writes are not handled here: the API
// client queues note edits in IndexedDB and replays them when the connection returns.
const PAGES = "cognolith-pages";
const STATIC = "cognolith-static";
// Holds the signed-in account's data; the app deletes it on logout and sign-in
const API = "cognolith-api";
// shortcut: oldest entries are dropped past this many per cache, enough for one person's recent use
const MAX_ENTRIES = 300;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  // A cross-origin API (NEXT_PUBLIC_API_URL) is left to the network
  if (request.method !== "GET" || url.origin !== self.location.origin) return;

  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icons/")) {
    event.respondWith(cacheFirst(request));
  } else if (url.pathname.startsWith("/api/")) {
    event.respondWith(networkFirst(request, API, isCacheableApi));
  } else if (request.mode === "navigate") {
    // A redirect (to sign-in) arrives as an opaque redirect, which is not ok and never kept
    // The app saves pages by path; a reload may carry a query (?note=5) on top
    event.respondWith(networkFirst(request, PAGES, () => true, offlinePage, { ignoreSearch: true }));
  }
});

// The backend marks what must not be kept (no-store); JSON reads are kept, files are not
function isCacheableApi(response) {
  const type = response.headers.get("content-type") || "";
  const control = response.headers.get("cache-control") || "";
  return type.includes("application/json") && !control.includes("no-store");
}

async function networkFirst(request, cacheName, keep, fallback, matchOptions = {}) {
  // Opened before the request: if the account signs out (and the app deletes this cache)
  // while it runs, the answer lands in the deleted cache and is never served to the next one.
  // Storage that can't be opened (blocked, full) must not stop the page loading online
  const opened = caches.open(cacheName).catch(() => null);
  try {
    const response = await fetch(request);
    // The backend down behind the proxy (5xx) reads like being offline
    if (response.status >= 500) {
      const cached = await caches.match(request, { cacheName, ...matchOptions });
      if (cached) return cached;
    }
    // A failed store (quota, Vary: *) must not turn a good answer into the cached one
    const cache = await opened;
    if (cache && response.ok && keep(response)) await put(cache, request, response.clone()).catch(() => undefined);
    return response;
  } catch (error) {
    // A 4xx answer is passed on; only a failed connection (or 5xx above) falls back
    const cached = await caches.match(request, { cacheName, ...matchOptions });
    if (cached) return cached;
    if (fallback) return fallback();
    throw error;
  }
}

async function cacheFirst(request) {
  const cached = await caches.match(request, { cacheName: STATIC }).catch(() => undefined);
  if (cached) return cached;
  const opened = caches.open(STATIC).catch(() => null);
  const response = await fetch(request);
  const cache = await opened;
  if (cache && response.ok) await put(cache, request, response.clone()).catch(() => undefined);
  return response;
}

async function put(cache, request, response) {
  await cache.put(request, response);
  // A put moves the entry to the end, so the first keys are the least recently fetched
  const keys = await cache.keys();
  await Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_ENTRIES)).map((key) => cache.delete(key)));
}

function offlinePage() {
  return new Response(
    "<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'>" +
      "<title>Offline</title><p style='font-family:monospace;padding:16px'>You are offline and this page " +
      "has not been opened on this device yet. <a href='/dashboard/notes'>Open notes</a></p>",
    { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } },
  );
}
