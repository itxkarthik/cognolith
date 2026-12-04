"use client";

import { ArrowLeft, Download, Loader2, Pin, PinOff, RefreshCw, Trash2 } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { ChatHistory } from "@/components/features/chat/ChatHistory";
import { ChatInput } from "@/components/features/chat/ChatInput";
import { SaveAsNote } from "@/components/features/chat/SaveAsNote";
import { deleteChatSession, exportChatMarkdown, updateChatSession, type ChatSessionUpdate } from "@/lib/api/chat";
import { listFolders } from "@/lib/api/notes";
import { getUserAISettings } from "@/lib/api/settings";
import { getAIReadiness } from "@/lib/api/health";
import { useChat } from "@/lib/hooks/useChat";
import { useChatStore } from "@/store/chatStore";
import type { NoteFolder, OllamaModelOption } from "@/types";

export default function ChatSessionPage() {
  const params = useParams<{ sessionID: string }>();
  const router = useRouter();
  const searchParams = useSearchParams();
  const askedRef = useRef(false);
  const [models, setModels] = useState<OllamaModelOption[]>([]);
  const [titleDraft, setTitleDraft] = useState<string | null>(null);
  const [folders, setFolders] = useState<NoteFolder[]>([]);
  const [savedStatus, setSavedStatus] = useState<string | null>(null);
  const [aiStatus, setAIStatus] = useState<"checking" | "ready" | "unavailable">("checking");

  const checkAIReadiness = useCallback(async () => {
    try {
      const readiness = await getAIReadiness();
      setAIStatus(readiness.dependencies.ollama === "up" ? "ready" : "unavailable");
    } catch {
      setAIStatus("unavailable");
    }
  }, []);

  const rawSessionId = Array.isArray(params.sessionID) ? params.sessionID[0] : params.sessionID;
  const sessionId = Number(rawSessionId);

  const {
    selectedSession,
    renderedMessages,
    isLoading,
    isSendingMessage,
    isSavingAsNote,
    streamingMessageId,
    error,
    fetchSessionById,
    sendMessage,
    cancelMessage,
    retryMessage,
    saveSessionAsNote,
    setSelectedSession,
    clearError,
  } = useChat();

  const activeSession = useMemo(() => {
    if (!selectedSession || selectedSession.id !== sessionId) {
      return null;
    }
    return selectedSession;
  }, [selectedSession, sessionId]);

  useEffect(() => {
    if (Number.isNaN(sessionId) || sessionId <= 0) return;
    void fetchSessionById(sessionId);
  }, [fetchSessionById, sessionId]);

  // A question asked from the dashboard arrives as ?ask=; send it once, then drop it so a refresh can't resend it
  const pendingAsk = searchParams.get("ask")?.trim();
  useEffect(() => {
    if (!pendingAsk || askedRef.current || !activeSession || isSendingMessage) return;
    askedRef.current = true;
    router.replace(`/dashboard/chat/${sessionId}`);
    void sendMessage(sessionId, pendingAsk);
  }, [activeSession, isSendingMessage, pendingAsk, router, sendMessage, sessionId]);

  useEffect(() => {
    void getUserAISettings().then((response) => setModels(response.available_models)).catch(() => setModels([]));
  }, []);

  // Keeps the messages in the store: a reply may be streaming into them
  const changeSession = async (payload: ChatSessionUpdate) => {
    try {
      const updated = await updateChatSession(sessionId, payload);
      const current = useChatStore.getState().selectedSession;
      if (current?.id === sessionId) setSelectedSession({ ...current, title: updated.title, is_pinned: updated.is_pinned, llm_model: updated.llm_model });
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "The chat could not be changed.");
    }
  };

  const exportChat = async () => {
    try {
      const url = URL.createObjectURL(await exportChatMarkdown(sessionId));
      const link = document.createElement("a");
      link.href = url;
      link.download = `chat-${sessionId}.md`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "The export failed.");
    }
  };

  const deleteChat = async () => {
    if (!window.confirm(`Delete "${activeSession?.title || `Session ${sessionId}`}" and all its messages? This cannot be undone.`)) return;
    try {
      await deleteChatSession(sessionId);
      setSelectedSession(null);
      router.push("/dashboard/chat");
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "The chat could not be deleted.");
    }
  };

  useEffect(() => {
    void listFolders().then((response) => setFolders(response)).catch(() => setFolders([]));
  }, []);

  useEffect(() => {
    const initialCheckId = window.setTimeout(() => {
      void checkAIReadiness();
    }, 0);
    const intervalId = window.setInterval(() => {
      void checkAIReadiness();
    }, 15000);

    return () => {
      window.clearTimeout(initialCheckId);
      window.clearInterval(intervalId);
    };
  }, [checkAIReadiness]);

  useEffect(() => {
    return () => {
      clearError();
    };
  }, [clearError]);

  if (Number.isNaN(sessionId) || sessionId <= 0) {
    return (
      <div className="space-y-4 border border-border bg-background p-6">
        <p className="text-sm text-danger">Invalid session id.</p>
        <Link href="/dashboard/chat" className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-4 w-4" />
          Back to Sessions
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <section className="border border-border bg-background p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <Link href="/dashboard/chat" className="inline-flex items-center gap-2 text-xs text-muted-foreground hover:text-foreground">
              <ArrowLeft className="h-3.5 w-3.5" />
              All Sessions
            </Link>
            {titleDraft !== null ? (
              <form
                className="mt-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  const title = titleDraft.trim();
                  setTitleDraft(null);
                  if (title && title !== activeSession?.title) void changeSession({ title });
                }}
              >
                <input value={titleDraft} onChange={(event) => setTitleDraft(event.target.value)} onBlur={(event) => event.currentTarget.form?.requestSubmit()} onKeyDown={(event) => { if (event.key === "Escape") setTitleDraft(null); }} maxLength={255} autoFocus aria-label="Chat title" className="w-full border border-border bg-background px-2 py-1 text-2xl font-bold text-foreground" />
              </form>
            ) : (
              <h1 className="mt-2 break-words text-2xl font-bold text-foreground sm:text-3xl">
                <button type="button" disabled={!activeSession} onClick={() => setTitleDraft(activeSession?.title ?? "")} title="Rename" className="text-left hover:underline">
                  {activeSession?.title || `Session ${sessionId}`}
                </button>
              </h1>
            )}
            <p className="mt-1 text-sm text-muted-foreground">{activeSession ? `${activeSession.messages.length} messages` : "Loading conversation..."}</p>
          </div>
          {activeSession ? (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <select
                value={activeSession.llm_model ?? ""}
                onChange={(event) => void changeSession({ llm_model: event.target.value || null })}
                aria-label="Model for this chat"
                className="border border-border bg-background px-2 py-1.5"
              >
                <option value="">Default model</option>
                {activeSession.llm_model && !models.some((model) => model.name === activeSession.llm_model) ? <option value={activeSession.llm_model}>{activeSession.llm_model}</option> : null}
                {models.map((model) => <option key={model.name} value={model.name}>{model.name}</option>)}
              </select>
              <button type="button" onClick={() => void changeSession({ is_pinned: !activeSession.is_pinned })} aria-label={activeSession.is_pinned ? "Unpin" : "Pin"} title={activeSession.is_pinned ? "Unpin" : "Pin"} className="border border-border p-2 hover:bg-accent">
                {activeSession.is_pinned ? <PinOff className="h-4 w-4" /> : <Pin className="h-4 w-4" />}
              </button>
              <button type="button" onClick={() => void exportChat()} aria-label="Export as Markdown" title="Export as Markdown" className="border border-border p-2 hover:bg-accent">
                <Download className="h-4 w-4" />
              </button>
              <button type="button" onClick={() => void deleteChat()} disabled={isSendingMessage} aria-label="Delete chat" title="Delete chat" className="border border-danger/40 p-2 text-danger hover:bg-danger/10 disabled:opacity-50">
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ) : null}
        </div>
      </section>

      {error ? <p className="rounded-sm border border-danger/40 bg-danger/10 p-3 text-sm text-danger">{error}</p> : null}

      {aiStatus !== "ready" ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border border-border bg-muted px-3 py-2 text-sm text-muted-foreground">
          <span className="inline-flex items-center gap-2">
            {aiStatus === "checking" ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            {aiStatus === "checking"
              ? "Checking local AI..."
              : "Local AI is unavailable. Start the Ollama profile, then retry."}
          </span>
          {aiStatus === "unavailable" ? (
            <button
              type="button"
              onClick={() => {
                setAIStatus("checking");
                void checkAIReadiness();
              }}
              className="inline-flex items-center gap-2 border border-border bg-background px-2.5 py-1.5 text-xs font-medium text-foreground hover:bg-muted"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Retry
            </button>
          ) : null}
        </div>
      ) : null}

      {savedStatus ? <p className="rounded-sm border border-border bg-muted p-3 text-sm text-foreground">{savedStatus}</p> : null}

      <ChatHistory messages={activeSession ? renderedMessages : []} isLoading={isLoading} streamingMessageId={streamingMessageId} onRetry={(messageId) => retryMessage(sessionId, messageId).then(() => undefined)} onEdit={isSendingMessage ? undefined : (messageId, content) => sendMessage(sessionId, content, messageId).then(() => undefined)} />

      <ChatInput
        disabled={!activeSession || aiStatus !== "ready"}
        isGenerating={isSendingMessage}
        onCancel={() => cancelMessage(sessionId)}
        onSend={async (content) => {
          setSavedStatus(null);
          await sendMessage(sessionId, content);
        }}
      />

      <SaveAsNote
        defaultTitle={activeSession?.title || `Session ${sessionId}`}
        folders={folders}
        isSaving={isSavingAsNote}
        onSave={async (payload) => {
          const note = await saveSessionAsNote(sessionId, payload);
          setSavedStatus(`Saved as note: \"${note.title}\"`);
        }}
      />
    </div>
  );
}
