import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { claimOfflineCache, clearOfflineCache, saveOfflinePage } from "../offlineCache";

let names: string[] = [];
const store = new Map<string, string>();

describe("offline copies", () => {
  beforeEach(() => {
    names = ["cognolith-api", "cognolith-pages", "other-app"];
    store.clear();
    vi.stubGlobal("caches", {
      keys: async () => [...names],
      delete: async (name: string) => {
        names = names.filter((kept) => kept !== name);
        return true;
      },
    });
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
      removeItem: (key: string) => store.delete(key),
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("are kept for the same account and dropped for another", async () => {
    await claimOfflineCache(1);
    names = ["cognolith-api", "other-app"];
    await claimOfflineCache(1); // a reload, offline included, keeps them
    expect(names).toEqual(["cognolith-api", "other-app"]);

    await claimOfflineCache(2);
    expect(names).toEqual(["other-app"]);
  });

  it("are dropped on sign-out", async () => {
    await claimOfflineCache(1);
    names.push("cognolith-api");
    await clearOfflineCache();
    expect(names).toEqual(["other-app"]);
    // The next account to sign in starts from nothing
    names.push("cognolith-api");
    await claimOfflineCache(1);
    expect(names).toEqual(["other-app"]);
  });
});

describe("saving the page being viewed", () => {
  const saved = new Map<string, Response>();
  let registered = true;

  beforeEach(() => {
    saved.clear();
    registered = true;
    vi.stubGlobal("caches", { open: async () => ({ put: async (path: string, response: Response) => void saved.set(path, response) }) });
    vi.stubGlobal("navigator", {
      onLine: true,
      serviceWorker: { getRegistration: async () => (registered ? {} : undefined), ready: Promise.resolve() },
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  const page = (init: { redirected?: boolean; type?: string } = {}) => {
    const response = new Response("<html></html>", { headers: { "Content-Type": init.type ?? "text/html" } });
    return Object.defineProperty(response, "redirected", { value: init.redirected ?? false });
  };

  it("keeps a signed-in page, not the sign-in page it may redirect to", async () => {
    vi.stubGlobal("fetch", async () => page());
    await saveOfflinePage("/dashboard/notes");
    vi.stubGlobal("fetch", async () => page({ redirected: true }));
    await saveOfflinePage("/dashboard/chat");
    expect([...saved.keys()]).toEqual(["/dashboard/notes"]);
  });

  it("does nothing without a service worker to serve it back", async () => {
    registered = false;
    const fetchPage = vi.fn(async () => page());
    vi.stubGlobal("fetch", fetchPage);
    await saveOfflinePage("/dashboard/notes");
    expect(fetchPage).not.toHaveBeenCalled();
  });
});
