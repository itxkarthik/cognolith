"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { CalendarDays, PanelRight, Plus, Upload } from "lucide-react";
import { toast } from "sonner";

import { AskPane } from "@/components/features/dashboard/AskPane";
import { RecentDocuments, RecentNotes } from "@/components/features/dashboard/RecentTables";
import { initials } from "@/components/layout/AccountActions";
import { PageHeader, PagePanel } from "@/components/layout/PagePanel";
import { Button } from "@/components/ui/button";
import { listChatSessions } from "@/lib/api/chat";
import { listDocuments } from "@/lib/api/documents";
import { fetchFullGraph } from "@/lib/api/graph";
import { type AIReadiness, getAIReadiness } from "@/lib/api/health";
import { listFolders, listNotes, openDailyNote } from "@/lib/api/notes";
import { usePreference } from "@/lib/devicePreferences";
import { useAuth } from "@/lib/hooks/useAuth";
import { greeting, localIsoDate, relativeTime } from "@/lib/utils/dates";
import { cn } from "@/lib/utils/cn";
import type { DocumentResponse, NoteFolder, NoteResponse } from "@/types";

interface DashboardData {
  notes: NoteResponse[];
  noteCount: number;
  folders: NoteFolder[];
  documents: DocumentResponse[];
  documentCount: number;
  chatCount: number;
  lastChatAt: string | null;
  links: { count: number; more: boolean; example: string | null } | null;
  readiness: AIReadiness | null;
  notesError: string | null;
  documentsError: string | null;
}

const EMPTY: DashboardData = {
  notes: [],
  noteCount: 0,
  folders: [],
  documents: [],
  documentCount: 0,
  chatCount: 0,
  lastChatAt: null,
  links: null,
  readiness: null,
  notesError: null,
  documentsError: null,
};

const OPENED_TODAY_KEY = "cognolith-opened-today";

function reason(result: PromiseSettledResult<unknown>, fallback: string): string | null {
  if (result.status === "fulfilled") return null;
  return result.reason instanceof Error ? result.reason.message : fallback;
}

function Stat({ label, value, detail, isLoading }: { label: string; value: string; detail: string; isLoading: boolean }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 px-5 py-4">
      <span className="font-mono text-[11px] font-medium tracking-[0.02em] text-mute">{label}</span>
      <span className="text-[22px] font-semibold leading-7 tabular-nums">{isLoading ? "–" : value}</span>
      <span className="truncate text-mute">{isLoading ? " " : detail}</span>
    </div>
  );
}

export default function DashboardPage() {
  const router = useRouter();
  const [openTodayOnStart] = usePreference("openToday");

  // Once per browser session, so Home stays reachable after the first visit
  useEffect(() => {
    if (openTodayOnStart !== "on" || sessionStorage.getItem(OPENED_TODAY_KEY)) return;
    sessionStorage.setItem(OPENED_TODAY_KEY, "1");
    openDailyNote(localIsoDate())
      .then((note) => router.replace(`/dashboard/notes?note=${note.id}`))
      .catch(() => toast.error("Today's note could not be opened."));
  }, [openTodayOnStart, router]);
  const { user } = useAuth();
  const [data, setData] = useState<DashboardData>(EMPTY);
  const [isLoading, setIsLoading] = useState(true);
  const [version, setVersion] = useState(0);
  const [askOpen, setAskOpen] = useState(true);
  const [isOpeningToday, setIsOpeningToday] = useState(false);
  const now = new Date();

  useEffect(() => {
    let active = true;
    void (async () => {
      setIsLoading(true);
      // shortcut: links are counted from the first 500 graph nodes ("500+" past that); add a count endpoint if workspaces grow
      const [notes, folders, documents, chats, graph, readiness] = await Promise.allSettled([
        listNotes({ skip: 0, limit: 5 }),
        listFolders(),
        listDocuments({ skip: 0, limit: 4 }),
        listChatSessions({ skip: 0, limit: 1 }),
        fetchFullGraph(500),
        getAIReadiness(),
      ]);
      if (!active) return;

      let links: DashboardData["links"] = null;
      if (graph.status === "fulfilled") {
        const titles = new Map(graph.value.nodes.map((node) => [node.id, node.title || "Untitled"]));
        const first = graph.value.edges[0];
        links = {
          count: graph.value.edges.length,
          more: graph.value.has_more,
          example: first ? `${titles.get(first.source_note_id) ?? "A note"} → ${titles.get(first.target_note_id) ?? "a note"}` : null,
        };
      }

      setData({
        notes: notes.status === "fulfilled" ? notes.value.data : [],
        noteCount: notes.status === "fulfilled" ? notes.value.count : 0,
        folders: folders.status === "fulfilled" ? folders.value : [],
        documents: documents.status === "fulfilled" ? documents.value.data : [],
        documentCount: documents.status === "fulfilled" ? documents.value.count : 0,
        chatCount: chats.status === "fulfilled" ? chats.value.count : 0,
        lastChatAt: chats.status === "fulfilled" ? (chats.value.data[0]?.updated_at ?? null) : null,
        links,
        readiness: readiness.status === "fulfilled" ? readiness.value : null,
        notesError: reason(notes, "Notes could not be loaded."),
        documentsError: reason(documents, "Documents could not be loaded."),
      });
      setIsLoading(false);
    })();
    return () => {
      active = false;
    };
  }, [version]);

  const reload = () => setVersion((current) => current + 1);

  const openToday = async () => {
    if (isOpeningToday) return;
    setIsOpeningToday(true);
    try {
      const note = await openDailyNote(localIsoDate());
      router.push(`/dashboard/notes?note=${note.id}`);
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "Today's note could not be opened.");
      setIsOpeningToday(false);
    }
  };

  const { notes, documents, links } = data;
  const latestDocument = documents[0];
  const suggestions = [
    "What did I write this week?",
    latestDocument ? `Summarise ${latestDocument.title || latestDocument.file_name}` : "What do my notes say about my plans?",
    "Which notes link to each other?",
  ];

  return (
    <PagePanel>
      <PageHeader
        crumb
        title="Home"
        className="hidden md:flex"
        actions={
          <>
            <Button variant="outline" onClick={() => void openToday()} disabled={isOpeningToday}>
              <CalendarDays aria-hidden="true" />
              {isOpeningToday ? "Opening…" : "Today's note"}
            </Button>
            <Button variant="outline" asChild>
              <Link href="/dashboard/documents/upload">
                <Upload aria-hidden="true" />
                Upload
              </Link>
            </Button>
            <Button asChild>
              <Link href="/dashboard/notes?new=1">
                <Plus aria-hidden="true" />
                New note
              </Link>
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="hidden wide:inline-flex"
              aria-label={askOpen ? "Hide the ask pane" : "Show the ask pane"}
              aria-expanded={askOpen}
              onClick={() => setAskOpen((open) => !open)}
            >
              <PanelRight strokeWidth={1.75} aria-hidden="true" />
            </Button>
          </>
        }
      />

      <div className="flex items-start gap-3 px-4 pb-5 pt-5 md:px-5 md:pt-7">
        <div className="flex flex-1 flex-col gap-1">
          <time dateTime={localIsoDate(now)} className="font-mono text-xs text-mute">
            {new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" }).format(now)}
          </time>
          <h1 className="text-[26px] font-semibold leading-8 tracking-[-0.025em]">{greeting(now)}</h1>
        </div>
        <Link
          href="/dashboard/settings"
          aria-label="Profile and settings"
          className="grid size-10 place-items-center rounded-full bg-subtle font-mono text-xs font-medium md:hidden"
        >
          {initials(user?.full_name, user?.email)}
        </Link>
      </div>

      <div className="grid grid-cols-2 border-y border-border md:grid-cols-4 [&>*]:border-border max-md:[&>*:nth-child(-n+2)]:border-b max-md:[&>*:nth-child(odd)]:border-r md:[&>*:not(:last-child)]:border-r">
        <Stat
          label="NOTES"
          value={String(data.noteCount)}
          detail={notes[0] ? `Last edited ${relativeTime(notes[0].updated_at)}` : "Write your first note"}
          isLoading={isLoading}
        />
        <Stat
          label="DOCUMENTS"
          value={String(data.documentCount)}
          detail={latestDocument ? `Added ${relativeTime(latestDocument.created_at)}` : "PDF, Word, CSV, images"}
          isLoading={isLoading}
        />
        <Stat
          label="LINKS"
          value={links ? `${links.count}${links.more ? "+" : ""}` : "–"}
          detail={links?.example ?? "Link notes with [[ ]]"}
          isLoading={isLoading}
        />
        <Stat
          label="CHATS"
          value={String(data.chatCount)}
          detail={data.lastChatAt ? `Last ${relativeTime(data.lastChatAt)}` : "Ask from any note"}
          isLoading={isLoading}
        />
      </div>

      <div
        className={cn(
          "grid flex-1 grid-cols-1 transition-[grid-template-columns] duration-200",
          askOpen && "wide:grid-cols-[minmax(0,1fr)_360px]"
        )}
      >
        <div className="min-w-0 pb-6 wide:border-r wide:border-border">
          <RecentNotes notes={notes} folders={data.folders} isLoading={isLoading} error={data.notesError} onRetry={reload} />
          <RecentDocuments documents={documents} isLoading={isLoading} error={data.documentsError} onRetry={reload} />
        </div>
        <AskPane
          readiness={data.readiness}
          suggestions={suggestions}
          className={cn("border-t border-border wide:border-t-0", !askOpen && "wide:hidden")}
        />
      </div>
    </PagePanel>
  );
}
