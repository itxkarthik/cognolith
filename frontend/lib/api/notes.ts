import { apiClient } from "@/lib/api/client";
import { requestQueue } from "@/lib/utils/requestQueue";
import { useAuthStore } from "@/store/authStore";
import type {
	FolderCreate,
	DailyNoteSettings,
	MarkdownImportResult,
	NoteTemplate,
	MessageResponse,
	NoteCreate,
	NoteFolder,
	NoteList,
	NoteResponse,
	NoteTag,
	NoteUpdate,
	NoteVersion,
	NoteVersionSummary,
	TagCreate,
} from "@/types";

export interface ListNotesParams {
	folder_id?: number;
	tag_id?: number;
	search?: string;
	skip?: number;
	limit?: number;
}

/**
 * Edits made offline wait in the queue while reads can come from the offline cache, which
 * holds the server's older copy. Shown without them, the next keystroke would save over
 * them, so notes shown for editing carry their queued edit. Conflict checks need the
 * server's own copy and use getNoteById as it is.
 */
export async function withQueuedEdits<T extends NoteResponse>(notes: T[]): Promise<T[]> {
	const ownerId = useAuthStore.getState().user?.id;
	if (ownerId === undefined) return notes;
	await requestQueue.ready();
	const edits = new Map<string, Record<string, unknown>>();
	for (const request of requestQueue.getAll()) {
		const { data } = request;
		if (request.method === "PATCH" && request.ownerId === ownerId && data && typeof data === "object" && !Array.isArray(data)) {
			edits.set(request.url, data as Record<string, unknown>);
		}
	}
	if (edits.size === 0) return notes;
	return notes.map((note) => {
		const edit = edits.get(`/notes/${note.id}`);
		if (!edit) return note;
		// The text is based on the revision the queued save names, not the server's newer
		// one: the next save must name it too, or a change made elsewhere is overwritten
		const fields = { ...edit };
		delete fields.expected_revision;
		delete fields.client_request_id;
		const base = edit.expected_revision;
		return { ...note, ...fields, ...(typeof base === "number" ? { revision: base } : {}) };
	});
}

export async function listNotes(params: ListNotesParams = {}): Promise<NoteList> {
	const response = await apiClient.get<NoteList>("/notes/", { params });
	return { ...response.data, data: await withQueuedEdits(response.data.data ?? []) };
}

const NOTE_PAGE = 100; // the API's largest page

/** Every note matching `params`, a page at a time. A note edited meanwhile can move pages; it is listed once. */
export async function listAllNotes(params: Omit<ListNotesParams, "skip" | "limit"> = {}): Promise<NoteResponse[]> {
	const notes = new Map<number, NoteResponse>();
	for (let skip = 0; ; skip += NOTE_PAGE) {
		const page = await listNotes({ ...params, skip, limit: NOTE_PAGE });
		page.data.forEach((note) => notes.set(note.id, note));
		if (page.data.length < NOTE_PAGE || skip + NOTE_PAGE >= page.count) return [...notes.values()];
	}
}

export async function getNoteById(id: number): Promise<NoteResponse> {
	const response = await apiClient.get<NoteResponse>(`/notes/${id}`);
	return response.data;
}

export async function createNote(payload: NoteCreate): Promise<NoteResponse> {
	const response = await apiClient.post<NoteResponse>("/notes/", payload);
	return response.data;
}

export async function updateNote(id: number, payload: NoteUpdate): Promise<NoteResponse> {
	const response = await apiClient.patch<NoteResponse>(`/notes/${id}`, payload);
	return response.data;
}

export async function deleteNote(id: number): Promise<MessageResponse> {
	const response = await apiClient.delete<MessageResponse>(`/notes/${id}`);
	return response.data;
}

export async function listNoteVersions(id: number): Promise<NoteVersionSummary[]> {
	const response = await apiClient.get<NoteVersionSummary[]>(`/notes/${id}/versions`);
	return response.data;
}

export async function getNoteVersion(id: number, version: number): Promise<NoteVersion> {
	const response = await apiClient.get<NoteVersion>(`/notes/${id}/versions/${version}`);
	return response.data;
}

export async function saveNoteVersion(id: number): Promise<NoteVersionSummary> {
	const response = await apiClient.post<NoteVersionSummary>(`/notes/${id}/versions`);
	return response.data;
}

export async function restoreNoteVersion(
	id: number,
	version: number,
	expectedRevision?: number,
): Promise<NoteResponse> {
	const response = await apiClient.post<NoteResponse>(`/notes/${id}/versions/${version}/restore`, {
		expected_revision: expectedRevision,
	});
	return response.data;
}

export async function listFolders(): Promise<NoteFolder[]> {
	const response = await apiClient.get<NoteFolder[]>("/notes/folders");
	return response.data;
}

export async function createFolder(payload: FolderCreate): Promise<NoteFolder> {
	const response = await apiClient.post<NoteFolder>("/notes/folders", payload);
	return response.data;
}

export type FolderUpdate = Partial<Pick<NoteFolder, "name" | "parent_folder_id" | "color" | "description">>;

export async function updateFolder(id: number, payload: FolderUpdate): Promise<NoteFolder> {
	const response = await apiClient.patch<NoteFolder>(`/notes/folders/${id}`, payload);
	return response.data;
}

// Its subfolders are deleted too, and the notes in them all go to the trash
export async function deleteFolder(id: number): Promise<MessageResponse> {
	const response = await apiClient.delete<MessageResponse>(`/notes/folders/${id}`);
	return response.data;
}

export type TagUpdate = Partial<Pick<NoteTag, "name" | "color" | "description">>;

export async function updateTag(id: number, payload: TagUpdate): Promise<NoteTag> {
	const response = await apiClient.patch<NoteTag>(`/notes/tags/${id}`, payload);
	return response.data;
}

export async function deleteTag(id: number): Promise<MessageResponse> {
	const response = await apiClient.delete<MessageResponse>(`/notes/tags/${id}`);
	return response.data;
}

export async function mergeTag(id: number, intoTagId: number): Promise<NoteTag> {
	const response = await apiClient.post<NoteTag>(`/notes/tags/${id}/merge`, { into_tag_id: intoTagId });
	return response.data;
}

// A zip of Markdown files: one note, a folder with its subfolders, or everything
export async function exportNotesMarkdown(params: { folder_id?: number; note_id?: number } = {}): Promise<Blob> {
	const response = await apiClient.get<Blob>("/notes/export", { params, responseType: "blob" });
	return response.data;
}

export async function importNotesMarkdown(file: File, folderId: number | null): Promise<MarkdownImportResult> {
	const formData = new FormData();
	formData.append("file", file);
	if (folderId !== null) formData.append("folder_id", String(folderId));
	const response = await apiClient.post<MarkdownImportResult>("/notes/import", formData);
	return response.data;
}

export async function listTemplates(): Promise<NoteTemplate[]> {
	const response = await apiClient.get<NoteTemplate[]>("/notes/templates");
	return response.data;
}

// `{{date}}` and `{{title}}` in the content are filled in when a note is made from it
export async function createTemplate(payload: { name: string; content: string; description?: string }): Promise<NoteTemplate> {
	const response = await apiClient.post<NoteTemplate>("/notes/templates", payload);
	return response.data;
}

export async function deleteTemplate(id: number): Promise<MessageResponse> {
	const response = await apiClient.delete<MessageResponse>(`/notes/templates/${id}`);
	return response.data;
}

// `date` is the user's local day, YYYY-MM-DD
export async function createNoteFromTemplate(
	id: number,
	payload: { date: string; title?: string; folder_id?: number | null }
): Promise<NoteResponse> {
	const response = await apiClient.post<NoteResponse>(`/notes/templates/${id}/notes`, payload);
	return response.data;
}

export async function openDailyNote(date: string): Promise<NoteResponse> {
	const response = await apiClient.post<NoteResponse>("/notes/daily", { date });
	return response.data;
}

export async function getDailyNoteSettings(): Promise<DailyNoteSettings> {
	const response = await apiClient.get<DailyNoteSettings>("/notes/daily/settings");
	return response.data;
}

// Only the fields sent change
export async function updateDailyNoteSettings(payload: Partial<DailyNoteSettings>): Promise<DailyNoteSettings> {
	const response = await apiClient.patch<DailyNoteSettings>("/notes/daily/settings", payload);
	return response.data;
}

export async function listTags(): Promise<NoteTag[]> {
	const response = await apiClient.get<NoteTag[]>("/notes/tags");
	return response.data;
}

export async function createTag(payload: TagCreate): Promise<NoteTag> {
	const response = await apiClient.post<NoteTag>("/notes/tags", payload);
	return response.data;
}
