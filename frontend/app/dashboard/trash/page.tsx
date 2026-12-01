"use client";

import { FileText, NotebookPen, RotateCcw, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { deleteForever, getTrash, restoreFromTrash, type TrashKind } from "@/lib/api/trash";
import type { TrashItem, TrashResponse } from "@/types";

function formatDate(value: string | null): string {
  return value
    ? new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" }).format(new Date(value))
    : "unknown";
}

function TrashSection({
  kind,
  label,
  items,
  busyKey,
  onRestore,
  onDeleteForever,
}: {
  kind: TrashKind;
  label: string;
  items: TrashItem[];
  busyKey: string | null;
  onRestore: (kind: TrashKind, item: TrashItem) => void;
  onDeleteForever: (kind: TrashKind, item: TrashItem) => void;
}) {
  const Icon = kind === "notes" ? NotebookPen : FileText;
  return (
    <section className="border border-border bg-background">
      <h2 className="border-b border-border px-4 py-3 text-sm font-bold text-foreground">
        {label} <span className="font-normal text-muted-foreground">({items.length})</span>
      </h2>
      {items.length === 0 ? (
        <p className="px-4 py-3 text-sm text-muted-foreground">No deleted {label.toLowerCase()}.</p>
      ) : (
        <ul>
          {items.map((item) => {
            const busy = busyKey === `${kind}:${item.id}`;
            return (
              <li key={item.id} className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3 last:border-b-0">
                <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-foreground">{item.title}</p>
                  <p className="text-xs text-muted-foreground">
                    Deleted {formatDate(item.deleted_at)}
                    {item.purge_at ? ` · removed for good on ${formatDate(item.purge_at)}` : ""}
                    {item.restorable ? "" : " · its file is gone, so it can't be restored"}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busy || !item.restorable}
                  onClick={() => onRestore(kind, item)}
                  className="inline-flex items-center gap-2 rounded-sm border border-border px-3 py-1.5 text-xs text-foreground hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Restore
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onDeleteForever(kind, item)}
                  className="inline-flex items-center gap-2 rounded-sm border border-[#ff3b30] px-3 py-1.5 text-xs text-[#a50011] hover:bg-[#ff3b30]/10 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete forever
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export default function TrashPage() {
  const [trash, setTrash] = useState<TrashResponse | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setTrash(await getTrash());
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load the trash.");
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => void load());
  }, [load]);

  const act = useCallback(
    async (kind: TrashKind, item: TrashItem, action: (kind: TrashKind, id: number) => Promise<unknown>) => {
      setBusyKey(`${kind}:${item.id}`);
      try {
        await action(kind, item.id);
        await load();
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : "That didn't work. Try again.");
      } finally {
        setBusyKey(null);
      }
    },
    [load]
  );

  const handleDeleteForever = useCallback(
    (kind: TrashKind, item: TrashItem) => {
      if (!window.confirm(`Delete "${item.title}" forever? This cannot be undone.`)) return;
      void act(kind, item, deleteForever);
    },
    [act]
  );

  return (
    <div className="space-y-4">
      <section className="space-y-1">
        <h1 className="text-2xl font-bold text-foreground">Trash</h1>
        <p className="text-sm text-muted-foreground">
          Deleted notes and documents stay here for {trash?.retention_days ?? 30} days, then they are removed for good.
        </p>
      </section>
      {error ? (
        <p role="alert" className="rounded-sm border border-[#ff3b30] bg-[#ff3b30]/10 p-3 text-sm text-[#a50011]">
          {error}
        </p>
      ) : null}
      {trash ? (
        <>
          <TrashSection
            kind="notes"
            label="Notes"
            items={trash.notes}
            busyKey={busyKey}
            onRestore={(kind, item) => void act(kind, item, restoreFromTrash)}
            onDeleteForever={handleDeleteForever}
          />
          <TrashSection
            kind="documents"
            label="Documents"
            items={trash.documents}
            busyKey={busyKey}
            onRestore={(kind, item) => void act(kind, item, restoreFromTrash)}
            onDeleteForever={handleDeleteForever}
          />
        </>
      ) : error ? null : (
        <p className="text-sm text-muted-foreground">Loading...</p>
      )}
    </div>
  );
}
