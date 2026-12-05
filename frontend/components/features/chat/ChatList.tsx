"use client";

import { Pin, Plus } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useChat } from "@/lib/hooks/useChat";
import { localIsoDate } from "@/lib/utils/dates";
import { cn } from "@/lib/utils/cn";
import type { ChatSessionSummary } from "@/types";

/** Whether the chat list pane is open on wide screens; the conversation header toggles it. */
export const ChatPanesContext = createContext<{ listOpen: boolean; toggleList: () => void }>({
  listOpen: true,
  toggleList: () => undefined,
});
export const useChatPanes = () => useContext(ChatPanesContext);

/** Chats grouped for the list: pinned first, then by how recently they were used. */
export function groupSessions(sessions: ChatSessionSummary[], now = new Date()): { label: string; items: ChatSessionSummary[] }[] {
  const today = localIsoDate(now);
  const yesterday = localIsoDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
  const weekAgo = localIsoDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 7));
  const groups = new Map<string, ChatSessionSummary[]>();
  for (const session of sessions) {
    const day = localIsoDate(new Date(session.last_message_at));
    const label = session.is_pinned
      ? "PINNED"
      : day === today
        ? "TODAY"
        : day === yesterday
          ? "YESTERDAY"
          : day > weekAgo
            ? "LAST 7 DAYS"
            : "OLDER";
    groups.set(label, [...(groups.get(label) ?? []), session]);
  }
  return ["PINNED", "TODAY", "YESTERDAY", "LAST 7 DAYS", "OLDER"]
    .filter((label) => groups.has(label))
    .map((label) => ({ label, items: groups.get(label)! }));
}

export function ChatList({ className }: { className?: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const { sessions, isLoading, isCreatingSession, error, fetchSessions, createSession } = useChat();
  const [search, setSearch] = useState("");
  const groups = useMemo(() => groupSessions(sessions), [sessions]);

  // Refetched on navigation too, so a chat just asked in moves to the top
  useEffect(() => {
    const timer = setTimeout(() => void fetchSessions({ skip: 0, limit: 60, search: search.trim() || undefined }), search ? 300 : 0);
    return () => clearTimeout(timer);
  }, [fetchSessions, pathname, search]);

  const newChat = async () => {
    try {
      const session = await createSession({ title: "New chat" });
      router.push(`/dashboard/chat/${session.id}`);
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "The chat could not be started.");
    }
  };

  return (
    <section aria-label="Chats" className={cn("min-h-0 min-w-0 flex-col border-border min-[860px]:border-r", className)}>
      <div className="flex h-14 shrink-0 items-center gap-1.5 border-b border-border pl-4 pr-1.5 md:h-12 md:pr-3">
        <h1 className="flex-1 text-[17px] font-semibold md:text-[13.5px]">Chats</h1>
        <Button variant="ghost" size="icon" aria-label="New chat" title="New chat" onClick={() => void newChat()} disabled={isCreatingSession}>
          <Plus aria-hidden="true" strokeWidth={1.75} />
        </Button>
      </div>
      <div className="p-2.5">
        <label htmlFor="chat-search" className="sr-only">
          Search chats
        </label>
        <Input
          id="chat-search"
          type="search"
          value={search}
          maxLength={200}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search chats and messages"
          className="h-[30px]"
        />
      </div>
      <nav aria-label="Chat list" className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-1.5 pb-3">
        {isLoading && sessions.length === 0 ? (
          <div aria-busy="true" aria-label="Loading chats" className="flex flex-col gap-3 px-2.5 py-2">
            {[0, 1, 2].map((key) => (
              <div key={key} className="flex flex-col gap-1.5">
                <Skeleton className="h-3.5 w-32" />
                <Skeleton className="h-3 w-44" />
              </div>
            ))}
          </div>
        ) : error && sessions.length === 0 ? (
          <p role="alert" className="px-2.5 py-2 text-mute">
            {error}
          </p>
        ) : sessions.length === 0 ? (
          <p className="px-2.5 py-2 text-mute">{search.trim() ? "No chats match." : "No chats yet. Start one with +."}</p>
        ) : (
          groups.map((group) => (
            <div key={group.label} className="flex flex-col gap-0.5">
              <h2 className="px-2.5 pb-1 pt-3 font-mono text-[11px] font-medium tracking-[0.02em] text-mute first:pt-1.5">{group.label}</h2>
              {group.items.map((session) => {
                const href = `/dashboard/chat/${session.id}`;
                const active = pathname === href;
                return (
                  <Link
                    key={session.id}
                    href={href}
                    aria-current={active ? "page" : undefined}
                    data-list-row
                    className={cn("flex flex-col gap-0.5 rounded-md px-2.5 py-2 hover:bg-subtle", active && "bg-subtle")}
                  >
                    <span className="flex items-center gap-1.5 font-medium">
                      {session.is_pinned ? <Pin aria-label="Pinned" className="size-3 shrink-0 text-mute" /> : null}
                      <span className="truncate">{session.title || "Untitled chat"}</span>
                    </span>
                    <span className="truncate text-mute">{session.last_message?.content || "No messages yet"}</span>
                  </Link>
                );
              })}
            </div>
          ))
        )}
      </nav>
    </section>
  );
}
