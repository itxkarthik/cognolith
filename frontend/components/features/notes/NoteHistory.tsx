"use client";

import { RotateCcw, Save } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui";
import { getNoteVersion, listNoteVersions } from "@/lib/api/notes";
import { cn } from "@/lib/utils/cn";
import { diffLines } from "@/lib/utils/lineDiff";
import type { NoteVersion, NoteVersionSummary } from "@/types";

interface NoteHistoryProps {
  noteId: number;
  // What the editor shows now, which each version is compared against
  title: string;
  content: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaveVersion: () => Promise<void>;
  onRestore: (version: number) => Promise<void>;
}

function formatDateTime(value: string): string {
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

export function NoteHistory({ noteId, title, content, open, onOpenChange, onSaveVersion, onRestore }: NoteHistoryProps) {
  const [versions, setVersions] = useState<NoteVersionSummary[]>([]);
  const [selected, setSelected] = useState<NoteVersion | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Only the newest request may fill the panel, so a slow earlier one can't
  const requestRef = useRef(0);

  const refresh = useCallback(async () => {
    const request = ++requestRef.current;
    setError(null);
    try {
      const listed = await listNoteVersions(noteId);
      if (request !== requestRef.current) return;
      setVersions(listed);
      setSelected(null);
    } catch (caught) {
      if (request === requestRef.current) setError(messageOf(caught, "Could not load the history."));
    }
  }, [noteId]);

  useEffect(() => {
    if (open) queueMicrotask(() => void refresh());
  }, [open, refresh]);

  const select = useCallback(
    async (version: number) => {
      const request = ++requestRef.current;
      setError(null);
      try {
        const loaded = await getNoteVersion(noteId, version);
        if (request === requestRef.current) setSelected(loaded);
      } catch (caught) {
        if (request === requestRef.current) setError(messageOf(caught, "Could not load that version."));
      }
    },
    [noteId]
  );

  const run = useCallback(
    async (action: () => Promise<void>, fallback: string) => {
      setIsBusy(true);
      setError(null);
      try {
        await action();
        await refresh();
      } catch (caught) {
        setError(messageOf(caught, fallback));
      } finally {
        setIsBusy(false);
      }
    },
    [refresh]
  );

  const diff = useMemo(() => (selected ? diffLines(selected.content, content) : []), [content, selected]);
  const changedLines = diff.filter((line) => line.kind !== "same").length;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-3xl">
        <SheetHeader className="border-b border-border p-4">
          <SheetTitle>Version history</SheetTitle>
          <SheetDescription>
            Pick a version to compare it with the note as it is now. Restoring keeps the current text as a version too.
          </SheetDescription>
          <button
            type="button"
            disabled={isBusy}
            onClick={() => void run(onSaveVersion, "Could not save a version.")}
            className="mt-2 inline-flex w-fit items-center gap-2 rounded-sm border border-border px-3 py-1.5 text-xs hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            Save version
          </button>
          {error ? (
            <p role="alert" className="text-xs text-[#a50011]">
              {error}
            </p>
          ) : null}
        </SheetHeader>

        <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
          <nav aria-label="Versions" className="max-h-48 shrink-0 overflow-y-auto border-b border-border sm:max-h-none sm:w-56 sm:border-r sm:border-b-0">
            {versions.length === 0 ? (
              <p className="p-4 text-xs text-muted-foreground">No earlier versions yet. Edits are kept every few minutes.</p>
            ) : (
              versions.map((item) => (
                <button
                  key={item.version}
                  type="button"
                  aria-pressed={selected?.version === item.version}
                  onClick={() => void select(item.version)}
                  className={cn(
                    "block w-full border-b border-border px-4 py-2 text-left text-xs hover:bg-muted",
                    selected?.version === item.version && "bg-accent"
                  )}
                >
                  <span className="block font-medium text-foreground">Version {item.version}</span>
                  <span className="block text-muted-foreground">{formatDateTime(item.created_at)}</span>
                  <span className="block truncate text-muted-foreground">{item.title}</span>
                </button>
              ))
            )}
          </nav>

          <section className="flex min-h-0 flex-1 flex-col">
            {selected ? (
              <>
                <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2 text-xs text-muted-foreground">
                  <span className="flex-1">
                    {changedLines === 0 && selected.title === title
                      ? "Same as the current note."
                      : `Changes from version ${selected.version} to now: ${changedLines} ${changedLines === 1 ? "line" : "lines"}`}
                  </span>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void run(() => onRestore(selected.version), "Could not restore that version.")}
                    className="inline-flex items-center gap-2 rounded-sm border border-border px-3 py-1.5 text-foreground hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Restore this version
                  </button>
                </div>
                {selected.title !== title ? (
                  <p className="border-b border-border px-4 py-2 text-xs">
                    Title: <del className="text-[#a50011]">{selected.title}</del> → <ins className="text-[#1a7f37] no-underline">{title}</ins>
                  </p>
                ) : null}
                <pre className="min-h-0 flex-1 overflow-auto p-4 font-mono text-xs leading-5">
                  {diff.map((line, index) => (
                    <div
                      key={index}
                      className={cn(
                        "whitespace-pre-wrap",
                        line.kind === "added" && "bg-[#1a7f37]/10 text-[#1a7f37]",
                        line.kind === "removed" && "bg-[#ff3b30]/10 text-[#a50011]"
                      )}
                    >
                      <span aria-hidden="true">{line.kind === "added" ? "+ " : line.kind === "removed" ? "- " : "  "}</span>
                      <span className="sr-only">{line.kind === "added" ? "Added: " : line.kind === "removed" ? "Removed: " : ""}</span>
                      {line.text || " "}
                    </div>
                  ))}
                </pre>
              </>
            ) : (
              <p className="p-4 text-xs text-muted-foreground">Select a version to see what changed.</p>
            )}
          </section>
        </div>
      </SheetContent>
    </Sheet>
  );
}
