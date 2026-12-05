"use client";

import { Check } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useEffect, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { regenerateDocumentSummary, reprocessDocument } from "@/lib/api/documents";
import { cn } from "@/lib/utils/cn";
import { useDocumentStore } from "@/store/documentStore";
import type { DocumentResponse } from "@/types";

import { formatBytes, isWebUrl, NOT_SEARCHABLE_MESSAGE } from "./utils";

// Uploads are processed in the background after the upload returns; poll until done
const PROCESSING_POLL_MS = 2000;
const PROCESSING_POLL_LIMIT_MS = 15 * 60 * 1000;

type StepState = "done" | "busy" | "warn" | "failed";

/** The three pipeline steps (upload, text, AI index), each with a state and a short detail. */
export function documentSteps(document: DocumentResponse): { label: string; state: StepState; detail: string }[] {
  const textDetail = document.page_count
    ? `${document.page_count} ${document.page_count === 1 ? "page" : "pages"}`
    : document.word_count
      ? `${document.word_count.toLocaleString()} words`
      : "done";
  const text: { state: StepState; detail: string } =
    document.status === "failed"
      ? { state: "failed", detail: "failed" }
      : document.status === "completed"
        ? { state: "done", detail: textDetail }
        : { state: "busy", detail: "reading…" };
  const index: { state: StepState; detail: string } =
    document.status === "failed"
      ? { state: "failed", detail: "skipped" }
      : document.status !== "completed"
        ? { state: "busy", detail: "waiting" }
        : document.embedding_status === "indexed"
          ? { state: "done", detail: `${document.chunk_count} ${document.chunk_count === 1 ? "chunk" : "chunks"}` }
          : document.embedding_status === "failed"
            ? { state: "warn", detail: "needs a model" }
            : { state: "busy", detail: "waiting" };
  return [
    { label: "Uploaded", state: "done", detail: formatBytes(document.file_size) },
    { label: "Text extracted", ...text },
    { label: "AI index", ...index },
  ];
}

function StepMark({ state }: { state: StepState }) {
  if (state === "done") return <Check aria-hidden="true" className="size-3.5 text-sage" strokeWidth={2.2} />;
  return (
    <span aria-hidden="true" className="grid w-3.5 place-items-center">
      <span
        className={cn(
          "size-[7px] rounded-full",
          state === "warn" && "bg-warn",
          state === "failed" && "bg-danger",
          state === "busy" && "border-[1.5px] border-mute motion-safe:animate-pulse"
        )}
      />
    </span>
  );
}

function Section({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2 border-b border-border px-4 py-3.5">
      <h3 className="font-mono text-[11px] font-medium tracking-[0.02em] text-mute">{title}</h3>
      {children}
    </section>
  );
}

interface DocumentDetailsProps {
  document: DocumentResponse;
  onDeleted?: () => void;
  /** Off where the caller already refreshes documents that are still being read */
  pollWhileProcessing?: boolean;
  className?: string;
}

/** Pipeline steps, extracted text, summary and actions for one document. */
export function DocumentDetails({ document, onDeleted, pollWhileProcessing = true, className }: DocumentDetailsProps) {
  const refreshDocumentStatus = useDocumentStore((state) => state.refreshDocumentStatus);
  const deleteDocumentById = useDocumentStore((state) => state.deleteDocumentById);
  const isDeleting = useDocumentStore((state) => state.isDeleting);
  const [isSummarising, setIsSummarising] = useState(false);
  const [isReprocessing, setIsReprocessing] = useState(false);
  const isProcessing = document.status === "processing";
  const steps = documentSteps(document);

  useEffect(() => {
    if (!isProcessing || !pollWhileProcessing) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const startedAt = Date.now();
    const poll = async () => {
      const latest = await refreshDocumentStatus(document.id);
      if (cancelled) return;
      // null means the poll itself failed; keep trying until the time limit
      if (latest && latest.status !== "processing") return;
      if (Date.now() - startedAt < PROCESSING_POLL_LIMIT_MS) timer = setTimeout(poll, PROCESSING_POLL_MS);
    };
    timer = setTimeout(poll, PROCESSING_POLL_MS);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [document.id, isProcessing, pollWhileProcessing, refreshDocumentStatus]);

  const summarise = async () => {
    setIsSummarising(true);
    try {
      await regenerateDocumentSummary(document.id);
      await refreshDocumentStatus(document.id);
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "The summary could not be written.");
    } finally {
      setIsSummarising(false);
    }
  };

  const reprocess = async () => {
    setIsReprocessing(true);
    try {
      await reprocessDocument(document.id);
      // Now "processing", which starts the polling above
      await refreshDocumentStatus(document.id);
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "The document could not be reprocessed.");
    } finally {
      setIsReprocessing(false);
    }
  };

  const remove = async () => {
    try {
      await deleteDocumentById(document.id);
      onDeleted?.();
    } catch {
      toast.error(useDocumentStore.getState().error ?? "The document could not be deleted.");
    }
  };

  return (
    <div className={cn("flex min-w-0 flex-col", className)}>
      <ol aria-label="Processing" className="flex flex-col gap-2.5 border-b border-border px-4 py-3.5">
        {steps.map((step) => (
          <li key={step.label} className="flex items-center gap-2.5">
            <StepMark state={step.state} />
            <span className="flex-1">{step.label}</span>
            <span
              className={cn(
                "font-mono text-[11.5px]",
                step.state === "warn" ? "text-warn" : step.state === "failed" ? "text-danger" : "text-mute"
              )}
            >
              {step.detail}
            </span>
          </li>
        ))}
      </ol>

      {isProcessing ? (
        <p className="border-b border-border px-4 py-3 text-mute">Reading the text in the background. This updates when it finishes.</p>
      ) : null}
      {document.status === "failed" ? (
        <p role="alert" className="border-b border-border px-4 py-3 text-danger">
          {document.processing_error || "The text could not be read."} Reprocess to try again.
        </p>
      ) : null}
      {document.status === "completed" && document.embedding_status === "failed" ? (
        <p className="border-b border-border px-4 py-3 text-mute">
          {NOT_SEARCHABLE_MESSAGE}{" "}
          <Link href="/dashboard/settings?section=ai" className="text-sage hover:underline">
            Set up a model
          </Link>
        </p>
      ) : null}

      <Section title="SUMMARY">
        <p className="whitespace-pre-wrap break-words text-mute">{document.summary || "No summary yet."}</p>
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          onClick={() => void summarise()}
          disabled={isSummarising || document.status !== "completed"}
        >
          {isSummarising ? "Writing…" : document.summary ? "Write again" : "Write a summary"}
        </Button>
      </Section>

      <Section title="EXTRACTED TEXT">
        {document.content_preview ? (
          <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border bg-panel px-3 py-2.5 font-mono text-xs leading-[19px]">
            {document.content_preview}
          </pre>
        ) : (
          <p className="text-mute">{isProcessing ? "Not read yet." : "No text was found in this file."}</p>
        )}
        {document.status === "completed" ? (
          <Link href={`/dashboard/documents/${document.id}/full-text`} className="self-start font-medium text-sage hover:underline">
            Open the full text
          </Link>
        ) : null}
      </Section>

      <Section title="FILE">
        <dl className="grid grid-cols-[76px_minmax(0,1fr)] gap-y-1.5">
          <dt className="text-mute">Name</dt>
          <dd className="truncate">{document.file_name}</dd>
          {document.source_url ? (
            <>
              <dt className="text-mute">From</dt>
              <dd className="truncate">
                {isWebUrl(document.source_url) ? (
                  <a href={document.source_url} target="_blank" rel="noopener noreferrer nofollow" className="text-sage hover:underline">
                    {document.source_url}
                  </a>
                ) : (
                  document.source_url
                )}
              </dd>
            </>
          ) : null}
          <dt className="text-mute">Language</dt>
          <dd className="font-mono">{document.language}</dd>
          <dt className="text-mute">Added</dt>
          <dd>{new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" }).format(new Date(document.created_at))}</dd>
        </dl>
        {document.tags.length > 0 ? (
          <ul aria-label="Tags" className="flex flex-wrap gap-2 font-mono text-xs text-mute">
            {document.tags.map((tag) => (
              <li key={tag}>#{tag}</li>
            ))}
          </ul>
        ) : null}
      </Section>

      <div className="flex-1" />
      <div className="flex gap-2 border-t border-border px-4 py-3.5">
        <Button
          variant="outline"
          onClick={() => void reprocess()}
          disabled={isReprocessing || isProcessing}
          title="Read and index the file again, with the current settings and model"
        >
          {isReprocessing ? "Starting…" : "Reprocess"}
        </Button>
        <div className="flex-1" />
        <Button variant="destructive" onClick={() => void remove()} disabled={isDeleting}>
          {isDeleting ? "Deleting…" : "Delete"}
        </Button>
      </div>
    </div>
  );
}
