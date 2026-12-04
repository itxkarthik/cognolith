"use client";

import { FileText, MessageSquare, Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { type KeyboardEvent as ReactKeyboardEvent, useCallback, useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";

import { getSearchResultHref } from "@/components/features/search/searchResultHref";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Textarea } from "@/components/ui";
import { createChatSession } from "@/lib/api/chat";
import { globalSearch, searchErrorMessage } from "@/lib/api/search";
import { captureToInbox } from "@/lib/notes/quickCapture";
import { cn } from "@/lib/utils/cn";
import { useNoteStore } from "@/store/noteStore";
import type { SearchResultItem } from "@/types";

const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
const MOD = () => (isMac() ? "⌘" : "Ctrl");

const SHORTCUTS: { keys: () => string; label: string }[] = [
  { keys: () => `${MOD()} K`, label: "Open the command palette" },
  { keys: () => `${MOD()} Shift N  or  Q`, label: "Quick capture to Inbox" },
  { keys: () => "N", label: "New note" },
  { keys: () => "C", label: "New chat" },
  { keys: () => "/", label: "Search" },
  { keys: () => "[", label: "Show or hide the sidebar" },
  { keys: () => "?", label: "Show these shortcuts" },
];

interface Command {
  id: string;
  label: string;
  hint?: string;
  icon?: typeof FileText;
  run: () => void;
}

const RESULT_ICONS = { note: FileText, document: FileText, chat: MessageSquare } as const;

// Single-key shortcuts must not fire while the user is typing
function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

const OPEN_PALETTE_EVENT = "cognolith-open-palette";

/** Opens the search and command palette, as Ctrl/Cmd+K does (the sidebar's search button). */
export function openCommandPalette() {
  window.dispatchEvent(new Event(OPEN_PALETTE_EVENT));
}

export function CommandCenter({ onToggleSidebar }: { onToggleSidebar: () => void }) {
  const router = useRouter();
  const [open, setOpen] = useState<"palette" | "capture" | "help" | null>(null);
  const close = useCallback(() => setOpen(null), []);

  const newChat = useCallback(() => {
    createChatSession({ title: "New chat session" })
      .then((session) => router.push(`/dashboard/chat/${session.id}`))
      .catch((error: unknown) => toast.error(error instanceof Error ? error.message : "The chat could not be started."));
  }, [router]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const mod = isMac() ? event.metaKey : event.ctrlKey;
      const key = event.key.toLowerCase();
      if (mod && !event.altKey && key === "k") {
        event.preventDefault();
        setOpen((current) => (current === "palette" ? null : "palette"));
        return;
      }
      if (mod && event.shiftKey && key === "n") {
        event.preventDefault();
        setOpen("capture");
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey || isTypingTarget(event.target) || open !== null) return;
      const actions: Record<string, () => void> = {
        q: () => setOpen("capture"),
        n: () => router.push("/dashboard/notes?new=1"),
        c: newChat,
        "/": () => router.push("/dashboard/search"),
        "[": onToggleSidebar,
        "?": () => setOpen("help"),
      };
      const action = actions[event.key] ?? (event.shiftKey ? undefined : actions[key]);
      if (!action) return;
      event.preventDefault();
      action();
    };
    const onOpenPalette = () => setOpen("palette");
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener(OPEN_PALETTE_EVENT, onOpenPalette);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener(OPEN_PALETTE_EVENT, onOpenPalette);
    };
  }, [newChat, onToggleSidebar, open, router]);

  const go = (href: string) => () => router.push(href);
  const actions: Command[] = [
    { id: "new-note", label: "New note", hint: "N", icon: FileText, run: go("/dashboard/notes?new=1") },
    { id: "capture", label: "Quick capture to Inbox", hint: "Q", run: () => setOpen("capture") },
    { id: "new-chat", label: "New chat", hint: "C", icon: MessageSquare, run: newChat },
    { id: "search", label: "Search everything", hint: "/", icon: Search, run: go("/dashboard/search") },
    { id: "upload", label: "Upload a document", run: go("/dashboard/documents/upload") },
    { id: "sidebar", label: "Show or hide the sidebar", hint: "[", run: onToggleSidebar },
    { id: "shortcuts", label: "Keyboard shortcuts", hint: "?", run: () => setOpen("help") },
    { id: "go-notes", label: "Go to Notes", run: go("/dashboard/notes") },
    { id: "go-documents", label: "Go to Documents", run: go("/dashboard/documents") },
    { id: "go-chat", label: "Go to Chats", run: go("/dashboard/chat") },
    { id: "go-graph", label: "Go to Knowledge Base", run: go("/dashboard/knowledge-graph") },
    { id: "go-trash", label: "Go to Trash", run: go("/dashboard/trash") },
    { id: "go-settings", label: "Go to Settings", run: go("/dashboard/settings") },
  ];

  return (
    <>
      <Dialog open={open === "palette"} onOpenChange={(next) => setOpen(next ? "palette" : null)}>
        <DialogContent showCloseButton={false} className="top-[15%] translate-y-0 gap-0 p-0 sm:max-w-xl">
          <DialogTitle className="sr-only">Command palette</DialogTitle>
          <DialogDescription className="sr-only">Find a note, document or chat, or run an action.</DialogDescription>
          {open === "palette" ? (
            <Palette
              actions={actions}
              onRun={(command) => {
                // Close first, so an action that opens another dialog isn't closed by it
                close();
                command.run();
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>

      <QuickCapture open={open === "capture"} onClose={close} onOpenNote={(id) => router.push(`/dashboard/notes?note=${id}`)} />

      <Dialog open={open === "help"} onOpenChange={(next) => setOpen(next ? "help" : null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Keyboard shortcuts</DialogTitle>
            <DialogDescription>Single-key shortcuts work when you are not typing in a field.</DialogDescription>
          </DialogHeader>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
            {SHORTCUTS.map((shortcut) => (
              <div key={shortcut.label} className="contents">
                <dt>
                  <kbd className="whitespace-pre rounded-sm border border-border bg-muted px-1.5 py-0.5 font-mono text-xs">{shortcut.keys()}</kbd>
                </dt>
                <dd className="text-muted-foreground">{shortcut.label}</dd>
              </div>
            ))}
          </dl>
        </DialogContent>
      </Dialog>
    </>
  );
}

function Palette({ actions, onRun }: { actions: Command[]; onRun: (command: Command) => void }) {
  const router = useRouter();
  const listId = useId();
  const [query, setQuery] = useState("");
  // Results remember their query, so stale ones are never shown for a newer one
  const [searched, setSearched] = useState<{ query: string; results: SearchResultItem[]; failure: string | null } | null>(null);
  const [active, setActive] = useState(0);
  const latestRequest = useRef(0);
  const trimmed = query.trim();
  const shouldSearch = trimmed.length >= 2;
  const results = shouldSearch && searched?.query === trimmed ? searched.results : [];
  const isSearching = shouldSearch && searched?.query !== trimmed;
  const searchFailure = shouldSearch && searched?.query === trimmed ? searched.failure : null;

  useEffect(() => {
    if (!shouldSearch) return;
    const request = ++latestRequest.current;
    const timer = window.setTimeout(() => {
      globalSearch({ query: trimmed, pageSize: 8 })
        .then((response) => ({ results: response.results, failure: null }))
        .catch((caught: unknown) => ({ results: [], failure: searchErrorMessage(caught) }))
        .then((found) => {
          // A slower, older search must not replace a newer one's results
          if (request === latestRequest.current) setSearched({ query: trimmed, ...found });
        });
    }, 200);
    return () => window.clearTimeout(timer);
  }, [shouldSearch, trimmed]);

  const needle = trimmed.toLowerCase();
  const commands: Command[] = [
    ...actions.filter((action) => action.label.toLowerCase().includes(needle)),
    ...results.map((result) => ({
      id: `${result.entity_type}-${result.id}`,
      label: result.title || "Untitled",
      hint: result.entity_type,
      icon: RESULT_ICONS[result.entity_type],
      run: () => router.push(getSearchResultHref(result)),
    })),
  ];
  const activeIndex = Math.min(active, Math.max(commands.length - 1, 0));

  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (commands.length === 0) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((activeIndex + step + commands.length) % commands.length);
    } else if (event.key === "Enter" && commands[activeIndex]) {
      event.preventDefault();
      onRun(commands[activeIndex]);
    }
  };

  return (
    <div>
      <div className="flex items-center gap-2 border-b border-border px-3">
        <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
        <input
          autoFocus
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
          placeholder="Search notes, documents and chats, or type a command"
          role="combobox"
          aria-expanded
          aria-controls={listId}
          aria-activedescendant={commands[activeIndex] ? `${listId}-${commands[activeIndex].id}` : undefined}
          className="h-12 w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
        />
      </div>
      <ul id={listId} role="listbox" aria-label="Results" className="max-h-80 overflow-y-auto p-1">
        {commands.map((command, index) => {
          const Icon = command.icon;
          return (
            <li
              key={command.id}
              id={`${listId}-${command.id}`}
              role="option"
              aria-selected={index === activeIndex}
              onMouseMove={() => setActive(index)}
              onClick={() => onRun(command)}
              className={cn(
                "flex cursor-pointer items-center gap-2 rounded-sm px-2 py-2 text-sm",
                index === activeIndex ? "bg-accent text-foreground" : "text-muted-foreground"
              )}
            >
              {Icon ? <Icon className="h-4 w-4 shrink-0" /> : <span className="w-4 shrink-0" />}
              <span className="min-w-0 flex-1 truncate">{command.label}</span>
              {command.hint ? <span className="shrink-0 text-xs text-muted-foreground">{command.hint}</span> : null}
            </li>
          );
        })}
        {commands.length === 0 ? (
          <li className="px-2 py-6 text-center text-sm text-muted-foreground">{isSearching ? "Searching…" : searchFailure ?? "Nothing found"}</li>
        ) : searchFailure ? (
          // Matching actions fill the list, but a failed search must still say so
          <li role="status" className="px-2 py-2 text-xs text-muted-foreground">{searchFailure}</li>
        ) : null}
      </ul>
    </div>
  );
}

function QuickCapture({ open, onClose, onOpenNote }: { open: boolean; onClose: () => void; onOpenNote: (id: number) => void }) {
  const [text, setText] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  const save = async () => {
    if (isSaving || !text.trim()) return;
    setIsSaving(true);
    try {
      const note = await captureToInbox(text);
      setText("");
      onClose();
      void useNoteStore.getState().fetchFolders();
      toast.success("Saved to Inbox", { action: { label: "Open", onClick: () => onOpenNote(note.id) } });
    } catch (error) {
      // The text stays in the box, so nothing is lost
      toast.error(error instanceof Error ? error.message : "The note could not be saved.");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Quick capture</DialogTitle>
          <DialogDescription>Saved as a note in your Inbox folder. The first line is the title.</DialogDescription>
        </DialogHeader>
        <Textarea
          autoFocus
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              void save();
            }
          }}
          rows={6}
          placeholder="What's on your mind?"
          aria-label="Note text"
        />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" onClick={() => void save()} disabled={isSaving || !text.trim()}>
            {isSaving ? "Saving…" : `Save (${MOD()} Enter)`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
