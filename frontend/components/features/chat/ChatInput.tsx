"use client";

import { ArrowUp, Square } from "lucide-react";
import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";

interface ChatInputProps {
  onSend: (content: string) => Promise<void>;
  disabled?: boolean;
  isGenerating?: boolean;
  onCancel?: () => Promise<void>;
  placeholder?: string;
}

export function ChatInput({ onSend, disabled = false, isGenerating = false, onCancel, placeholder = "Ask a follow-up" }: ChatInputProps) {
  const [content, setContent] = useState("");
  const isSubmittingRef = useRef(false);

  const handleSubmit = async () => {
    const trimmed = content.trim();
    if (!trimmed || disabled || isSubmittingRef.current) return;

    isSubmittingRef.current = true;
    try {
      await onSend(trimmed);
      setContent("");
    } catch {
      // The page displays the request error. Keep the draft available for retry.
    } finally {
      isSubmittingRef.current = false;
    }
  };

  return (
    <div className="flex flex-col rounded-lg border border-[var(--hairline-strong)] bg-panel focus-within:border-sage/50">
      <label htmlFor="chat-message" className="sr-only">
        Message
      </label>
      <textarea
        id="chat-message"
        value={content}
        onChange={(event) => setContent(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            void handleSubmit();
          }
        }}
        rows={2}
        disabled={disabled}
        enterKeyHint="send"
        placeholder={placeholder}
        className="max-h-48 min-h-[3.25rem] resize-none bg-transparent px-3.5 pt-3 text-[13px] leading-5 outline-none placeholder:text-mute disabled:cursor-not-allowed disabled:opacity-60 [field-sizing:content]"
      />
      <div className="flex items-center gap-1.5 px-2 pb-2 pt-1.5">
        <span className="flex-1 pr-1.5 text-right font-mono text-[11px] text-mute max-md:hidden">
          {isGenerating ? "Writing the answer…" : "Enter to send · Shift+Enter for a new line"}
        </span>
        <span className="flex-1 md:hidden" />
        <Button
          type="button"
          size="icon"
          variant={isGenerating ? "destructive" : "default"}
          className="size-8"
          onClick={() => {
            void (isGenerating ? onCancel?.() : handleSubmit());
          }}
          disabled={isGenerating ? !onCancel : disabled || !content.trim()}
          aria-label={isGenerating ? "Stop the answer" : "Send"}
        >
          {isGenerating ? <Square aria-hidden="true" className="size-3 fill-current" /> : <ArrowUp aria-hidden="true" className="size-4" strokeWidth={2} />}
        </Button>
      </div>
    </div>
  );
}
