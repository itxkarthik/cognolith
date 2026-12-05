import { create } from "zustand";

import { APIRequestError, onOfflineReplay } from "@/lib/api/client";
import {
	loadConflictDraft,
	removeConflictDraft,
	saveConflictDraft,
	type ConflictDraft,
} from "@/lib/utils/conflictDrafts";
import {
	createFolder as createFolderRequest,
	createNote as createNoteRequest,
	createTag as createTagRequest,
	deleteNote as deleteNoteRequest,
	getNoteById,
	listFolders as listFoldersRequest,
	listAllNotes,
	listTags as listTagsRequest,
	restoreNoteVersion as restoreNoteVersionRequest,
	updateNote as updateNoteRequest,
	withQueuedEdits,
	type ListNotesParams,
} from "@/lib/api/notes";
import type {
	FolderCreate,
	NoteCreate,
	NoteFolder,
	NoteResponse,
	NoteTag,
	NoteUpdate,
	TagCreate,
} from "@/types";
import { onAccountChange, sameAccount, useAuthStore } from "@/store/authStore";

type NotesViewMode = "grid" | "list";

export type NoteDraftUpdate = ConflictDraft;

// The note changed elsewhere after this editor loaded it; `latest` is the server copy
export interface NoteConflict {
	noteId: number;
	latest: NoteResponse;
	// Edits made offline that the server refused; the editor shows them until resolved
	draft?: NoteDraftUpdate;
}

export class NoteConflictError extends Error {
	constructor() {
		super("This note was changed in another tab or device.");
		this.name = "NoteConflictError";
	}
}

// Draft saves per note, chained so each one sends the revision the previous returned
const draftSaves = new Map<number, Promise<unknown>>();

interface NoteFilters {
	search: string;
	folderId: number | null;
	tagId: number | null;
	viewMode: NotesViewMode;
	skip: number;
	limit: number;
}

interface NoteState {
	notes: NoteResponse[];
	/** Every note, unfiltered: the sidebar tree and the Links and Backlinks panels share it */
	allNotes: NoteResponse[];
	total: number;
	selectedNote: NoteResponse | null;
	folders: NoteFolder[];
	tags: NoteTag[];
	filters: NoteFilters;
	isLoading: boolean;
	isSaving: boolean;
	isDeleting: boolean;
	error: string | null;
	fetchNotes: (params?: Partial<ListNotesParams>) => Promise<void>;
	fetchNoteById: (id: number) => Promise<void>;
	createNote: (payload: NoteCreate) => Promise<NoteResponse>;
	updateNoteById: (id: number, payload: NoteUpdate) => Promise<NoteResponse>;
	noteConflict: NoteConflict | null;
	// Save editor content based on the last revision this tab saw
	saveNoteDraft: (id: number, payload: NoteDraftUpdate) => Promise<NoteResponse>;
	// "mine" overwrites the newer server copy with `draft`; "theirs" discards the draft
	resolveNoteConflict: (choice: "mine" | "theirs", draft?: NoteDraftUpdate) => Promise<NoteResponse | null>;
	// Raise the conflict again for offline edits refused in an earlier session
	restoreNoteConflict: (id: number) => Promise<void>;
	// Bring back an earlier version, based on the last revision this tab saw
	restoreNoteVersion: (id: number, version: number) => Promise<NoteResponse>;
	deleteNoteById: (id: number) => Promise<void>;
	fetchFolders: () => Promise<void>;
	fetchTags: () => Promise<void>;
	createFolder: (payload: FolderCreate) => Promise<NoteFolder>;
	createTag: (payload: TagCreate) => Promise<NoteTag>;
	setSelectedNote: (note: NoteResponse | null) => void;
	refreshAllNotes: () => Promise<NoteResponse[]>;
	setSearch: (search: string) => void;
	setFolderFilter: (folderId: number | null) => void;
	setTagFilter: (tagId: number | null) => void;
	setViewMode: (mode: NotesViewMode) => void;
	clearError: () => void;
}

function isConflict(error: unknown): boolean {
	return error instanceof APIRequestError && error.statusCode === 409;
}

function buildListQuery(filters: NoteFilters, params: Partial<ListNotesParams> = {}): ListNotesParams {
	const search = params.search ?? filters.search;
	const folder_id = params.folder_id ?? filters.folderId ?? undefined;
	const tag_id = params.tag_id ?? filters.tagId ?? undefined;
	const skip = params.skip ?? filters.skip;
	const limit = params.limit ?? filters.limit;

	const query: ListNotesParams = {
		skip,
		limit,
	};

	if (search?.trim()) {
		query.search = search.trim();
	}

	if (folder_id) {
		query.folder_id = folder_id;
	}

	if (tag_id) {
		query.tag_id = tag_id;
	}

	return query;
}

const replaceNote = (notes: NoteResponse[], changed: NoteResponse) =>
	notes.map((note) => (note.id === changed.id ? changed : note));

// Calls in the same moment share one load; only the newest load may write the list
let allNotesBatch: Promise<NoteResponse[]> | null = null;
let latestAllNotesLoad = 0;

export const useNoteStore = create<NoteState>((set, get) => ({
	notes: [],
	allNotes: [],
	total: 0,
	selectedNote: null,
	noteConflict: null,
	folders: [],
	tags: [],
	filters: {
		search: "",
		folderId: null,
		tagId: null,
		viewMode: "grid",
		skip: 0,
		limit: 24,
	},
	isLoading: false,
	isSaving: false,
	isDeleting: false,
	error: null,

	fetchNotes: async (params = {}) => {
		set({ isLoading: true, error: null });
		const unchanged = sameAccount();
		try {
			const filters = get().filters;
			const query = buildListQuery(filters, params);
			// The list has no paging controls, so it holds every match of the filters
			const { search, folder_id, tag_id } = query;
			const notes = search || folder_id || tag_id ? await listAllNotes({ search, folder_id, tag_id }) : await get().refreshAllNotes();
			if (!unchanged()) return;
			// A reply for filters the reader has since left is dropped; writing its folder back made two fetches flip the list forever
			if (JSON.stringify(buildListQuery(get().filters, { skip: query.skip, limit: query.limit })) !== JSON.stringify(query)) return;

			set((state) => {
				const selectedNote = notes.find((note) => note.id === state.selectedNote?.id) ?? null;

				return {
					notes,
					total: notes.length,
					selectedNote,
					isLoading: false,
					filters: { ...state.filters, skip: query.skip ?? 0, limit: query.limit ?? 24 },
				};
			});
		} catch (error) {
			if (!unchanged()) return;
			set({
				isLoading: false,
				error: error instanceof Error ? error.message : "Failed to fetch notes.",
			});
		}
	},

	fetchNoteById: async (id) => {
		set({ isLoading: true, error: null });
		const unchanged = sameAccount();
		try {
			const [note] = await withQueuedEdits([await getNoteById(id)]);
			if (!unchanged()) return;
			set({ selectedNote: note, isLoading: false });
		} catch (error) {
			if (!unchanged()) return;
			set({
				isLoading: false,
				error: error instanceof Error ? error.message : "Failed to fetch note.",
			});
		}
	},

	createNote: async (payload) => {
		set({ isSaving: true, error: null });
		const unchanged = sameAccount();
		try {
			const note = await createNoteRequest(payload);
			if (!unchanged()) return note;
			set((state) => ({
				notes: [note, ...state.notes],
				allNotes: [note, ...state.allNotes],
				total: state.total + 1,
				selectedNote: note,
				isSaving: false,
			}));
			return note;
		} catch (error) {
			const message = error instanceof Error ? error.message : "Failed to create note.";
			if (unchanged()) set({ isSaving: false, error: message });
			throw new Error(message);
		}
	},

	updateNoteById: async (id, payload) => {
		set({ isSaving: true, error: null });
		const unchanged = sameAccount();
		try {
			const updated = await updateNoteRequest(id, payload);
			if (!unchanged()) return updated;
			set((state) => ({
				notes: state.notes.map((note) => (note.id === id ? updated : note)),
				allNotes: replaceNote(state.allNotes, updated),
				selectedNote: state.selectedNote?.id === id ? updated : state.selectedNote,
				isSaving: false,
			}));
			return updated;
		} catch (error) {
			const message = error instanceof Error ? error.message : "Failed to update note.";
			if (unchanged()) set({ isSaving: false, error: message });
			// Keep the request error: callers tell a conflict (409) from other failures
			throw error instanceof APIRequestError ? error : new Error(message);
		}
	},

	saveNoteDraft: (id, payload) => {
		const previous = draftSaves.get(id) ?? Promise.resolve();
		const run = previous
			.catch(() => undefined)
			.then(async () => {
				if (get().noteConflict?.noteId === id) throw new NoteConflictError();
				const known = get().selectedNote?.id === id ? get().selectedNote : get().notes.find((note) => note.id === id);
				try {
					return await get().updateNoteById(id, { ...payload, expected_revision: known?.revision });
				} catch (error) {
					if (!isConflict(error)) throw error;
					const latest = await getNoteById(id);
					set({ noteConflict: { noteId: id, latest }, error: null });
					throw new NoteConflictError();
				}
			});
		draftSaves.set(id, run);
		void run.finally(() => {
			if (draftSaves.get(id) === run) draftSaves.delete(id);
		}).catch(() => undefined);
		return run;
	},

	resolveNoteConflict: async (choice, draft) => {
		const conflict = get().noteConflict;
		if (!conflict) return null;
		const { noteId, latest } = conflict;
		if (choice === "theirs") {
			removeConflictDraft(noteId);
			set((state) => ({
				noteConflict: null,
				notes: state.notes.map((note) => (note.id === noteId ? latest : note)),
				allNotes: replaceNote(state.allNotes, latest),
				selectedNote: state.selectedNote?.id === noteId ? latest : state.selectedNote,
			}));
			return latest;
		}
		set({ noteConflict: null });
		try {
			const saved = await get().updateNoteById(noteId, { ...draft, expected_revision: latest.revision });
			removeConflictDraft(noteId);
			return saved;
		} catch (error) {
			if (isConflict(error)) {
				// Changed again while deciding: ask again against the newest copy
				set({ noteConflict: { ...conflict, latest: await getNoteById(noteId) }, error: null });
				throw new NoteConflictError();
			}
			// Not saved: keep asking, so the offline edits aren't dropped from view
			set({ noteConflict: conflict });
			throw error;
		}
	},

	restoreNoteVersion: async (id, version) => {
		const known = get().selectedNote?.id === id ? get().selectedNote : get().notes.find((note) => note.id === id);
		const restored = await restoreNoteVersionRequest(id, version, known?.revision);
		set((state) => ({
			notes: state.notes.map((note) => (note.id === id ? restored : note)),
			allNotes: replaceNote(state.allNotes, restored),
			selectedNote: state.selectedNote?.id === id ? restored : state.selectedNote,
		}));
		return restored;
	},

	restoreNoteConflict: async (id) => {
		if (get().noteConflict?.noteId === id) return;
		const ownerId = useAuthStore.getState().user?.id;
		const draft = ownerId === undefined ? null : loadConflictDraft(id, ownerId);
		if (!draft) return;
		const latest = await getNoteById(id);
		// The open note's conflict takes the banner. Another note's refused edits stay
		// stored and come back when that note is opened again.
		if (get().selectedNote?.id === id) set({ noteConflict: { noteId: id, latest, draft } });
	},

	deleteNoteById: async (id) => {
		set({ isDeleting: true, error: null });
		try {
			await deleteNoteRequest(id);
			set((state) => ({
				notes: state.notes.filter((note) => note.id !== id),
				allNotes: state.allNotes.filter((note) => note.id !== id),
				total: Math.max(0, state.total - 1),
				selectedNote: state.selectedNote?.id === id ? null : state.selectedNote,
				isDeleting: false,
			}));
		} catch (error) {
			const message = error instanceof Error ? error.message : "Failed to delete note.";
			set({ isDeleting: false, error: message });
			throw new Error(message);
		}
	},

	fetchFolders: async () => {
		const unchanged = sameAccount();
		try {
			const folders = await listFoldersRequest();
			if (unchanged()) set({ folders });
		} catch (error) {
			if (unchanged()) set({ error: error instanceof Error ? error.message : "Failed to fetch folders." });
		}
	},

	fetchTags: async () => {
		const unchanged = sameAccount();
		try {
			const tags = await listTagsRequest();
			if (unchanged()) set({ tags });
		} catch (error) {
			if (unchanged()) set({ error: error instanceof Error ? error.message : "Failed to fetch tags." });
		}
	},

	createFolder: async (payload) => {
		const unchanged = sameAccount();
		const folder = await createFolderRequest(payload);
		if (!unchanged()) return folder;
		set((state) => ({
			folders: [...state.folders, folder].sort((a, b) => a.name.localeCompare(b.name)),
		}));
		return folder;
	},

	createTag: async (payload) => {
		const unchanged = sameAccount();
		const tag = await createTagRequest(payload);
		if (!unchanged()) return tag;
		set((state) => ({
			tags: [...state.tags, tag].sort((a, b) => a.name.localeCompare(b.name)),
		}));
		return tag;
	},

	setSelectedNote: (note) => {
		set({ selectedNote: note });
	},

	refreshAllNotes: () => {
		// The sidebar, the notes page and its list ask in the same moment on load and share one request.
		// A call after a change starts its own, so it never reuses a load begun before the change.
		allNotesBatch ??= new Promise<void>((resolve) => setTimeout(resolve, 0)).then(async () => {
			allNotesBatch = null;
			const load = ++latestAllNotesLoad;
			const unchanged = sameAccount();
			const notes = await listAllNotes();
			if (!unchanged()) return [];
			// A newer load owns the shared list; this reply is still the caller's own
			if (load !== latestAllNotesLoad) return notes;
			set({ allNotes: notes });
			return notes;
		});
		return allNotesBatch;
	},

	setSearch: (search) => {
		set((state) => ({
			filters: {
				...state.filters,
				search,
				skip: 0,
			},
		}));
	},

	setFolderFilter: (folderId) => {
		set((state) => ({
			filters: {
				...state.filters,
				folderId,
				skip: 0,
			},
		}));
	},

	setTagFilter: (tagId) => {
		set((state) => ({
			filters: {
				...state.filters,
				tagId,
				skip: 0,
			},
		}));
	},

	setViewMode: (mode) => {
		set((state) => ({
			filters: {
				...state.filters,
				viewMode: mode,
			},
		}));
	},

	clearError: () => {
		set({ error: null });
	},
}));

onAccountChange(() => {
	allNotesBatch = null;
	useNoteStore.setState(useNoteStore.getInitialState(), true);
});

const NOTE_URL = /^\/notes\/(\d+)$/;

// A note save queued offline has now been replayed
onOfflineReplay((request, result) => {
	const match = request.method === "PATCH" ? NOTE_URL.exec(request.url) : null;
	if (!match) return;
	const noteId = Number(match[1]);
	if (result.status === "applied") {
		const saved = result.data as NoteResponse;
		// Take its revision, so the next save isn't mistaken for a stale one
		useNoteStore.setState((state) => ({
			notes: state.notes.map((note) => (note.id === noteId ? saved : note)),
			allNotes: replaceNote(state.allNotes, saved),
			selectedNote: state.selectedNote?.id === noteId ? saved : state.selectedNote,
		}));
	} else if (result.status === "conflict") {
		// The queued write is gone now; keep its edits until the user picks a version
		const draft: NoteDraftUpdate = { ...(request.data as NoteUpdate | undefined) };
		delete (draft as NoteUpdate).expected_revision;
		saveConflictDraft(noteId, request.ownerId, draft);
		void getNoteById(noteId)
			.then((latest) => useNoteStore.setState({ noteConflict: { noteId, latest, draft } }))
			.catch(() => undefined);
	}
});
