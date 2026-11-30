import axios, { type AxiosAdapter, type InternalAxiosRequestConfig } from "axios";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { NoteResponse, User } from "@/types";

const OWNER = 7;
// The server's copy, as the offline cache would still hold it
const serverNote = (id: number) => ({ id, title: "Server title", content: "server text", revision: 3, tag_ids: [] });

const adapter: AxiosAdapter = async (config: InternalAxiosRequestConfig) => {
  const url = config.url ?? "";
  const data = url === "/notes/" ? { data: [serverNote(1), serverNote(2)], count: 2 } : serverNote(Number(url.split("/").pop()));
  return { data, status: 200, statusText: "OK", headers: {}, config };
};
axios.defaults.adapter = adapter;

const { getNoteById, listNotes, withQueuedEdits } = await import("../notes");
const { requestQueue } = await import("@/lib/utils/requestQueue");
const { useAuthStore } = await import("@/store/authStore");

describe("notes read while edits wait in the offline queue", () => {
  beforeEach(() => {
    useAuthStore.setState({ user: { id: OWNER } as User, isAuthenticated: true });
    requestQueue.add(OWNER, "PATCH", "/notes/1", { data: { content: "typed offline", expected_revision: 3 } });
  });

  afterEach(async () => {
    await requestQueue.clear();
  });

  it("show the queued edit, so editing on keeps it", async () => {
    const { data } = await listNotes();
    expect(data[0]).toMatchObject({ content: "typed offline", title: "Server title", revision: 3 });
    expect(data[0]).not.toHaveProperty("expected_revision");
    expect(data[1].content).toBe("server text");

    const [opened] = await withQueuedEdits([await getNoteById(1)]);
    expect(opened.content).toBe("typed offline");
  });

  it("keep the revision the queued edit was based on, so a newer save elsewhere still conflicts", async () => {
    // Another device saved revision 4 meanwhile; the queued edit was typed on revision 2
    await requestQueue.clear();
    requestQueue.add(OWNER, "PATCH", "/notes/1", { data: { content: "typed offline", expected_revision: 2 } });
    const [opened] = await withQueuedEdits([await getNoteById(1)]);
    expect(opened).toMatchObject({ content: "typed offline", revision: 2 });
  });

  it("leave the server copy alone for conflict checks", async () => {
    expect((await getNoteById(1)).content).toBe("server text");
  });

  it("never show another account's queued edit", async () => {
    useAuthStore.setState({ user: { id: 8 } as User });
    const { data } = await listNotes();
    expect(data.map((note: NoteResponse) => note.content)).toEqual(["server text", "server text"]);
  });
});
