import { describe, expect, it, vi } from "vitest";

import type { ListNotesParams } from "@/lib/api/notes";
import type { NoteResponse } from "@/types";

const listNotes = vi.fn<(query: ListNotesParams) => Promise<{ data: NoteResponse[]; count: number }>>();

vi.mock("@/lib/api/notes", () => ({ listNotes: (query: ListNotesParams) => listNotes(query) }));

const { useNoteStore } = await import("../noteStore");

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
});
