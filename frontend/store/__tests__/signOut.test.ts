import { describe, expect, it, vi } from "vitest";

import type { StreamOptions } from "@/lib/api/stream";
import type { DocumentResponse } from "@/types";

// The answer streams until the request is stopped
vi.mock("@/lib/api/stream", () => ({
  streamChatMessage: (_session: number, _content: string, options: StreamOptions) =>
    new Promise((_, reject) =>
      options.signal?.addEventListener("abort", () => reject(new DOMException("Stream aborted", "AbortError"))),
    ),
  retryChatMessage: vi.fn(),
  editChatMessage: vi.fn(),
  cancelStreamingMessage: vi.fn(),
}));
const getChatSessionById = vi.fn();
vi.mock("@/lib/api/chat", () => ({
  getChatSessionById: (id: number) => getChatSessionById(id),
  convertChatToNote: vi.fn(),
  createChatSession: vi.fn(),
  listChatSessions: vi.fn(),
}));
const listDocuments = vi.fn();
const uploadDocument = vi.fn();
vi.mock("@/lib/api/documents", () => ({
  listDocuments: () => listDocuments(),
  getDocumentById: vi.fn(),
  deleteDocument: vi.fn(),
  uploadDocument: () => uploadDocument(),
}));

const { sameAccount, useAuthStore } = await import("../authStore");
const { useChatStore } = await import("../chatStore");
const { useDocumentStore } = await import("../documentStore");

const signIn = () => useAuthStore.setState({ user: { id: 1 } as never, isAuthenticated: true });

describe("signing out", () => {
  it("stops a streaming answer without leaving its error for the next account", async () => {
    signIn();
    useChatStore.setState({
      selectedSession: { id: 7, title: "Chat", messages: [], last_message_at: new Date(0).toISOString() } as never,
      pendingMessageRequests: {},
    });
    const sending = useChatStore.getState().sendMessage(7, "Hello");

    useAuthStore.getState().clearAuth();

    await expect(sending).rejects.toThrow("Stream aborted");
    expect(useChatStore.getState().error).toBeNull();
    expect(useChatStore.getState().selectedSession).toBeNull();
  });

  it("drops a document list that was still loading for the last account", async () => {
    signIn();
    let answer!: (value: unknown) => void;
    listDocuments.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const loading = useDocumentStore.getState().fetchDocuments();

    useAuthStore.getState().clearAuth();
    answer({ data: [{ id: 3, title: "Old account's file" } as DocumentResponse], count: 1 });
    await loading;

    expect(useDocumentStore.getState().documents).toEqual([]);
  });

  it("keeps an upload that finishes after sign-out out of the next account's list", async () => {
    signIn();
    let finish!: (value: unknown) => void;
    uploadDocument.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    const uploading = useDocumentStore.getState().uploadDocumentFile({ file: new File(["x"], "big.pdf") } as never);

    useAuthStore.getState().clearAuth();
    finish({ id: 5, title: "Last account's upload" } as DocumentResponse);
    await uploading;

    expect([useDocumentStore.getState().documents, useDocumentStore.getState().selectedDocument]).toEqual([[], null]);
  });

  it("tells a running batch that its account is gone", () => {
    signIn();
    const stillSignedIn = sameAccount();
    expect(stillSignedIn()).toBe(true);

    useAuthStore.getState().clearAuth();
    expect(stillSignedIn()).toBe(false);
    // Nor does it carry on for the next account
    useAuthStore.setState({ user: { id: 2 } as never, isAuthenticated: true });
    expect(stillSignedIn()).toBe(false);
  });

  it("never opens a chat that was still loading for the last account", async () => {
    signIn();
    let send!: (value: unknown) => void;
    getChatSessionById.mockReturnValueOnce(new Promise((resolve) => (send = resolve)));
    const opening = useChatStore.getState().fetchSessionById(3);

    useAuthStore.getState().clearAuth();
    send({ id: 3, title: "Last account's chat", messages: [{ id: 1, role: "user", content: "private" }] });
    await opening;

    expect([useChatStore.getState().selectedSession, useChatStore.getState().sessions]).toEqual([null, []]);
  });
});

