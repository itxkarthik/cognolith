/**
 * The service worker (public/sw.js) keeps pages and API reads so the app opens offline.
 * Those copies belong to one account: they are dropped on sign-out and whenever a
 * different account signs in on this device.
 */

const CACHE_PREFIX = "cognolith-";
const OWNER_KEY = "cognolith-offline-cache-owner";
// The service worker's page cache (public/sw.js)
const PAGES_CACHE = "cognolith-pages";

export async function clearOfflineCache(): Promise<void> {
  try {
    globalThis.localStorage?.removeItem(OWNER_KEY);
    if (typeof caches === "undefined") return;
    const names = await caches.keys();
    await Promise.all(names.filter((name) => name.startsWith(CACHE_PREFIX)).map((name) => caches.delete(name)));
  } catch {
    // Storage blocked (some private modes): there is nothing kept to clear
  }
}

/** Keep the current page's HTML, so reloading it offline opens the app. */
export async function saveOfflinePage(path: string): Promise<void> {
  try {
    // Only where the layout registers the service worker (production), which serves the
    // copy back. On a first visit it registers after this runs: wait for it, don't skip
    if (process.env.NODE_ENV !== "production") return;
    if (typeof caches === "undefined" || !navigator.onLine || !navigator.serviceWorker) return;
    await navigator.serviceWorker.ready;
    // Opened before the request: a sign-out meanwhile deletes this cache, and the copy with it
    const cache = await caches.open(PAGES_CACHE);
    const response = await fetch(path, { credentials: "same-origin" });
    const isPage = (response.headers.get("content-type") ?? "").includes("text/html");
    if (response.ok && !response.redirected && isPage) await cache.put(path, response);
  } catch {
    // Not saved: this page just won't open offline
  }
}

/** Called on every sign-in and app load: another account's copies are removed first. */
export async function claimOfflineCache(userId: number): Promise<void> {
  let owner: string | null = null;
  try {
    owner = globalThis.localStorage?.getItem(OWNER_KEY) ?? null;
  } catch {
    // Unknown owner: treated as someone else
  }
  if (owner === String(userId)) return;
  await clearOfflineCache();
  try {
    globalThis.localStorage?.setItem(OWNER_KEY, String(userId));
  } catch {
    // Not recorded: the next load clears again, which is safe
  }
}
