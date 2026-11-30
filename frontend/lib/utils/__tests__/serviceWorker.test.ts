import { readFileSync } from "node:fs";
import path from "node:path";

import { beforeEach, describe, expect, it } from "vitest";

// Runs public/sw.js against fake browser parts: what it keeps on disk and when it answers from there
const source = readFileSync(path.join(process.cwd(), "public/sw.js"), "utf8");
const ORIGIN = "https://app.example";

type Handler = (event: { request: Request; respondWith: (answer: Promise<Response>) => void }) => void;

let stored: Map<string, Map<string, Response>>;
let network: (request: Request) => Promise<Response>;
let onFetch: Handler;

const fakeCaches = {
  open: async (name: string) => {
    const cache = stored.get(name) ?? new Map<string, Response>();
    stored.set(name, cache);
    return {
      put: async (request: Request, response: Response) => void cache.set(request.url, response),
      keys: async () => [...cache.keys()].map((url) => new Request(url)),
      delete: async (request: Request) => cache.delete(request.url),
    };
  },
  match: async (request: Request, { cacheName }: { cacheName: string }) => stored.get(cacheName)?.get(request.url)?.clone(),
};

beforeEach(() => {
  stored = new Map();
  const self = {
    location: { origin: ORIGIN },
    clients: { claim: async () => undefined },
    skipWaiting: () => undefined,
    addEventListener: (type: string, handler: Handler) => {
      if (type === "fetch") onFetch = handler;
    },
  };
  new Function("self", "caches", "fetch", source)(self, fakeCaches, (request: Request) => network(request));
});

async function get(url: string, init: RequestInit = {}): Promise<Response | undefined> {
  let answer: Promise<Response> | undefined;
  onFetch({ request: new Request(`${ORIGIN}${url}`, init), respondWith: (given) => (answer = given) });
  return answer;
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
const offline = async () => {
  throw new TypeError("Failed to fetch");
};

describe("service worker", () => {
  it("answers API reads from the last copy only when the connection fails or the server is down", async () => {
    network = async () => json({ title: "saved" });
    await get("/api/v1/notes/1");

    network = offline;
    expect(await (await get("/api/v1/notes/1"))!.json()).toEqual({ title: "saved" });
    network = async () => new Response("down", { status: 502 });
    expect((await get("/api/v1/notes/1"))!.status).toBe(200);
    // A refused session is passed on, not hidden behind old data
    network = async () => json({ detail: "expired" }, 401);
    expect((await get("/api/v1/notes/1"))!.status).toBe(401);
  });

  it("keeps only JSON reads the backend allows to be stored", async () => {
    network = async () => new Response("%PDF", { headers: { "Content-Type": "application/pdf" } });
    await get("/api/v1/documents/1/file");
    network = async () => json({ token: "t" }, 200, { "Cache-Control": "no-cache, no-store, must-revalidate" });
    await get("/api/v1/csrf");
    expect([...(stored.get("cognolith-api")?.keys() ?? [])]).toEqual([]);
  });

  it("leaves writes and other sites to the network", async () => {
    expect(await get("/api/v1/notes/", { method: "POST", body: "{}" })).toBeUndefined();
    let answer: Promise<Response> | undefined;
    onFetch({ request: new Request("https://api.other.example/v1/notes/"), respondWith: (given) => (answer = given) });
    expect(answer).toBeUndefined();
  });
});
