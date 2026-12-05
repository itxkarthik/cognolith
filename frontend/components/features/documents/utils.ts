import type { DocumentResponse } from "@/types";

export function formatBytes(bytes: number) {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return "-";
  }

  if (bytes < 1024) {
    return `${bytes} B`;
  }

  const kb = bytes / 1024;
  if (kb < 1024) {
    return `${kb.toFixed(1)} KB`;
  }

  const mb = kb / 1024;
  if (mb < 1024) {
    return `${mb.toFixed(1)} MB`;
  }

  const gb = mb / 1024;
  return `${gb.toFixed(1)} GB`;
}

/** The short file kind shown in a badge: PDF, CSV, PNG. */
export function documentKind(fileType: string): string {
  return (fileType || "file").replace(/^\./, "").toUpperCase().slice(0, 4);
}

export const DOCUMENT_KINDS = [
  { id: "all", label: "All", types: null },
  { id: "pdf", label: "PDF", types: ["pdf"] },
  { id: "csv", label: "CSV", types: ["csv"] },
  { id: "images", label: "Images", types: ["png", "jpg", "jpeg", "webp"] },
] as const;
export type DocumentKindId = (typeof DOCUMENT_KINDS)[number]["id"];

/** Whether a file type (".pdf" or "pdf") belongs to a kind filter. */
export function matchesKind(fileType: string, kind: DocumentKindId): boolean {
  const types: readonly string[] | null = DOCUMENT_KINDS.find((item) => item.id === kind)?.types ?? null;
  return !types || types.includes(fileType.replace(/^\./, "").toLowerCase());
}

export type DocumentStateTone = "danger" | "mute" | "sage" | "warn";

/** One word for where a document is in its pipeline, and the colour it is shown in. */
export function documentState(document: Pick<DocumentResponse, "status" | "embedding_status">): {
  label: string;
  tone: DocumentStateTone;
} {
  if (document.status === "failed") return { label: "Failed", tone: "danger" };
  if (document.status !== "completed") return { label: "Reading text…", tone: "mute" };
  if (document.embedding_status === "indexed") return { label: "Indexed", tone: "sage" };
  // The text was read; only semantic search is missing (usually no embedding model yet)
  return { label: "Text only", tone: "warn" };
}

export const TONE_TEXT: Record<DocumentStateTone, string> = {
  danger: "text-danger",
  mute: "text-mute",
  sage: "text-sage",
  warn: "text-warn",
};

export const NOT_SEARCHABLE_MESSAGE =
  "Chat and search can't use this document yet: its embeddings could not be generated. They are retried on your next search or chat.";

/** Only web addresses become links: a `javascript:` URL restored from a crafted backup would run in the app when clicked. */
export function isWebUrl(url: string): boolean {
  return /^https?:\/\//i.test(url.trim());
}
