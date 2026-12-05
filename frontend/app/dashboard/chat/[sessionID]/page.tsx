"use client";

import { BookOpen, ChevronLeft, Download, MoreHorizontal, NotebookPen, PanelLeft, PanelRight, Pin, PinOff, Trash2 } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { ChatHistory } from "@/components/features/chat/ChatHistory";
import { ChatInput } from "@/components/features/chat/ChatInput";
import { useChatPanes } from "@/components/features/chat/ChatList";
import { SaveAsNote } from "@/components/features/chat/SaveAsNote";
import { SourceReference, sourceCount } from "@/components/features/chat/SourceReference";
import { initials } from "@/components/layout/AccountActions";
import { Button } from "@/components/ui/button";
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { useTextPrompt } from "@/components/ui/text-prompt";
import { deleteChatSession, exportChatMarkdown, updateChatSession, type ChatSessionUpdate } from "@/lib/api/chat";
import { getAIReadiness } from "@/lib/api/health";
import { listFolders } from "@/lib/api/notes";
import { getUserAISettings } from "@/lib/api/settings";
import { useAuth } from "@/lib/hooks/useAuth";
import { useChat } from "@/lib/hooks/useChat";
import { cn } from "@/lib/utils";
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
  const { confirm, dialog: confirmDialog } = useTextPrompt();
  const [saveOpen, setSaveOpen] = useState(false);
  const [sourcesOpen, setSourcesOpen] = useState(true);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [focus, setFocus] = useState<{ messageId: number; citation: number | null } | null>(null);
  const { listOpen, toggleList } = useChatPanes();
  const { user } = useAuth();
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
  // Set when it was asked from a note ("Ask about this note")
  const askedNote = Number(searchParams.get("note")) || undefined;
  useEffect(() => {
    if (!pendingAsk || askedRef.current || !activeSession || isSendingMessage) return;
    askedRef.current = true;
    router.replace(`/dashboard/chat/${sessionId}`);
    // The store already shows the error on the page
    sendMessage(sessionId, pendingAsk, undefined, askedNote).catch(() => undefined);
  }, [activeSession, askedNote, isSendingMessage, pendingAsk, router, sendMessage, sessionId]);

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
    const title = activeSession?.title || `Session ${sessionId}`;
    const agreed = await confirm({
      title: `Delete "${title}"?`,
      description: "All its messages are deleted too. This can't be undone.",
      confirmLabel: "Delete chat",
      destructive: true,
    });
    if (!agreed) return;
    try {
      await deleteChatSession(sessionId);
      setSelectedSession(null);
      router.push("/dashboard/chat");
      toast.success(`Deleted "${title}".`);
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

  // The sources pane follows the answer whose citation was clicked, else the latest answer with sources
  const answers = renderedMessages.filter((message) => message.role !== "user" && sourceCount(message.sources) > 0);
  const focused = (focus && answers.find((message) => message.id === focus.messageId)) ?? answers[answers.length - 1] ?? null;
  const cite = (messageId: number, citation: number) => {
    setFocus({ messageId, citation });
    if (!window.matchMedia("(min-width: 1200px)").matches || !sourcesOpen) setSheetOpen(true);
  };
  const sourcesBody = focused ? (
    <SourceReference sources={focused.sources} activeCitation={focus?.messageId === focused.id ? focus.citation : null} />
  ) : (
    <p className="text-mute">Sources appear here when an answer uses your notes or documents.</p>
  );

  if (Number.isNaN(sessionId) || sessionId <= 0) {
    return <p role="alert" className="p-5 text-danger">This chat address isn&apos;t valid.</p>;
  }

  const title = activeSession?.title || (isLoading ? "" : "Untitled chat");

  return (
    <div className={cn("grid min-h-0 flex-1 grid-cols-1", sourcesOpen && "min-[1200px]:grid-cols-[minmax(0,1fr)_300px]")}>
      <section aria-label="Conversation" className="flex min-h-0 min-w-0 flex-col">
        <header className="sticky top-0 z-10 flex h-14 shrink-0 items-center gap-1.5 border-b border-border bg-raised px-1.5 md:static md:h-12 md:px-3">
          <Button variant="ghost" size="icon" className="min-[860px]:hidden" asChild>
            <Link href="/dashboard/chat" aria-label="Back to chats">
              <ChevronLeft aria-hidden="true" />
            </Link>
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="hidden min-[860px]:inline-flex"
            aria-label={listOpen ? "Hide chat list" : "Show chat list"}
            aria-expanded={listOpen}
            onClick={toggleList}
          >
            <PanelLeft aria-hidden="true" strokeWidth={1.75} />
          </Button>
          {titleDraft !== null ? (
            <form
              className="min-w-0 flex-1"
              onSubmit={(event) => {
                event.preventDefault();
                const next = titleDraft.trim();
                setTitleDraft(null);
                if (next && next !== activeSession?.title) void changeSession({ title: next });
              }}
            >
              <Input
                value={titleDraft}
                onChange={(event) => setTitleDraft(event.target.value)}
                onBlur={(event) => event.currentTarget.form?.requestSubmit()}
                onKeyDown={(event) => {
                  if (event.key === "Escape") setTitleDraft(null);
                }}
                maxLength={255}
                autoFocus
                aria-label="Chat title"
                className="h-8"
              />
            </form>
          ) : (
            <h1 className="min-w-0 flex-1 truncate text-[15px] font-semibold md:text-[13.5px]">
              <button type="button" disabled={!activeSession} onClick={() => setTitleDraft(activeSession?.title ?? "")} title="Rename" className="max-w-full truncate rounded-sm text-left hover:underline">
                {title}
              </button>
            </h1>
          )}
          {activeSession ? (
            <label className="relative hidden h-6 items-center gap-1.5 rounded-md border border-border pl-2 pr-1 font-mono text-[11.5px] text-mute sm:inline-flex">
              <span
                aria-hidden="true"
                className={cn("size-1.5 rounded-full", aiStatus === "ready" ? "bg-sage" : aiStatus === "checking" ? "bg-mute" : "bg-danger")}
              />
              <span className="sr-only">Model for this chat</span>
              <select
                value={activeSession.llm_model ?? ""}
                onChange={(event) => void changeSession({ llm_model: event.target.value || null })}
                className="max-w-40 cursor-pointer appearance-none bg-transparent pr-1 outline-none"
              >
                <option value="">Default model · local</option>
                {activeSession.llm_model && !models.some((model) => model.name === activeSession.llm_model) ? (
                  <option value={activeSession.llm_model}>{activeSession.llm_model}</option>
                ) : null}
                {models.map((model) => (
                  <option key={model.name} value={model.name}>
                    {model.name} · local
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <Button
            variant="ghost"
            size="icon"
            className="hidden min-[1200px]:inline-flex"
            aria-label={sourcesOpen ? "Hide sources" : "Show sources"}
            aria-expanded={sourcesOpen}
            onClick={() => setSourcesOpen((open) => !open)}
          >
            <PanelRight aria-hidden="true" strokeWidth={1.75} />
          </Button>
          <Button variant="ghost" size="icon" className="min-[1200px]:hidden" aria-label="Sources" onClick={() => setSheetOpen(true)} disabled={answers.length === 0}>
            <BookOpen aria-hidden="true" strokeWidth={1.75} />
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label="Chat actions" disabled={!activeSession}>
                <MoreHorizontal aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => void changeSession({ is_pinned: !activeSession?.is_pinned })}>
                {activeSession?.is_pinned ? <PinOff aria-hidden="true" /> : <Pin aria-hidden="true" />}
                {activeSession?.is_pinned ? "Unpin" : "Pin to the top"}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setSaveOpen(true)} disabled={!activeSession?.messages.length}>
                <NotebookPen aria-hidden="true" />
                Save as a note
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void exportChat()}>
                <Download aria-hidden="true" />
                Export as Markdown
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => void deleteChat()} disabled={isSendingMessage}>
                <Trash2 aria-hidden="true" />
                Delete chat
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </header>

        {aiStatus === "unavailable" ? (
          <p role="status" className="flex items-center gap-2 border-b border-border px-4 py-2 font-mono text-[11.5px] text-mute md:px-5">
            <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-danger" />
            <span className="flex-1">Ollama isn&apos;t reachable, so answers can&apos;t be written.</span>
            <button
              type="button"
              className="text-sage hover:underline"
              onClick={() => {
                setAIStatus("checking");
                void checkAIReadiness();
              }}
            >
              Check again
            </button>
            <span aria-hidden="true">·</span>
            <Link href="/dashboard/settings?section=ai" className="text-sage hover:underline">
              Set up
            </Link>
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="border-b border-border px-4 py-2 text-danger md:px-5">
            {error}
          </p>
        ) : null}

        <div className="flex min-h-0 flex-1 justify-center overflow-y-auto px-4 pb-4 pt-6 md:px-8 md:pt-8">
          <div className="flex w-full max-w-[700px] flex-col">
            <ChatHistory
              messages={activeSession ? renderedMessages : []}
              isLoading={isLoading}
              streamingMessageId={streamingMessageId}
              userInitials={initials(user?.full_name, user?.email)}
              onCite={cite}
              onRetry={(messageId) => retryMessage(sessionId, messageId).then(() => undefined)}
              onEdit={isSendingMessage ? undefined : (messageId, content) => sendMessage(sessionId, content, messageId).then(() => undefined)}
            />
          </div>
        </div>

        <div className="flex justify-center px-3 pb-3 pt-2 md:px-5 md:pb-[18px]">
          <div className="w-full max-w-[700px]">
            <ChatInput
              disabled={!activeSession || aiStatus !== "ready"}
              isGenerating={isSendingMessage}
              onCancel={() => cancelMessage(sessionId)}
              onSend={(content) => sendMessage(sessionId, content).then(() => undefined)}
            />
          </div>
        </div>
      </section>

      <aside aria-label="Sources" className={cn("hidden min-h-0 flex-col border-l border-border bg-panel", sourcesOpen && "min-[1200px]:flex")}>
        <div className="flex h-12 shrink-0 items-center border-b border-border px-4 font-mono text-[11px] font-medium tracking-[0.02em] text-mute">
          SOURCES · {focused ? sourceCount(focused.sources) : 0}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-3">{sourcesBody}</div>
        <p className="border-t border-border px-4 py-3.5 font-mono text-[11.5px] leading-[17px] text-mute">
          Answers only use your own notes and documents. Nothing leaves this server.
        </p>
      </aside>

      <Drawer open={sheetOpen} onOpenChange={setSheetOpen}>
        <DrawerContent>
          <DrawerHeader>
            <DrawerTitle>Sources</DrawerTitle>
            <DrawerDescription>The notes and documents this answer used.</DrawerDescription>
          </DrawerHeader>
          <div className="max-h-[60dvh] overflow-y-auto px-4 pb-6">{sourcesBody}</div>
        </DrawerContent>
      </Drawer>

      <SaveAsNote
        open={saveOpen}
        onOpenChange={setSaveOpen}
        defaultTitle={activeSession?.title}
        folders={folders}
        isSaving={isSavingAsNote}
        onSave={async (payload) => {
          const note = await saveSessionAsNote(sessionId, payload);
          toast.success(`Saved as "${note.title}"`, {
            action: { label: "Open", onClick: () => router.push(`/dashboard/notes?note=${note.id}`) },
          });
        }}
      />
      {confirmDialog}
    </div>
  );
}
