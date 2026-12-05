import { create } from "zustand";

import {
	deleteDocument as deleteDocumentRequest,
	getDocumentById,
	listDocuments,
	uploadDocument,
	type ListDocumentsParams,
	type UploadDocumentPayload,
} from "@/lib/api/documents";
import { restoreFromTrash } from "@/lib/api/trash";
import { showTrashedToast } from "@/lib/utils/undoToast";
import { onAccountChange } from "@/store/authStore";
import type { DocumentResponse } from "@/types";

interface DocumentState {
	documents: DocumentResponse[];
	total: number;
	selectedDocument: DocumentResponse | null;
	isLoading: boolean;
	isUploading: boolean;
	isDeleting: boolean;
	error: string | null;
	lastQuery: ListDocumentsParams;
	fetchDocuments: (params?: ListDocumentsParams) => Promise<void>;
	fetchDocumentById: (id: number) => Promise<void>;
	refreshDocumentStatus: (id: number) => Promise<DocumentResponse | null>;
	uploadDocumentFile: (payload: UploadDocumentPayload) => Promise<DocumentResponse>;
	deleteDocumentById: (id: number) => Promise<void>;
	clearSelectedDocument: () => void;
	clearError: () => void;
}

// Bumped on an account change, so a load begun for the last account writes nothing
let accountEpoch = 0;

export const useDocumentStore = create<DocumentState>((set, get) => ({
	documents: [],
	total: 0,
	selectedDocument: null,
	isLoading: false,
	isUploading: false,
	isDeleting: false,
	error: null,
	lastQuery: {
		skip: 0,
		limit: 20,
	},

	fetchDocuments: async (params = {}) => {
		const resolvedQuery: ListDocumentsParams = {
			skip: params.skip ?? get().lastQuery.skip ?? 0,
			limit: params.limit ?? get().lastQuery.limit ?? 20,
			search: params.search,
		};

		set({ isLoading: true, error: null, lastQuery: resolvedQuery });
		const epoch = accountEpoch;

		try {
			const response = await listDocuments(resolvedQuery);
			if (epoch !== accountEpoch) return;
			set({
				documents: response.data ?? [],
				total: response.count ?? 0,
				isLoading: false,
			});
		} catch (error) {
			if (epoch !== accountEpoch) return;
			set({
				isLoading: false,
				error:
					error instanceof Error
						? error.message
						: "Failed to fetch documents.",
			});
		}
	},

	fetchDocumentById: async (id) => {
		set({ isLoading: true, error: null });
		const epoch = accountEpoch;
		try {
			const document = await getDocumentById(id);
			if (epoch !== accountEpoch) return;
			set({ selectedDocument: document, isLoading: false });
		} catch (error) {
			if (epoch !== accountEpoch) return;
			set({
				isLoading: false,
				error:
					error instanceof Error
						? error.message
						: "Failed to fetch document.",
			});
		}
	},

	// Background poll while an upload is processing: no spinner, and a failed
	// poll leaves the current view alone
	refreshDocumentStatus: async (id) => {
		try {
			const document = await getDocumentById(id);
			set((state) => ({
				selectedDocument: state.selectedDocument?.id === id ? document : state.selectedDocument,
				documents: state.documents.map((item) => (item.id === id ? document : item)),
			}));
			return document;
		} catch {
			return null;
		}
	},

	uploadDocumentFile: async (payload) => {
		set({ isUploading: true, error: null });
		const epoch = accountEpoch;
		try {
			const document = await uploadDocument(payload);
			if (epoch !== accountEpoch) return document;
			set((state) => ({
				documents: [document, ...state.documents],
				total: state.total + 1,
				selectedDocument: document,
				isUploading: false,
			}));
			return document;
		} catch (error) {
			const message =
				error instanceof Error ? error.message : "Failed to upload document.";
			set({ isUploading: false, error: message });
			// The original error, so callers can read its details (a duplicate's id)
			throw error instanceof Error ? error : new Error(message);
		}
	},

	deleteDocumentById: async (id) => {
		set({ isDeleting: true, error: null });
		try {
			await deleteDocumentRequest(id);
			set((state) => ({
				documents: state.documents.filter((item) => item.id !== id),
				total: Math.max(0, state.total - 1),
				selectedDocument:
					state.selectedDocument?.id === id ? null : state.selectedDocument,
				isDeleting: false,
			}));
			showTrashedToast("Document", async () => {
				await restoreFromTrash("documents", id);
				await get().fetchDocuments(get().lastQuery);
			});
		} catch (error) {
			const message =
				error instanceof Error ? error.message : "Failed to delete document.";
			set({
				isDeleting: false,
				error: message,
			});
			throw new Error(message);
		}
	},

	clearSelectedDocument: () => {
		set({ selectedDocument: null });
	},

	clearError: () => {
		set({ error: null });
	},
}));

onAccountChange(() => {
	accountEpoch += 1;
	useDocumentStore.setState(useDocumentStore.getInitialState(), true);
});
