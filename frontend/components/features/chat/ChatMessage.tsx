"use client";

import { Copy, Pencil, RefreshCw } from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { ChatMessageResponse } from "@/types";

import { RetrievalDiagnostics } from "./RetrievalDiagnostics";
import { CitationChip, sourceCount } from "./SourceReference";
import { BrandMark } from "@/components/shared/BrandMark";

/**
 * Message text with **bold**, `code` and each [n] citation turned into a chip.
 * shortcut: inline Markdown only; lists and code fences stay as plain text, add a Markdown renderer if answers need them.
 */
export function withCitations(content: string, onCite?: (id: number) => void): ReactNode[] {
  return content.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`|\[\d{1,3}\])/g).map((part, index) => {
    if (/^\*\*[^*\n]+\*\*$/.test(part)) {
      return <strong key={index} className="font-semibold">{withCitations(part.slice(2, -2), onCite)}</strong>;
    }
    if (/^`[^`\n]+`$/.test(part)) {
      return <code key={index} className="rounded bg-subtle px-1 py-px font-mono text-[13px]">{part.slice(1, -1)}</code>;
    }
    const match = /^\[(\d{1,3})\]$/.exec(part);
    if (!match) return part;
    const id = Number(match[1]);
    return <CitationChip key={index} id={id} onClick={onCite ? () => onCite(id) : undefined} />;
  });
}

const action = "inline-flex h-[26px] items-center gap-1.5 rounded-md px-2 font-mono text-[11.5px] text-mute hover:bg-subtle hover:text-foreground disabled:opacity-50";

interface ChatMessageProps {
  message: ChatMessageResponse;
  userInitials: string;
  isStreaming?: boolean;
  onRetry?: (messageId: number) => Promise<void>;
  // Absent while a reply is being written
  onEdit?: (messageId: number, content: string) => Promise<void>;
  onCite?: (messageId: number, citation: number) => void;
}

export function ChatMessage({ message, userInitials, isStreaming = false, onRetry, onEdit, onCite }: ChatMessageProps) {
  const isUser = message.role === "user";
  const [draft, setDraft] = useState<string | null>(null);
  const canEdit = isUser && message.id > 0 && onEdit !== undefined;
  const time = new Date(message.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const sources = sourceCount(message.sources);
  const seconds = typeof message.response_time_ms === "number" ? `${(message.response_time_ms / 1000).toFixed(1)}s` : null;
  const stopped = message.generation_status === "cancelled" || message.generation_status === "failed";
  const meta = isUser
    ? `You · ${time}`
    : ["Cognolith", seconds, sources ? `${sources} ${sources === 1 ? "source" : "sources"}` : null].filter(Boolean).join(" · ");

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message.content);
      toast.success("Copied");
    } catch {
      toast.error("Copying isn't allowed here.");
    }
  };

  return (
    <article className="flex gap-3" aria-label={isUser ? "Your message" : "Answer"}>
      {isUser ? (
        <span aria-hidden="true" className="grid size-[26px] shrink-0 place-items-center rounded-full bg-subtle font-mono text-[10.5px] font-medium">
          {userInitials}
        </span>
      ) : (
        <BrandMark size={26} />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-2 pt-0.5">
        <span className="font-mono text-[11.5px] text-mute">{meta}</span>

        {draft !== null ? (
          <form
            className="flex flex-col gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              const content = draft.trim();
              if (!content || !onEdit) return;
              setDraft(null);
              void onEdit(message.id, content).catch(() => undefined); // the store shows the error
            }}
          >
            <Textarea value={draft} onChange={(event) => setDraft(event.target.value)} rows={3} autoFocus aria-label="Edited message" />
            <p className="text-mute">The answers after this message will be replaced.</p>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setDraft(null)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={!draft.trim() || !onEdit}>
                Send
              </Button>
            </div>
          </form>
        ) : (
          <p className="whitespace-pre-wrap break-words text-[15px] leading-[25px]">
            {isUser ? message.content : withCitations(message.content, onCite ? (id) => onCite(message.id, id) : undefined)}
            {isStreaming ? <span aria-hidden="true" className="ml-0.5 inline-block w-2 animate-pulse text-sage motion-reduce:animate-none">▍</span> : null}
          </p>
        )}

        {!isUser && message.generation_metadata?.repairing && isStreaming ? <p className="text-mute">Checking the answer against your sources…</p> : null}
        {!isUser && stopped ? (
          <p className="text-mute">{message.generation_status === "cancelled" ? "Stopped." : message.generation_error || "The answer failed."}</p>
        ) : null}

        {draft === null && !isStreaming ? (
          <div className="-ml-2 flex flex-wrap gap-0.5">
            {message.content ? (
              <button type="button" onClick={() => void copy()} className={action}>
                <Copy aria-hidden="true" className="size-[13px]" strokeWidth={1.75} />
                Copy
              </button>
            ) : null}
            {!isUser && stopped && onRetry ? (
              <button type="button" onClick={() => void onRetry(message.id)} className={action}>
                <RefreshCw aria-hidden="true" className="size-[13px]" strokeWidth={1.75} />
                Retry
              </button>
            ) : null}
            {canEdit ? (
              <button type="button" onClick={() => setDraft(message.content)} className={action}>
                <Pencil aria-hidden="true" className="size-[13px]" strokeWidth={1.75} />
                Edit
              </button>
            ) : null}
          </div>
        ) : null}
        {!isUser ? <RetrievalDiagnostics metadata={message.generation_metadata} /> : null}
      </div>
    </article>
  );
}
