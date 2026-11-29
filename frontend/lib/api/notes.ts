import { apiClient } from "@/lib/api/client";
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

export async function listNotes(params: ListNotesParams = {}): Promise<NoteList> {
	const response = await apiClient.get<NoteList>("/notes/", { params });
	return response.data;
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

// Its notes and subfolders move up to its parent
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
