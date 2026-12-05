"use client";

import { useEffect, useMemo, useRef } from "react";

import { Skeleton } from "@/components/ui/skeleton";
import { orderChatThread } from "@/lib/chatThread";
import type { ChatMessageResponse } from "@/types";

import { ChatMessage } from "./ChatMessage";

interface ChatHistoryProps {
  messages: ChatMessageResponse[];
  isLoading?: boolean;
  streamingMessageId?: number | null;
  onRetry?: (messageId: number) => Promise<void>;
  onEdit?: (messageId: number, content: string) => Promise<void>;
  onCite?: (messageId: number, citation: number) => void;
  userInitials: string;
}

export function ChatHistory({ messages, isLoading = false, streamingMessageId = null, onRetry, onEdit, onCite, userInitials }: ChatHistoryProps) {
  const bottomAnchorRef = useRef<HTMLDivElement | null>(null);
  const threadRef = useRef<HTMLDivElement | null>(null);
  // Retried replies sit next to their question, not at the end
  const orderedMessages = useMemo(() => orderChatThread(messages), [messages]);

  useEffect(() => {
    const last = orderedMessages[orderedMessages.length - 1];
    if (streamingMessageId !== null && last?.id !== streamingMessageId) {
      // A retry of an earlier reply streams mid-thread; follow it there
      threadRef.current
        ?.querySelector(`[data-message-id="${streamingMessageId}"]`)
        ?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      return;
    }
    bottomAnchorRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [orderedMessages, streamingMessageId]);

  if (isLoading && messages.length === 0) {
    return (
      <div aria-busy="true" aria-label="Loading messages" className="flex flex-col gap-7">
        {[0, 1].map((key) => (
          <div key={key} className="flex gap-3">
            <Skeleton className="size-[26px] rounded-full" />
            <div className="flex flex-1 flex-col gap-2">
              <Skeleton className="h-3 w-24" />
              <Skeleton className="h-4 w-4/5" />
              <Skeleton className="h-4 w-3/5" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (messages.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-1 py-16 text-center">
        <p className="text-[15px] font-medium">Ask about your notes and documents</p>
        <p className="text-mute">Answers cite the notes and files they use. Anything else is answered from the model alone.</p>
      </div>
    );
  }

  return (
    <div ref={threadRef} className="flex flex-col gap-7">
      {orderedMessages.map((message) => (
        <div key={message.id} data-message-id={message.id}>
          <ChatMessage
            message={message}
            userInitials={userInitials}
            isStreaming={streamingMessageId === message.id}
            onRetry={onRetry}
            onEdit={onEdit}
            onCite={onCite}
          />
        </div>
      ))}
      <div ref={bottomAnchorRef} />
    </div>
  );
}
