import { APIRequestError } from "@/lib/api/client";
import { createFolder, createNote, listFolders } from "@/lib/api/notes";
import type { NoteFolder, NoteResponse } from "@/types";

export const INBOX_FOLDER_NAME = "Inbox";

const findInbox = (folders: NoteFolder[]) =>
  folders.find((folder) => folder.parent_folder_id == null && folder.name === INBOX_FOLDER_NAME);

// The first line, without a Markdown heading marker, is the title
export function quickCaptureTitle(text: string): string {
  const firstLine = text.trim().split("\n", 1)[0].replace(/^#{1,6}\s+/, "").trim();
  return firstLine.slice(0, 120) || "Quick note";
}

async function inboxFolder(): Promise<NoteFolder> {
  const existing = findInbox(await listFolders());
  if (existing) return existing;
  try {
    return await createFolder({ name: INBOX_FOLDER_NAME });
  } catch (error) {
    // Another tab created it first
    if (!(error instanceof APIRequestError && error.statusCode === 409)) throw error;
    const created = findInbox(await listFolders());
    if (!created) throw error;
    return created;
  }
}

export async function captureToInbox(text: string): Promise<NoteResponse> {
  const content = text.trim();
  if (!content) throw new Error("Write something to capture.");
  const inbox = await inboxFolder();
  return createNote({ title: quickCaptureTitle(content), content, folder_id: inbox.id });
}
