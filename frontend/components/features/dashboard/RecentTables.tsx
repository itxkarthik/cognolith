import Link from "next/link";
import type { ReactNode } from "react";

import { Skeleton } from "@/components/ui/skeleton";
import { formatBytes } from "@/components/features/documents/utils";
import { relativeTime } from "@/lib/utils/dates";
import { cn } from "@/lib/utils/cn";
import type { DocumentResponse, NoteFolder, NoteResponse } from "@/types";

const row = "grid h-10 grid-cols-[minmax(0,1fr)_7.5rem_5.5rem] items-center gap-3 border-b border-border px-5";

function Section({
  title,
  href,
  linkLabel,
  className,
  children,
}: {
  title: string;
  href: string;
  linkLabel: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={className}>
      <div className="flex h-11 items-center border-b border-border px-5">
        <h2 className="flex-1 text-[13.5px] font-semibold">{title}</h2>
        <Link href={href} className="font-medium text-sage hover:underline">
          {linkLabel}
        </Link>
      </div>
      {children}
    </section>
  );
}

function ColumnLabels({ labels }: { labels: [string, string, string] }) {
  return (
    <div aria-hidden="true" className={cn(row, "h-8 font-mono text-[11px] font-medium tracking-[0.02em] text-mute")}>
      <span>{labels[0]}</span>
      <span>{labels[1]}</span>
      <span className="text-right">{labels[2]}</span>
    </div>
  );
}

function RowsState({
  isLoading,
  error,
  onRetry,
  empty,
}: {
  isLoading: boolean;
  error: string | null;
  onRetry: () => void;
  empty: ReactNode;
}) {
  if (isLoading) {
    return (
      <div aria-busy="true" aria-label="Loading">
        {[0, 1, 2].map((key) => (
          <div key={key} className={row}>
            <Skeleton className="h-3.5 w-40" />
            <Skeleton className="h-3.5 w-16" />
            <Skeleton className="ml-auto h-3.5 w-12" />
          </div>
        ))}
      </div>
    );
  }
  if (error) {
    return (
      <p role="alert" className="flex items-center gap-3 px-5 py-4 text-mute">
        <span className="flex-1">{error}</span>
        <button type="button" onClick={onRetry} className="font-medium text-sage hover:underline">
          Try again
        </button>
      </p>
    );
  }
  return <div className="px-5 py-6 text-mute">{empty}</div>;
}

export function RecentNotes({
  notes,
  folders,
  isLoading,
  error,
  onRetry,
}: {
  notes: NoteResponse[];
  folders: NoteFolder[];
  isLoading: boolean;
  error: string | null;
  onRetry: () => void;
}) {
  const folderName = new Map(folders.map((folder) => [folder.id, folder.name]));

  return (
    <Section title="Recent notes" href="/dashboard/notes" linkLabel="All notes">
      <ColumnLabels labels={["TITLE", "FOLDER", "UPDATED"]} />
      {notes.length === 0 || error ? (
        <RowsState
          isLoading={isLoading}
          error={error}
          onRetry={onRetry}
          empty={
            <>
              No notes yet.{" "}
              <Link href="/dashboard/notes?new=1" className="font-medium text-sage hover:underline">
                Write your first one
              </Link>
            </>
          }
        />
      ) : (
        notes.map((note) => {
          const folder = note.folder_id ? folderName.get(note.folder_id) : undefined;
          return (
            <Link key={note.id} href={`/dashboard/notes?note=${note.id}`} className={cn(row, "hover:bg-subtle")}>
              <span className="truncate font-medium">{note.title || "Untitled"}</span>
              <span className="flex min-w-0 items-center gap-2 text-mute">
                <span aria-hidden="true" className={cn("size-2 shrink-0 rounded-[2px]", folder ? "bg-sage" : "bg-mute")} />
                <span className="truncate">{folder ?? "No folder"}</span>
              </span>
              <span className="text-right font-mono text-xs text-mute">{relativeTime(note.updated_at)}</span>
            </Link>
          );
        })
      )}
    </Section>
  );
}

function documentState(document: DocumentResponse): { label: string; tone: string } {
  if (document.status === "failed") return { label: "Failed", tone: "text-danger" };
  if (document.status !== "completed") return { label: "Reading text", tone: "text-mute" };
  if (document.embedding_status === "indexed") return { label: "Indexed", tone: "text-sage" };
  // The text was read; only semantic search is missing (usually no embedding model yet)
  return { label: "Text only", tone: "text-warn" };
}

export function RecentDocuments({
  documents,
  isLoading,
  error,
  onRetry,
}: {
  documents: DocumentResponse[];
  isLoading: boolean;
  error: string | null;
  onRetry: () => void;
}) {
  return (
    <Section title="Documents" href="/dashboard/documents" linkLabel="All documents" className="mt-5 border-t border-border">
      {documents.length === 0 || error ? (
        <RowsState
          isLoading={isLoading}
          error={error}
          onRetry={onRetry}
          empty={
            <>
              No documents yet.{" "}
              <Link href="/dashboard/documents/upload" className="font-medium text-sage hover:underline">
                Upload a PDF, Word file, CSV or image
              </Link>
            </>
          }
        />
      ) : (
        documents.map((document) => {
          const state = documentState(document);
          return (
            <Link key={document.id} href={`/dashboard/documents/${document.id}`} className={cn(row, "hover:bg-subtle")}>
              <span className="flex min-w-0 items-center gap-2.5 font-medium">
                <span className="shrink-0 rounded-sm bg-subtle px-1.5 py-[3px] font-mono text-[10px] leading-none text-mute">
                  {document.file_type.replace(/^\./, "").toUpperCase().slice(0, 4)}
                </span>
                <span className="truncate">{document.title || document.file_name}</span>
              </span>
              <span className={cn("flex items-center gap-1.5 font-mono text-[11.5px]", state.tone)}>
                <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
                {state.label}
              </span>
              <span className="text-right font-mono text-xs text-mute">{formatBytes(document.file_size)}</span>
            </Link>
          );
        })
      )}
    </Section>
  );
}
