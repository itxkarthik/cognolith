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
  let workerReady: () => void = () => undefined;

  beforeEach(() => {
    saved.clear();
    vi.stubEnv("NODE_ENV", "production");
    vi.stubGlobal("caches", { open: async () => ({ put: async (path: string, response: Response) => void saved.set(path, response) }) });
    // The layout registers the worker after the first page's effects run
    const ready = new Promise<void>((resolve) => (workerReady = resolve));
    vi.stubGlobal("navigator", { onLine: true, serviceWorker: { ready } });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  const page = (init: { redirected?: boolean } = {}) => {
    const response = new Response("<html></html>", { headers: { "Content-Type": "text/html" } });
    return Object.defineProperty(response, "redirected", { value: init.redirected ?? false });
  };

  it("keeps the first page of a first visit once the worker starts", async () => {
    vi.stubGlobal("fetch", async () => page());
    const saving = saveOfflinePage("/dashboard/notes");
    workerReady();
    await saving;
    expect([...saved.keys()]).toEqual(["/dashboard/notes"]);
  });

  it("keeps a signed-in page, not the sign-in page it may redirect to", async () => {
    workerReady();
    vi.stubGlobal("fetch", async () => page({ redirected: true }));
    await saveOfflinePage("/dashboard/chat");
    expect(saved.size).toBe(0);
  });

  it("does nothing where no service worker is registered (development)", async () => {
    vi.stubEnv("NODE_ENV", "development");
    workerReady();
    const fetchPage = vi.fn(async () => page());
    vi.stubGlobal("fetch", fetchPage);
    await saveOfflinePage("/dashboard/notes");
    expect(fetchPage).not.toHaveBeenCalled();
  });
});
