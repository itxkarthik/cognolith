"use client";

import { Bot, Pencil, RefreshCw, UserRound } from "lucide-react";
import { useState } from "react";

import type { ChatMessageResponse } from "@/types";

import { SourceReference } from "./SourceReference";
import { RetrievalDiagnostics } from "./RetrievalDiagnostics";

interface ChatMessageProps {
  message: ChatMessageResponse;
  isStreaming?: boolean;
  onRetry?: (messageId: number) => Promise<void>;
  // Absent while a reply is being written
  onEdit?: (messageId: number, content: string) => Promise<void>;
}

export function ChatMessage({ message, isStreaming = false, onRetry, onEdit }: ChatMessageProps) {
  const isUser = message.role === "user";
  const [draft, setDraft] = useState<string | null>(null);
  const canEdit = isUser && message.id > 0 && onEdit !== undefined;
  const timestamp = new Date(message.created_at).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });

  return (
    <div className={`flex ${isUser ? "justify-end" : "justify-start"}`}>
      <div className={`max-w-[85%] border px-3 py-2 md:max-w-[78%] ${isUser ? "border-border bg-muted text-foreground" : "border-border bg-background text-foreground"}`}>
        <div className="mb-1.5 flex items-center justify-between gap-3 text-[10px] text-muted-foreground">
          <div className="flex items-center gap-1.5">
            {isUser ? <UserRound className="h-3.5 w-3.5" /> : <Bot className="h-3.5 w-3.5" />}
            <span>{isUser ? "You" : "Assistant"}</span>
          </div>
          <span className="flex items-center gap-2">
            {canEdit && draft === null ? (
              <button type="button" onClick={() => setDraft(message.content)} aria-label="Edit message" className="hover:text-foreground">
                <Pencil className="h-3 w-3" />
              </button>
            ) : null}
            {timestamp}
          </span>
        </div>

        {draft !== null ? (
          <form
            className="space-y-2"
            onSubmit={(event) => {
              event.preventDefault();
              const content = draft.trim();
              if (!content || !onEdit) return;
              setDraft(null);
              void onEdit(message.id, content).catch(() => undefined); // the store shows the error
            }}
          >
            <textarea value={draft} onChange={(event) => setDraft(event.target.value)} rows={3} autoFocus aria-label="Edited message" className="w-full resize-y border border-border bg-background p-2 text-sm" />
            <p className="text-[11px] text-muted-foreground">The answers after this message will be replaced.</p>
            <div className="flex justify-end gap-2 text-xs">
              <button type="button" onClick={() => setDraft(null)} className="border border-border px-2 py-1 hover:bg-accent">Cancel</button>
              <button type="submit" disabled={!draft.trim() || !onEdit} className="border border-border bg-primary px-2 py-1 text-primary-foreground disabled:opacity-60">Send</button>
            </div>
          </form>
        ) : (
          <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">
            {message.content}
            {isStreaming ? <span className="ml-1 inline-block animate-pulse text-muted-foreground">|</span> : null}
          </p>
        )}

        {!isUser ? <SourceReference sources={message.sources} /> : null}
        {!isUser && message.generation_metadata?.repairing && isStreaming ? <p className="mt-2 text-xs text-muted-foreground">Improving grounding...</p> : null}
        {!isUser && (message.generation_status === "cancelled" || message.generation_status === "failed") ? (
          <div className="mt-2 flex items-center gap-2 border-t border-border pt-2 text-xs text-muted-foreground">
            <span>{message.generation_status === "cancelled" ? "Stopped" : "Response failed"}</span>
            {onRetry ? <button type="button" onClick={() => void onRetry(message.id)} className="inline-flex items-center gap-1 text-foreground hover:underline"><RefreshCw className="h-3 w-3" /> Retry</button> : null}
          </div>
        ) : null}
        {!isUser ? <RetrievalDiagnostics metadata={message.generation_metadata} /> : null}
      </div>
    </div>
  );
}
