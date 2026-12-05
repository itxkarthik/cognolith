import axios, { type AxiosAdapter, type InternalAxiosRequestConfig } from "axios";
import { describe, expect, it } from "vitest";

// 230 notes on the server; note 100 is edited while the pages load, so it shows up on two of them
const TOTAL = 230;
const requested: number[] = [];
const adapter: AxiosAdapter = async (config: InternalAxiosRequestConfig) => {
  const { skip, limit } = config.params as { skip: number; limit: number };
  requested.push(skip);
  const ids = Array.from({ length: Math.min(limit, TOTAL - skip) }, (_, i) => skip + i + 1);
  if (skip === 100) ids[0] = 100;
  const data = { data: ids.map((id) => ({ id, title: `Note ${id}`, content: "", tag_ids: [] })), count: TOTAL };
  return { data, status: 200, statusText: "OK", headers: {}, config };
};
axios.defaults.adapter = adapter;

const { listAllNotes } = await import("../notes");

describe("listAllNotes", () => {
  it("reads every page past the API's 100-note limit, each note once", async () => {
    const notes = await listAllNotes();

    expect(requested).toEqual([0, 100, 200]);
    expect(notes).toHaveLength(TOTAL - 1); // note 101 was the one pushed off its page
    expect(new Set(notes.map((note) => note.id)).size).toBe(notes.length);
    expect(notes.map((note) => note.id)).toContain(230);
  });
});
