import { describe, expect, it, vi } from "vitest";

import type { ListNotesParams } from "@/lib/api/notes";
import type { NoteResponse } from "@/types";

const listNotes = vi.fn<(query: ListNotesParams) => Promise<{ data: NoteResponse[]; count: number }>>();

const getNoteById = vi.fn();
const listFolders = vi.fn();
vi.mock("@/lib/api/notes", () => ({
  listAllNotes: async (query: ListNotesParams) => (await listNotes(query)).data,
  getNoteById: (id: number) => getNoteById(id),
  withQueuedEdits: async (notes: NoteResponse[]) => notes,
  listFolders: () => listFolders(),
}));

const { useNoteStore } = await import("../noteStore");
const { useAuthStore } = await import("../authStore");

const page = (...ids: number[]) => ({ data: ids.map((id) => ({ id, title: `n${id}` }) as NoteResponse), count: ids.length });

describe("note list fetches", () => {
  it("keep the folder the reader chose when a fetch for another folder lands late", async () => {
    let finishStale!: (value: ReturnType<typeof page>) => void;
    listNotes.mockReturnValueOnce(new Promise((resolve) => (finishStale = resolve))).mockResolvedValueOnce(page(1, 2));

    useNoteStore.getState().setFolderFilter(2);
    const stale = useNoteStore.getState().fetchNotes({ folder_id: 2 });
    // The folder is deleted: the list goes back to all notes and fetches them
    useNoteStore.getState().setFolderFilter(null);
    await useNoteStore.getState().fetchNotes();
    finishStale(page(9));
    await stale;

    const state = useNoteStore.getState();
    expect(state.filters.folderId).toBeNull();
    expect(state.notes.map((note) => note.id)).toEqual([1, 2]);
  });

  it("hold every matching note, not just the first page", async () => {
    listNotes.mockResolvedValueOnce(page(...Array.from({ length: 30 }, (_, index) => index + 1)));

    await useNoteStore.getState().fetchNotes({ skip: 0, limit: 24 });

    expect(listNotes).toHaveBeenLastCalledWith(expect.not.objectContaining({ limit: expect.anything() }));
    expect(useNoteStore.getState().notes).toHaveLength(30);
    expect(useNoteStore.getState().total).toBe(30);
  });

  it("share one load between the sidebar, the notes page and an unfiltered list", async () => {
    useNoteStore.setState((state) => ({ filters: { ...state.filters, search: "", folderId: null, tagId: null } }));
    listNotes.mockClear().mockResolvedValue(page(1, 2, 3));

    await Promise.all([
      useNoteStore.getState().refreshAllNotes(),
      useNoteStore.getState().refreshAllNotes(),
      useNoteStore.getState().fetchNotes(),
    ]);

    expect(listNotes).toHaveBeenCalledTimes(1);
    expect(useNoteStore.getState().allNotes.map((note) => note.id)).toEqual([1, 2, 3]);
    expect(useNoteStore.getState().notes.map((note) => note.id)).toEqual([1, 2, 3]);
  });

  it("give a refresh after a change its own load, which an older reply cannot overwrite", async () => {
    let finishOld!: (value: ReturnType<typeof page>) => void;
    listNotes.mockClear().mockReturnValueOnce(new Promise((resolve) => (finishOld = resolve))).mockResolvedValueOnce(page(1, 2, 4));

    const old = useNoteStore.getState().refreshAllNotes();
    await vi.waitFor(() => expect(listNotes).toHaveBeenCalledTimes(1));
    // A note is restored while that load is still running
    await useNoteStore.getState().refreshAllNotes();
    finishOld(page(1, 2));
    await old;

    expect(listNotes).toHaveBeenCalledTimes(2);
    expect(useNoteStore.getState().allNotes.map((note) => note.id)).toEqual([1, 2, 4]);
  });

  it("forget the last account's notes when it signs out", () => {
    useAuthStore.setState({ user: { id: 1 } as never, isAuthenticated: true });
    useNoteStore.setState({ allNotes: page(1).data, notes: page(1).data, selectedNote: page(1).data[0] });

    useAuthStore.getState().clearAuth();

    const state = useNoteStore.getState();
    expect([state.allNotes, state.notes, state.selectedNote]).toEqual([[], [], null]);
  });

  it("never put a list still loading at sign-out into the next account's notes", async () => {
    useAuthStore.setState({ user: { id: 1 } as never, isAuthenticated: true });
    let answer!: (value: ReturnType<typeof page>) => void;
    listNotes.mockClear().mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const loading = useNoteStore.getState().fetchNotes();
    await vi.waitFor(() => expect(listNotes).toHaveBeenCalledTimes(1));

    useAuthStore.getState().clearAuth();
    answer(page(1, 2));
    await loading;

    expect([useNoteStore.getState().notes, useNoteStore.getState().allNotes]).toEqual([[], []]);
  });

  it("show the list's own reply when a newer load overtakes it", async () => {
    useNoteStore.setState((state) => ({ allNotes: page(9).data, filters: { ...state.filters, search: "", folderId: null, tagId: null } }));
    let finishList!: (value: ReturnType<typeof page>) => void;
    let finishNewer!: (value: ReturnType<typeof page>) => void;
    listNotes
      .mockClear()
      .mockReturnValueOnce(new Promise((resolve) => (finishList = resolve)))
      .mockReturnValueOnce(new Promise((resolve) => (finishNewer = resolve)));

    const list = useNoteStore.getState().fetchNotes();
    await vi.waitFor(() => expect(listNotes).toHaveBeenCalledTimes(1));
    // A note is restored: a newer load starts, and the list's load answers first
    const newer = useNoteStore.getState().refreshAllNotes();
    await vi.waitFor(() => expect(listNotes).toHaveBeenCalledTimes(2));
    finishList(page(1, 2));
    await list;

    expect(useNoteStore.getState().notes.map((note) => note.id)).toEqual([1, 2]);
    finishNewer(page(1, 2, 3));
    await newer;
    expect(useNoteStore.getState().allNotes.map((note) => note.id)).toEqual([1, 2, 3]);
  });

  it("never open a note or show folders that were still loading at sign-out", async () => {
    useAuthStore.setState({ user: { id: 1 } as never, isAuthenticated: true });
    let sendNote!: (value: NoteResponse) => void;
    let sendFolders!: (value: unknown) => void;
    getNoteById.mockReturnValueOnce(new Promise((resolve) => (sendNote = resolve)));
    listFolders.mockReturnValueOnce(new Promise((resolve) => (sendFolders = resolve)));
    const opening = useNoteStore.getState().fetchNoteById(4);
    const folders = useNoteStore.getState().fetchFolders();

    useAuthStore.getState().clearAuth();
    sendNote({ id: 4, title: "Last account's diary" } as NoteResponse);
    sendFolders([{ id: 8, name: "Last account's folder" }]);
    await Promise.all([opening, folders]);

    expect([useNoteStore.getState().selectedNote, useNoteStore.getState().folders]).toEqual([null, []]);
  });
});

