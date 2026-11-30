/**
 * The service worker (public/sw.js) keeps pages and API reads so the app opens offline.
 * Those copies belong to one account: they are dropped on sign-out and whenever a
 * different account signs in on this device.
 */

const CACHE_PREFIX = "cognolith-";
const OWNER_KEY = "cognolith-offline-cache-owner";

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
