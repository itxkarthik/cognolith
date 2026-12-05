"use client";

import { Clock, PanelRight } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import { documentKind } from "@/components/features/documents/utils";
import { PageHeader, PagePanel } from "@/components/layout/PagePanel";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { brokenLinksWarning, deleteForever, getTrash, restoreFromTrash, type TrashKind } from "@/lib/api/trash";
import { relativeTime } from "@/lib/utils/dates";
import { useNoteStore } from "@/store/noteStore";
import { cn } from "@/lib/utils";
import type { TrashItem, TrashResponse } from "@/types";

type Entry = { kind: TrashKind; item: TrashItem };

const key = ({ kind, item }: Entry) => `${kind}:${item.id}`;
const heading = "px-5 pb-1.5 pt-4 font-mono text-[11px] font-medium tracking-[0.02em] text-mute";
const dangerButton = "text-danger hover:bg-danger/10 hover:text-danger";

function daysLeft(purgeAt: string | null): number | null {
  return purgeAt ? Math.max(0, Math.ceil((new Date(purgeAt).getTime() - Date.now()) / 86_400_000)) : null;
}

function formatDay(value: string | null, withTime = false): string {
  if (!value) return "unknown";
  return new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}) }).format(new Date(value));
}

export default function TrashPage() {
  const [trash, setTrash] = useState<TrashResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [previewOpen, setPreviewOpen] = useState(true);
  const [busy, setBusy] = useState(false);
  // What the confirm dialog will delete forever: one item, or everything
  const [confirming, setConfirming] = useState<Entry[] | null>(null);

  const load = useCallback(async () => {
    try {
      setTrash(await getTrash());
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The trash could not be loaded.");
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => void load());
  }, [load]);

  const entries: Entry[] = trash
    ? [...trash.notes.map((item) => ({ kind: "notes" as const, item })), ...trash.documents.map((item) => ({ kind: "documents" as const, item }))]
    : [];
  const selected = entries.find((entry) => key(entry) === selectedKey) ?? entries[0] ?? null;

  // shortcut: one request per item since the API has no bulk restore or purge; fine for a personal trash
  const run = async (targets: Entry[], action: (kind: TrashKind, id: number) => Promise<unknown>, done: string) => {
    setBusy(true);
    let failed = 0;
    for (const { kind, item } of targets) {
      try {
        await action(kind, item.id);
      } catch {
        failed += 1;
      }
    }
    await load();
    if (action === restoreFromTrash) await useNoteStore.getState().refreshAllNotes().catch(() => undefined);
    setBusy(false);
    if (failed) toast.error(failed === targets.length ? "That didn't work. Try again." : `${failed} of ${targets.length} items failed. Try again.`);
    else toast.success(done);
  };

  // Documents whose file is gone can't come back; the message counts only what is restored
  const restore = (targets: Entry[]) => {
    const restorable = targets.filter(({ item }) => item.restorable);
    if (restorable.length === 0) return void toast.error("Nothing here can be restored.");
    const skipped = targets.length - restorable.length;
    const done = restorable.length === 1 ? `Restored "${restorable[0].item.title}"` : skipped ? `Restored ${restorable.length} items` : "Restored everything";
    void run(restorable, restoreFromTrash, done);
  };

  const rowActions = (entry: Entry) => (
    <span className="flex gap-1 transition-opacity md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100 md:group-aria-[current=true]:opacity-100">
      <Button variant="outline" size="sm" disabled={busy || !entry.item.restorable} onClick={() => restore([entry])}>
        Restore
      </Button>
      <Button variant="ghost" size="sm" className={dangerButton} disabled={busy} onClick={() => setConfirming([entry])}>
        <span className="max-sm:hidden">Delete forever</span>
        <span className="sm:hidden">Delete</span>
      </Button>
    </span>
  );

  const section = (kind: TrashKind, label: string, items: TrashItem[]) => (
    <section aria-label={label}>
      <h2 className={heading}>
        {label.toUpperCase()} · {items.length}
      </h2>
      {items.length === 0 ? (
        <p className="border-t border-border px-5 py-3 text-mute">No deleted {label.toLowerCase()}.</p>
      ) : (
        <ul className="border-t border-border">
          {items.map((item) => {
            const entry = { kind, item };
            const left = daysLeft(item.purge_at);
            const current = selected !== null && key(selected) === key(entry);
            return (
              <li
                key={item.id}
                aria-current={current}
                onClick={() => setSelectedKey(key(entry))}
                data-list-row
                className={cn(
                  "group grid min-h-12 cursor-default grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-b border-border py-2 pl-5 pr-3 hover:bg-subtle md:grid-cols-[minmax(0,1fr)_120px_90px_auto]",
                  current && "wide:bg-subtle"
                )}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  {kind === "documents" ? (
                    <span className="rounded bg-subtle px-[5px] py-[3px] font-mono text-[10px] font-medium leading-none text-mute">
                      {documentKind(item.title.includes(".") ? item.title.split(".").pop()! : "")}
                    </span>
                  ) : null}
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate font-medium">{item.title || "Untitled"}</span>
                    {kind === "notes" ? (
                      <span className="truncate text-mute">
                        {item.folder ?? "No folder"} · {item.word_count ? `${item.word_count} ${item.word_count === 1 ? "word" : "words"}` : "empty"}
                      </span>
                    ) : null}
                    {item.restorable ? null : <span className="text-mute">The file is gone, so it can only be deleted.</span>}
                    <span className="font-mono text-xs text-mute md:hidden">
                      deleted {item.deleted_at ? relativeTime(item.deleted_at) : "?"} · {left ?? "?"}d left
                    </span>
                  </span>
                </span>
                <span className="font-mono text-xs text-mute max-md:hidden">deleted {item.deleted_at ? relativeTime(item.deleted_at) : "?"}</span>
                <span className={cn("font-mono text-xs max-md:hidden", left !== null && left <= 7 ? "text-danger" : "text-mute")}>
                  {left === null ? "" : `${left} ${left === 1 ? "day" : "days"} left`}
                </span>
                {rowActions(entry)}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );

  return (
    <PagePanel>
      <div className={cn("grid min-h-0 flex-1 grid-cols-1", previewOpen && "wide:grid-cols-[minmax(0,1fr)_340px]")}>
        <section aria-label="Trash" className="flex min-h-0 min-w-0 flex-col overflow-y-auto">
          <PageHeader
            title="Trash"
            actions={
              <>
                <Button variant="outline" size="sm" disabled={busy || !entries.some(({ item }) => item.restorable)} onClick={() => restore(entries)}>
                  Restore all
                </Button>
                <Button variant="ghost" size="sm" className={dangerButton} disabled={busy || entries.length === 0} onClick={() => setConfirming(entries)}>
                  Empty trash
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="hidden wide:inline-flex"
                  aria-label={previewOpen ? "Hide details" : "Show details"}
                  aria-expanded={previewOpen}
                  onClick={() => setPreviewOpen((open) => !open)}
                >
                  <PanelRight aria-hidden="true" strokeWidth={1.75} />
                </Button>
              </>
            }
          />
          <p className="flex items-center gap-2.5 border-b border-border px-5 py-2.5 text-mute">
            <Clock aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
            Deleted notes and documents stay here for {trash?.retention_days ?? 30} days, then they are removed for good.
          </p>

          {error ? (
            <div role="alert" className="flex items-center gap-3 px-5 py-4 text-danger">
              {error}
              <Button variant="outline" size="sm" onClick={() => void load()}>
                Try again
              </Button>
            </div>
          ) : !trash ? (
            <div aria-busy="true" aria-label="Loading the trash" className="flex flex-col gap-3 px-5 py-5">
              <Skeleton className="h-3 w-20" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : (
            <>
              {section("notes", "Notes", trash.notes)}
              {section("documents", "Documents", trash.documents)}
            </>
          )}
        </section>

        <aside aria-label="Deleted item details" className={cn("hidden min-h-0 flex-col border-l border-border bg-raised", previewOpen && "wide:flex")}>
          {selected ? (
            <>
              <div className="flex h-12 shrink-0 items-center gap-2.5 border-b border-border px-4">
                <h2 className="flex-1 truncate text-[13.5px] font-semibold">{selected.item.title || "Untitled"}</h2>
                <span className="font-mono text-[11px] text-mute">{selected.kind === "notes" ? "read-only" : "document"}</span>
              </div>
              {selected.item.preview ? (
                <p className="line-clamp-[12] whitespace-pre-line border-b border-border px-4 py-4 text-[14px] leading-[23px] text-mute">{selected.item.preview}</p>
              ) : null}
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 border-b border-border px-4 py-3.5 [&_dd]:text-right [&_dd]:font-mono [&_dt]:text-mute">
                {selected.kind === "notes" ? (
                  <>
                    <dt>Was in</dt>
                    <dd className="font-sans!">{selected.item.folder ?? "No folder"}</dd>
                  </>
                ) : null}
                <dt>Deleted</dt>
                <dd>{formatDay(selected.item.deleted_at, true)}</dd>
                <dt>Removed on</dt>
                <dd>{formatDay(selected.item.purge_at)}</dd>
                {selected.kind === "notes" ? (
                  <>
                    <dt>Linked from</dt>
                    <dd className="font-sans!">{selected.item.linked_from?.length ? selected.item.linked_from.join(", ") : "No other notes"}</dd>
                  </>
                ) : (
                  <>
                    <dt>Can restore</dt>
                    <dd>{selected.item.restorable ? "yes" : "no, the file is gone"}</dd>
                  </>
                )}
              </dl>
              <div className="flex-1" />
              <div className="flex gap-2 border-t border-border px-4 py-3.5">
                <Button size="sm" disabled={busy || !selected.item.restorable} onClick={() => restore([selected])}>
                  {selected.item.folder ? `Restore to ${selected.item.folder}` : "Restore"}
                </Button>
                <Button variant="ghost" size="sm" className={dangerButton} disabled={busy} onClick={() => setConfirming([selected])}>
                  Delete forever
                </Button>
              </div>
            </>
          ) : (
            <p className="px-4 py-3.5 text-mute">{trash ? "The trash is empty." : ""}</p>
          )}
        </aside>
      </div>

      <Dialog open={confirming !== null} onOpenChange={(open) => !open && setConfirming(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {confirming?.length === 1 ? `Delete "${confirming[0].item.title || "Untitled"}" forever?` : `Delete all ${confirming?.length ?? 0} items forever?`}
            </DialogTitle>
            <DialogDescription>{brokenLinksWarning(confirming ?? [])} This can&apos;t be undone.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirming(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={busy}
              onClick={() => {
                const targets = confirming ?? [];
                setConfirming(null);
                void run(targets, deleteForever, targets.length === 1 ? "Deleted forever" : "Trash emptied");
              }}
            >
              Delete forever
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PagePanel>
  );
}
