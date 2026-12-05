import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ChatStreamEvent, StreamOptions } from "@/lib/api/stream";
import type { ChatMessageResponse, ChatResponse, ChatSessionSummary } from "@/types";

const editChatMessage = vi.fn();
vi.mock("@/lib/api/stream", () => ({
  editChatMessage: (...args: unknown[]) => editChatMessage(...args),
  streamChatMessage: vi.fn(),
  retryChatMessage: vi.fn(),
  cancelStreamingMessage: vi.fn(),
}));

const listChatSessions = vi.fn();
const getChatSessionById = vi.fn();
vi.mock("@/lib/api/chat", () => ({
  listChatSessions: (...args: unknown[]) => listChatSessions(...args),
  getChatSessionById: (...args: unknown[]) => getChatSessionById(...args),
  convertChatToNote: vi.fn(),
  createChatSession: vi.fn(),
}));

const { useChatStore, toSessionSummary } = await import("../chatStore");

const at = new Date(0).toISOString();

function message(id: number, role: "user" | "assistant", content: string): ChatMessageResponse {
  return { id, session_id: 7, role, content, created_at: at, updated_at: at };
}

const openSession: ChatResponse = {
  id: 7,
  user_id: 1,
  title: "Open chat",
  is_archived: false,
  is_pinned: false,
  last_message_at: at,
  created_at: at,
  updated_at: at,
  messages: [message(1, "user", "Hi"), message(2, "assistant", "Hello there")],
};

const listed: ChatSessionSummary = {
  ...toSessionSummary(openSession),
  title: "Renamed elsewhere",
};

describe("the chat session list", () => {
  beforeEach(() => {
    listChatSessions.mockReset();
    getChatSessionById.mockReset();
    useChatStore.setState({ sessions: [], total: 0, selectedSession: openSession, error: null });
  });

  it("keeps the open chat's messages when the list reloads", async () => {
    listChatSessions.mockResolvedValue({ data: [listed], count: 1, page_size: 30, has_more: false });

    await useChatStore.getState().fetchSessions();

    const state = useChatStore.getState();
    expect(state.sessions).toEqual([listed]);
    expect(state.selectedSession?.messages).toHaveLength(2);
  });

  it("lists a loaded session by its count and last non-empty message", async () => {
    getChatSessionById.mockResolvedValue({
      ...openSession,
      // A reply still streaming has no text yet
      messages: [...openSession.messages, message(3, "assistant", "")],
    });

    await useChatStore.getState().fetchSessionById(7);

    const [entry] = useChatStore.getState().sessions;
    expect(entry.message_count).toBe(3);
    expect(entry.last_message).toEqual({ role: "assistant", content: "Hello there" });
    expect("messages" in entry).toBe(false);
  });

  it("searches on the server and keeps only the newest results", async () => {
    let answerFirst: (value: unknown) => void = () => undefined;
    listChatSessions
      .mockReturnValueOnce(new Promise((resolve) => { answerFirst = resolve; }))
      .mockResolvedValueOnce({ data: [listed], count: 1, page_size: 30, has_more: false });

    const slow = useChatStore.getState().fetchSessions({ search: "k" });
    await useChatStore.getState().fetchSessions({ search: "kubernetes" });
    answerFirst({ data: [], count: 0, page_size: 30, has_more: false });
    await slow;

    expect(listChatSessions).toHaveBeenLastCalledWith(expect.objectContaining({ search: "kubernetes" }));
    expect(useChatStore.getState().sessions).toEqual([listed]);
    expect(useChatStore.getState().total).toBe(1);
  });

  it("drops the edited question and what followed it once the edit starts", async () => {
    const question = { ...message(5, "user", "Hi, reworded"), id: 5 };
    const reply = { ...message(6, "assistant", "New answer"), generation_status: "completed" };
    editChatMessage.mockImplementation(async (_session: number, _id: number, _content: string, options: StreamOptions) => {
      options.onEvent?.({ type: "generation_started", session_id: 7, user_message: question, assistant_message: { ...reply, content: "" } } as ChatStreamEvent);
      options.onEvent?.({ type: "completed", message: reply } as ChatStreamEvent);
    });
    useChatStore.setState({ pendingMessageRequests: {} });

    await useChatStore.getState().sendMessage(7, "Hi, reworded", 1);

    expect(editChatMessage).toHaveBeenCalledWith(7, 1, "Hi, reworded", expect.anything());
    expect(useChatStore.getState().selectedSession?.messages.map((item) => item.content)).toEqual(["Hi, reworded", "New answer"]);
    // The chat list shows the finished reply without a reload
    expect(useChatStore.getState().sessions.find((item) => item.id === 7)?.last_message?.content).toBe("New answer");
  });

  it("keeps a newer retry of an earlier answer when a later question is edited", async () => {
    const retried = { ...message(5, "assistant", "A1 retried"), generation_metadata: { reply_to_message_id: 1, retry_of: 2 } };
    useChatStore.setState({
      selectedSession: { ...openSession, messages: [...openSession.messages, message(3, "user", "Q2"), message(4, "assistant", "A2"), retried] },
      pendingMessageRequests: {},
    });
    const question = message(6, "user", "Q2 again");
    const reply = { ...message(7, "assistant", "A2 again"), generation_status: "completed" };
    editChatMessage.mockImplementation(async (_session: number, _id: number, _content: string, options: StreamOptions) => {
      options.onEvent?.({ type: "generation_started", session_id: 7, user_message: question, assistant_message: { ...reply, content: "" } } as ChatStreamEvent);
      options.onEvent?.({ type: "completed", message: reply } as ChatStreamEvent);
    });

    await useChatStore.getState().sendMessage(7, "Q2 again", 3);

    expect(useChatStore.getState().selectedSession?.messages.map((item) => item.content)).toEqual([
      "Hi", "Hello there", "A1 retried", "Q2 again", "A2 again",
    ]);
  });
});
