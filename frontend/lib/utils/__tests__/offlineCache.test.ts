import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { claimOfflineCache, clearOfflineCache } from "../offlineCache";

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
