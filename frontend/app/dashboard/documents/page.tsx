"use client";

import { PanelRight, Upload } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type DragEvent, type FormEvent, type MouseEvent, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { DocumentDetails } from "@/components/features/documents";
import { documentKind, documentState, formatBytes, matchesKind, DOCUMENT_KINDS, type DocumentKindId, TONE_TEXT } from "@/components/features/documents/utils";
import { PageHeader, PagePanel } from "@/components/layout/PagePanel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { APIRequestError } from "@/lib/api/client";
import { createDocumentFromUrl } from "@/lib/api/documents";
import { relativeTime } from "@/lib/utils/dates";
import { cn } from "@/lib/utils";
import { sameAccount } from "@/store/authStore";
import { useDocumentStore } from "@/store/documentStore";
import type { DocumentResponse } from "@/types";

// shortcut: one page of 100 documents, filtered by kind on the client; add paging when libraries grow past it
const PAGE_SIZE = 100;
const STATUS_POLL_MS = 3000;
const ACCEPT = ".pdf,.docx,.pptx,.epub,.html,.htm,.csv,.md,.txt,.png,.jpg,.jpeg,.webp";

const row = "grid grid-cols-[minmax(0,1fr)_110px] items-center gap-3 border-b border-border px-4 md:grid-cols-[minmax(0,1fr)_150px_70px_90px] md:px-5";

function KindBadge({ fileType }: { fileType: string }) {
  return (
    <span className="shrink-0 rounded-sm bg-subtle px-[5px] py-[3px] font-mono text-[10px] leading-none text-mute">{documentKind(fileType)}</span>
  );
}

export default function DocumentsPage() {
  const router = useRouter();
  const documents = useDocumentStore((state) => state.documents);
  const total = useDocumentStore((state) => state.total);
  const isLoading = useDocumentStore((state) => state.isLoading);
  const isUploading = useDocumentStore((state) => state.isUploading);
  const error = useDocumentStore((state) => state.error);
  const fetchDocuments = useDocumentStore((state) => state.fetchDocuments);
  const refreshDocumentStatus = useDocumentStore((state) => state.refreshDocumentStatus);
  const uploadDocumentFile = useDocumentStore((state) => state.uploadDocumentFile);

  const [kind, setKind] = useState<DocumentKindId>("all");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [previewOpen, setPreviewOpen] = useState(true);
  const [isDragging, setIsDragging] = useState(false);
  const [pageUrl, setPageUrl] = useState("");
  const [isClipping, setIsClipping] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const reload = () => fetchDocuments({ search: search.trim() || undefined, skip: 0, limit: PAGE_SIZE });

  // The filter searches titles and text on the server, once typing pauses
  useEffect(() => {
    const timer = setTimeout(
      () => void fetchDocuments({ search: search.trim() || undefined, skip: 0, limit: PAGE_SIZE }),
      search ? 300 : 0
    );
    return () => clearTimeout(timer);
  }, [fetchDocuments, search]);

  // Rows still being read update themselves, on every screen size
  const processingIds = documents
    .filter((document) => document.status === "processing")
    .map((document) => document.id)
    .join(",");
  useEffect(() => {
    if (!processingIds) return;
    const timer = setInterval(() => {
      for (const id of processingIds.split(",")) void refreshDocumentStatus(Number(id));
    }, STATUS_POLL_MS);
    return () => clearInterval(timer);
  }, [processingIds, refreshDocumentStatus]);

  const visible = useMemo(() => documents.filter((document) => matchesKind(document.file_type, kind)), [documents, kind]);
  const selected = visible.find((document) => document.id === selectedId) ?? visible[0] ?? null;

  const openDocument = (event: MouseEvent, document: DocumentResponse) => {
    // Wide screens show the document in the preview pane; narrower ones open its page
    if (previewOpen && window.matchMedia("(min-width: 68.75rem)").matches && !event.metaKey && !event.ctrlKey) {
      event.preventDefault();
      setSelectedId(document.id);
    }
  };

  const uploadFiles = async (files: File[], allowDuplicate = false) => {
    // A sign-out mid-batch stops the rest, which would otherwise go to whoever signs in next
    const stillSignedIn = sameAccount();
    for (const file of files) {
      if (!stillSignedIn()) return;
      try {
        const document = await uploadDocumentFile({ file, allowDuplicate });
        if (!stillSignedIn()) return;
        setKind("all");
        setSelectedId(document.id);
        toast.success(`Uploaded ${document.file_name}`);
      } catch (caught) {
        if (!stillSignedIn()) return;
        const duplicate =
          caught instanceof APIRequestError ? caught.details?.find((item) => item.code === "duplicate_document") : undefined;
        if (duplicate && typeof duplicate.value === "number") {
          const existingId = duplicate.value;
          toast(duplicate.message, {
            action: { label: "Keep both", onClick: () => void uploadFiles([file], true) },
            cancel: { label: "Open it", onClick: () => router.push(`/dashboard/documents/${existingId}`) },
          });
        } else {
          toast.error(caught instanceof Error ? caught.message : `${file.name} could not be uploaded.`);
        }
      }
    }
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragging(false);
    void uploadFiles(Array.from(event.dataTransfer.files));
  };

  const clipPage = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!pageUrl.trim() || isClipping) return;
    setIsClipping(true);
    try {
      const document = await createDocumentFromUrl(pageUrl.trim());
      setPageUrl("");
      toast.success(`Saved "${document.title}"`);
      await reload();
      setKind("all");
      setSelectedId(document.id);
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "The page could not be saved.");
    } finally {
      setIsClipping(false);
    }
  };

  return (
    <PagePanel className="md:h-[calc(100dvh-1rem-2px)]">
      <div className={cn("grid min-h-0 flex-1 grid-cols-1", previewOpen && "wide:grid-cols-[minmax(0,1fr)_340px]")}>
        <section aria-label="Documents" className="flex min-h-0 min-w-0 flex-col md:overflow-y-auto">
          <PageHeader
            title="Documents"
            actions={
              <>
                <Button asChild>
                  <Link href="/dashboard/documents/upload">
                    <Upload aria-hidden="true" />
                    Upload
                  </Link>
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="hidden wide:inline-flex"
                  aria-label={previewOpen ? "Hide preview" : "Show preview"}
                  aria-expanded={previewOpen}
                  onClick={() => setPreviewOpen((open) => !open)}
                >
                  <PanelRight strokeWidth={1.75} aria-hidden="true" />
                </Button>
              </>
            }
          />

          <div className="flex flex-wrap items-center gap-1 border-b border-border px-3 py-2.5 md:pl-3.5">
            <div role="group" aria-label="Kind" className="flex gap-1">
              {DOCUMENT_KINDS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={kind === item.id}
                  onClick={() => setKind(item.id)}
                  className={cn(
                    "inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[12.5px] font-medium text-mute hover:bg-subtle hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sage/40",
                    kind === item.id && "bg-subtle text-foreground"
                  )}
                >
                  {item.label}
                  {item.id === "all" ? <span className="font-mono text-[11px] text-mute">{total}</span> : null}
                </button>
              ))}
            </div>
            <div className="flex-1" />
            <label htmlFor="document-filter" className="sr-only">
              Filter documents
            </label>
            <Input
              id="document-filter"
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Filter by name or text"
              className="mt-1.5 h-[30px] w-full sm:mt-0 sm:w-[220px]"
            />
          </div>

          <div
            onDragOver={(event) => {
              event.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={onDrop}
            className={cn(
              "m-4 flex flex-col gap-3 rounded-lg border border-dashed border-[var(--hairline-strong)] p-4 transition-colors md:mx-5 md:p-[18px]",
              isDragging && "border-sage bg-sage-soft"
            )}
          >
            <div className="flex items-center gap-3.5">
              <Upload aria-hidden="true" className="hidden size-5 shrink-0 text-mute sm:block" strokeWidth={1.75} />
              <span className="flex-1 text-mute" aria-live="polite">
                {isUploading ? (
                  "Uploading…"
                ) : (
                  <>
                    <span className="hidden sm:inline">Drop PDF, Word, CSV, text or image files here. Text is pulled out on upload.</span>
                    <span className="sm:hidden">Add PDF, Word, CSV, text or image files.</span>
                  </>
                )}
              </span>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept={ACCEPT}
                tabIndex={-1}
                aria-hidden="true"
                className="hidden"
                onChange={(event) => {
                  void uploadFiles(Array.from(event.target.files ?? []));
                  event.target.value = "";
                }}
              />
              <Button variant="outline" onClick={() => fileInputRef.current?.click()} disabled={isUploading}>
                Browse files
              </Button>
            </div>
            <form onSubmit={(event) => void clipPage(event)} className="flex items-center gap-2">
              <label htmlFor="page-url" className="sr-only">
                Web page address
              </label>
              <Input
                id="page-url"
                type="url"
                inputMode="url"
                value={pageUrl}
                onChange={(event) => setPageUrl(event.target.value)}
                placeholder="Web page address to save"
                className="h-[30px] flex-1"
              />
              <Button type="submit" variant="outline" disabled={isClipping || !pageUrl.trim()}>
                {isClipping ? "Saving…" : "Save page"}
              </Button>
            </form>
          </div>

          <div aria-hidden="true" className={cn(row, "h-8 border-t font-mono text-[11px] font-medium tracking-[0.02em] text-mute")}>
            <span>NAME</span>
            <span>STATUS</span>
            <span className="hidden text-right md:block">SIZE</span>
            <span className="hidden text-right md:block">ADDED</span>
          </div>

          {isLoading && documents.length === 0 ? (
            <div aria-busy="true" aria-label="Loading documents">
              {[0, 1, 2].map((key) => (
                <div key={key} className={cn(row, "h-11")}>
                  <Skeleton className="h-3.5 w-48" />
                  <Skeleton className="h-3.5 w-20" />
                </div>
              ))}
            </div>
          ) : error && documents.length === 0 ? (
            <p role="alert" className="flex items-center gap-3 px-5 py-4 text-mute">
              <span className="flex-1">{error}</span>
              <button type="button" onClick={() => void reload()} className="font-medium text-sage hover:underline">
                Try again
              </button>
            </p>
          ) : visible.length === 0 ? (
            <p className="px-5 py-6 text-mute">
              {documents.length === 0 && !search ? "No documents yet. Drop a file above to add your first." : "No documents match this filter."}
            </p>
          ) : (
            <ul>
              {visible.map((document) => {
                const state = documentState(document);
                const isSelected = previewOpen && selected?.id === document.id;
                return (
                  <li key={document.id}>
                    <Link
                      href={`/dashboard/documents/${document.id}`}
                      onClick={(event) => openDocument(event, document)}
                      aria-current={isSelected ? "true" : undefined}
                      data-list-row="fixed"
                      className={cn(row, "h-11 hover:bg-subtle", isSelected && "wide:bg-subtle")}
                    >
                      <span className="flex min-w-0 items-center gap-2.5 font-medium">
                        <KindBadge fileType={document.file_type} />
                        <span className="truncate">{document.title || document.file_name}</span>
                      </span>
                      <span className={cn("flex items-center gap-1.5 font-mono text-[11.5px]", TONE_TEXT[state.tone])}>
                        <span
                          aria-hidden="true"
                          className={cn("size-1.5 rounded-full", state.tone === "mute" ? "border-[1.5px] border-current" : "bg-current")}
                        />
                        {state.label}
                      </span>
                      <span className="hidden text-right font-mono text-xs text-mute md:block">{formatBytes(document.file_size)}</span>
                      <span className="hidden text-right font-mono text-xs text-mute md:block">{relativeTime(document.created_at)}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
          {total > documents.length ? (
            <p className="px-5 py-3 font-mono text-xs text-mute">
              Showing {documents.length} of {total}. Filter to find the rest.
            </p>
          ) : null}
        </section>

        <aside
          aria-label="Document preview"
          className={cn("hidden min-h-0 min-w-0 flex-col overflow-y-auto border-l border-border bg-raised", previewOpen && "wide:flex")}
        >
          {selected ? (
            <>
              <div className="flex h-12 shrink-0 items-center gap-2.5 border-b border-border px-4">
                <KindBadge fileType={selected.file_type} />
                <h2 className="flex-1 truncate text-[13.5px] font-semibold">
                  <Link href={`/dashboard/documents/${selected.id}`} className="hover:underline">
                    {selected.title || selected.file_name}
                  </Link>
                </h2>
              </div>
              <DocumentDetails
                key={selected.id}
                document={selected}
                pollWhileProcessing={false}
                onDeleted={() => setSelectedId(null)}
                className="flex-1"
              />
            </>
          ) : (
            <p className="px-4 py-6 text-mute">Select a document to see its text and status.</p>
          )}
        </aside>
      </div>
    </PagePanel>
  );
}
