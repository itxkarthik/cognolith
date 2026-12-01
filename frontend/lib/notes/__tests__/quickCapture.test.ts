import { beforeEach, describe, expect, it, vi } from "vitest";

import { APIRequestError } from "@/lib/api/client";
import type { FolderCreate, NoteCreate, NoteFolder } from "@/types";

const listFolders = vi.fn<() => Promise<NoteFolder[]>>();
const createFolder = vi.fn<(payload: FolderCreate) => Promise<NoteFolder>>();
const createNote = vi.fn<(payload: NoteCreate) => Promise<unknown>>();

vi.mock("@/lib/api/notes", () => ({
  listFolders: () => listFolders(),
  createFolder: (payload: FolderCreate) => createFolder(payload),
  createNote: (payload: NoteCreate) => createNote(payload),
}));

const { captureToInbox, quickCaptureTitle } = await import("../quickCapture");

const folder = (id: number, name: string, parent: number | null = null) =>
  ({ id, name, parent_folder_id: parent }) as NoteFolder;

describe("quick capture", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    createNote.mockResolvedValue({ id: 9 });
  });

  it("titles a note from its first line", () => {
    expect(quickCaptureTitle("\n## Call Sam  \nabout the lease")).toBe("Call Sam");
    expect(quickCaptureTitle("#hashtag first")).toBe("#hashtag first");
    expect(quickCaptureTitle("x".repeat(300))).toHaveLength(120);
  });

  it("uses the top-level Inbox, not a nested one", async () => {
    listFolders.mockResolvedValue([folder(1, "Inbox", 5), folder(2, "Inbox")]);

    await captureToInbox("  buy milk  ");

    expect(createFolder).not.toHaveBeenCalled();
    expect(createNote).toHaveBeenCalledWith({ title: "buy milk", content: "buy milk", folder_id: 2 });
  });

  it("creates the Inbox once, and copes with another tab creating it first", async () => {
    listFolders.mockResolvedValueOnce([]).mockResolvedValueOnce([folder(3, "Inbox")]);
    createFolder.mockRejectedValue(new APIRequestError("taken", { statusCode: 409 }));

    await captureToInbox("idea");

    expect(createNote).toHaveBeenCalledWith(expect.objectContaining({ folder_id: 3 }));
  });

  it("refuses empty text and passes other failures on", async () => {
    await expect(captureToInbox("   ")).rejects.toThrow("Write something");
    listFolders.mockResolvedValue([]);
    createFolder.mockRejectedValue(new APIRequestError("down", { statusCode: 500 }));
    await expect(captureToInbox("idea")).rejects.toThrow("down");
    expect(createNote).not.toHaveBeenCalled();
  });
});
