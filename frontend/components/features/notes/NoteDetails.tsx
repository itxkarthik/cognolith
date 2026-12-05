"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import { toast } from "sonner";

import { modelProblem } from "@/components/features/dashboard/AskPane";
import { Input } from "@/components/ui/input";
import { createChatSession } from "@/lib/api/chat";
import { type AIReadiness, getAIReadiness } from "@/lib/api/health";
import type { MarkdownHeading } from "@/lib/markdown";
import { markdownToPlainText } from "@/lib/markdown";
import { relativeTime } from "@/lib/utils/dates";
import { cn } from "@/lib/utils/cn";
import type { NoteResponse } from "@/types";

/** The sentence around the first [[title]] in a note, so a backlink shows why it links. */
export function backlinkContext(content: string, title: string): string | null {
  const index = content.toLocaleLowerCase().indexOf(`[[${title.toLocaleLowerCase()}`);
  if (index < 0) return null;
  const start = Math.max(0, content.lastIndexOf("\n", index) + 1, index - 60);
  const endOfLine = content.indexOf("\n", index);
  const end = Math.min(endOfLine < 0 ? content.length : endOfLine, index + title.length + 64);
  const text = markdownToPlainText(content.slice(start, end)).trim();
  return `${start > 0 && content[start - 1] !== "\n" ? "…" : ""}${text}${end < content.length && content[end] !== "\n" ? "…" : ""}`;
}

function Heading({ children }: { children: ReactNode }) {
  return <h3 className="font-mono text-[11px] font-medium tracking-[0.02em] text-mute">{children}</h3>;
}

interface NoteDetailsProps {
  note: NoteResponse;
  title: string;
  folderName: string;
  wordCount: number;
  headings: MarkdownHeading[];
  linkTitles: string[];
  linkedNotes: NoteResponse[];
  backlinks: NoteResponse[];
  onSelectNote: (note: NoteResponse) => void;
  onNavigateHeading: (offset: number) => void;
  className?: string;
}

export function NoteDetails({
  note,
  title,
  folderName,
  wordCount,
  headings,
  linkTitles,
  linkedNotes,
  backlinks,
  onSelectNote,
  onNavigateHeading,
  className,
}: NoteDetailsProps) {
  const router = useRouter();
  const [question, setQuestion] = useState("");
  const [isAsking, setIsAsking] = useState(false);
  const [readiness, setReadiness] = useState<AIReadiness | null>(null);
  const problem = modelProblem(readiness);

  useEffect(() => {
    let active = true;
    void getAIReadiness()
      .then((value) => active && setReadiness(value))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const ask = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = question.trim();
    if (!trimmed || isAsking) return;
    setIsAsking(true);
    try {
      const session = await createChatSession({ title: `${title || "Untitled"}: ${trimmed}`.slice(0, 80) });
      const prompt = `About my note "${title || "Untitled"}": ${trimmed}`;
      // The note's id goes along so the answer always reads this note, however its text scores in search
      router.push(`/dashboard/chat/${session.id}?ask=${encodeURIComponent(prompt)}&note=${note.id}`);
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "The chat could not be started.");
      setIsAsking(false);
    }
  };

  const row = "-mx-2.5 flex flex-col gap-0.5 rounded-md px-2.5 py-2 text-left hover:bg-subtle";

  return (
    <aside aria-label="Note details" className={cn("flex min-w-0 flex-col overflow-y-auto", className)}>
      <div className="flex h-12 shrink-0 items-center border-b border-border px-4 font-mono text-[11px] font-medium tracking-[0.02em] text-mute">
        DETAILS
      </div>
      <dl className="grid grid-cols-[76px_minmax(0,1fr)] gap-y-2.5 border-b border-border px-4 py-3.5">
        <dt className="text-mute">Folder</dt>
        <dd className="flex min-w-0 items-center gap-2">
          <span aria-hidden="true" className={cn("size-2 shrink-0 rounded-[2px]", note.folder_id ? "bg-sage" : "bg-mute")} />
          <span className="truncate">{folderName}</span>
        </dd>
        <dt className="text-mute">Created</dt>
        <dd>{new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" }).format(new Date(note.created_at))}</dd>
        <dt className="text-mute">Updated</dt>
        <dd>{relativeTime(note.updated_at)}</dd>
        <dt className="text-mute">Words</dt>
        <dd className="font-mono">{wordCount}</dd>
      </dl>

      {headings.length > 0 ? (
        <nav aria-label="Outline" className="flex flex-col gap-1 border-b border-border px-4 py-3.5">
          <Heading>OUTLINE</Heading>
          {headings.map((heading) => (
            <button
              key={heading.id}
              type="button"
              onClick={() => onNavigateHeading(heading.offset)}
              className="-mx-2.5 truncate rounded-md px-2.5 py-1 text-left text-mute hover:bg-subtle hover:text-foreground"
              style={{ paddingLeft: `${(heading.level - 1) * 12 + 10}px` }}
            >
              {heading.title}
            </button>
          ))}
        </nav>
      ) : null}

      <div className="flex flex-col gap-1.5 border-b border-border px-4 py-3.5">
        <Heading>LINKS · {linkTitles.length}</Heading>
        {linkTitles.length === 0 ? (
          <p className="text-mute">
            Type <span className="font-mono text-xs">[[</span> and a title to link a note.
          </p>
        ) : (
          linkTitles.map((linkTitle) => {
            const target = linkedNotes.find((item) => item.title.toLocaleLowerCase() === linkTitle.toLocaleLowerCase());
            return target ? (
              <button key={linkTitle} type="button" onClick={() => onSelectNote(target)} className={row}>
                <span className="font-medium">{target.title}</span>
              </button>
            ) : (
              <p key={linkTitle} className="flex flex-col gap-0.5 py-1">
                <span className="font-medium text-mute">{linkTitle}</span>
                <span className="font-mono text-[11.5px] text-mute">No note with this title yet</span>
              </p>
            );
          })
        )}
      </div>

      <div className="flex flex-col gap-1.5 border-b border-border px-4 py-3.5">
        <Heading>BACKLINKS · {backlinks.length}</Heading>
        {backlinks.length === 0 ? (
          <p className="text-mute">No other note links here yet.</p>
        ) : (
          backlinks.map((source) => {
            const context = backlinkContext(source.content, title || note.title);
            return (
              <button key={source.id} type="button" onClick={() => onSelectNote(source)} className={row}>
                <span className="font-medium">{source.title || "Untitled"}</span>
                {context ? <span className="line-clamp-2 text-mute">{context}</span> : null}
              </button>
            );
          })
        )}
      </div>

      <div className="flex-1" />

      <form onSubmit={(event) => void ask(event)} className="flex flex-col gap-2.5 border-t border-border px-4 pb-4 pt-3.5">
        <label htmlFor="note-ask" className="font-mono text-[11px] font-medium tracking-[0.02em] text-mute">
          ASK ABOUT THIS NOTE
        </label>
        <div className="relative">
          <Input
            id="note-ask"
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            placeholder="What should I do first?"
            disabled={isAsking}
            enterKeyHint="send"
            className="h-8 pr-10"
          />
          <kbd aria-hidden="true" className="absolute right-2 top-1/2 -translate-y-1/2 rounded-sm border border-border px-1 font-mono text-[11px] text-mute">
            ↵
          </kbd>
        </div>
        {problem ? (
          <p className="flex items-center gap-1.5 font-mono text-[11.5px] text-mute">
            <span aria-hidden="true" className="size-1.5 rounded-full bg-danger" />
            {problem.title} ·{" "}
            <Link href="/dashboard/settings?section=ai" className="text-sage hover:underline">
              Set up
            </Link>
          </p>
        ) : null}
      </form>
    </aside>
  );
}
