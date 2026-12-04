"use client";

import Link from "next/link";

import { cn } from "@/lib/utils/cn";
import type { ChatSources } from "@/types";

/** A citation number as the answer and the source cards show it. */
export function CitationChip({ id, onClick, className }: { id: number; onClick?: () => void; className?: string }) {
  const chip = cn(
    "mx-px inline-grid h-[18px] min-w-[18px] place-items-center rounded-[4px] bg-sage-soft px-1 align-[2px] font-mono text-[10.5px] font-medium leading-none text-sage",
    className
  );
  return onClick ? (
    <button type="button" onClick={onClick} aria-label={`Source ${id}`} className={cn(chip, "hover:brightness-125")}>
      {id}
    </button>
  ) : (
    <span aria-label={`Source ${id}`} className={chip}>
      {id}
    </span>
  );
}

const isExactMatch = (origin: string, score: number | null | undefined) => (origin === "lexical" || origin === "hybrid") && typeof score !== "number";

function Score({ origin, score }: { origin: string; score: number | null | undefined }) {
  if (typeof score === "number") return <>score {score.toFixed(2)}</>;
  return isExactMatch(origin, score) ? <>Exact match</> : null;
}

const card = "flex flex-col gap-1.5 rounded-lg border border-border bg-raised p-3 hover:border-[var(--hairline-strong)]";

/** The notes and documents an answer used, as cards with the cited passages. */
export function SourceReference({ sources, activeCitation }: { sources?: ChatSources | null; activeCitation?: number | null }) {
  const documents = sources?.documents ?? [];
  const chunks = sources?.chunks ?? [];
  const notes = sources?.notes ?? [];
  if (documents.length === 0 && chunks.length === 0 && notes.length === 0) return null;

  const active = (ids: (number | null | undefined)[]) => activeCitation != null && ids.includes(activeCitation);

  return (
    <ul className="flex flex-col gap-2.5">
      {notes.map((note) => (
        <li key={`note-${note.note_id}`}>
          <Link href={`/dashboard/notes?note=${note.note_id}`} className={cn(card, active([note.citation_id]) && "border-sage/50")}>
            <span className="flex items-center gap-2">
              {typeof note.citation_id === "number" ? <CitationChip id={note.citation_id} className="mx-0" /> : null}
              <span className="flex-1 truncate font-medium">{note.title}</span>
              <span className="font-mono text-[11px] text-mute">note</span>
            </span>
            <span className="line-clamp-3 text-mute">{note.preview}</span>
            <span className="font-mono text-[11px] text-mute empty:hidden">
              <Score origin={note.origin} score={note.score} />
            </span>
          </Link>
        </li>
      ))}
      {documents.map((document) => {
        const cited = chunks.filter((chunk) => chunk.document_id === document.document_id).slice(0, 3);
        return (
          <li key={`document-${document.document_id}`}>
            <Link href={`/dashboard/documents/${document.document_id}`} className={cn(card, active(document.citation_ids) && "border-sage/50")}>
              <span className="flex items-center gap-2">
                {document.citation_ids.map((id) => (
                  <CitationChip key={id} id={id} className="mx-0" />
                ))}
                <span className="flex-1 truncate font-medium">{document.title}</span>
                <span className="font-mono text-[11px] text-mute">document</span>
              </span>
              {cited.map((chunk) => (
                <span key={`${chunk.chunk_id}-${chunk.chunk_index}`} className="flex flex-col gap-0.5">
                  <span className="line-clamp-4 whitespace-pre-line font-mono text-xs leading-[19px] text-mute">{chunk.preview}</span>
                  <span className="font-mono text-[11px] text-mute">
                    {typeof chunk.chunk_end_index === "number" && chunk.chunk_end_index !== chunk.chunk_index
                      ? `chunks ${chunk.chunk_index}-${chunk.chunk_end_index}`
                      : `chunk ${chunk.chunk_index}`}
                  </span>
                </span>
              ))}
              <span className="font-mono text-[11px] text-mute">
                {document.chunk_count} {document.chunk_count === 1 ? "chunk" : "chunks"}
                {typeof document.max_score === "number" || isExactMatch(document.origin, document.max_score) ? " · " : ""}
                <Score origin={document.origin} score={document.max_score} />
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/** How many notes and documents an answer used. */
export function sourceCount(sources?: ChatSources | null): number {
  return (sources?.notes.length ?? 0) + (sources?.documents.length ?? 0);
}
