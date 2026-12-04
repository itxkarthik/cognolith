"use client";

import { FileUp, UploadCloud } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { APIRequestError } from "@/lib/api/client";
import { cn } from "@/lib/utils/cn";

import { useDocumentStore } from "@/store/documentStore";
import type { DocumentResponse } from "@/types";

import { formatBytes } from "./utils";

interface DocumentUploadProps {
  onSuccess?: (document: DocumentResponse) => void;
}

export function DocumentUpload({ onSuccess }: DocumentUploadProps) {
  const uploadDocumentFile = useDocumentStore((state) => state.uploadDocumentFile);
  const isUploading = useDocumentStore((state) => state.isUploading);
  const storeError = useDocumentStore((state) => state.error);
  const clearError = useDocumentStore((state) => state.clearError);

  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [tags, setTags] = useState("");
  const [language, setLanguage] = useState("en");
  const [localError, setLocalError] = useState<string | null>(null);
  // The same file is already in the library: open it, or upload anyway
  const [duplicate, setDuplicate] = useState<{ id: number; message: string } | null>(null);

  const errorMessage = localError ?? storeError;

  const upload = async (allowDuplicate: boolean) => {
    setLocalError(null);
    setDuplicate(null);

    if (!file) {
      setLocalError("Choose a file to upload.");
      return;
    }

    const parsedTags = tags.split(",").map((tag) => tag.trim()).filter(Boolean);

    try {
      const uploadedDocument = await uploadDocumentFile({
        file,
        title: title.trim() || undefined,
        tags: parsedTags,
        language: language.trim() || "en",
        allowDuplicate,
      });

      setFile(null);
      setTitle("");
      setTags("");
      onSuccess?.(uploadedDocument);
    } catch (error) {
      const detail = error instanceof APIRequestError ? error.details?.find((item) => item.code === "duplicate_document") : undefined;
      if (detail && typeof detail.value === "number") {
        clearError();
        setDuplicate({ id: detail.value, message: detail.message });
      }
      // anything else is shown from the store
    }
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    await upload(false);
  };

  const field = "flex flex-col gap-1.5";
  const label = "font-medium";

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-5">
      <div className={field}>
        <label htmlFor="document-file" className={label}>
          File
        </label>
        <label
          htmlFor="document-file"
          className="flex cursor-pointer items-center gap-3.5 rounded-lg border border-dashed border-[var(--hairline-strong)] p-4 hover:bg-subtle focus-within:border-sage/60"
        >
          <UploadCloud aria-hidden="true" className="size-5 shrink-0 text-mute" strokeWidth={1.75} />
          <span className={cn("flex-1 truncate", file ? "font-medium" : "text-mute")}>
            {file ? file.name : "Choose a file"}
          </span>
          <span className="shrink-0 font-mono text-xs text-mute">{file ? formatBytes(file.size) : "Browse"}</span>
          <input
            id="document-file"
            type="file"
            accept=".pdf,.docx,.pptx,.epub,.html,.htm,.csv,.md,.txt,.png,.jpg,.jpeg,.webp"
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            className="sr-only"
          />
        </label>
        <p className="text-mute">PDF, Word, PowerPoint, EPUB, HTML, CSV, Markdown, text, or an image whose text is recognised.</p>
      </div>

      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_120px]">
        <div className={field}>
          <label htmlFor="document-title" className={label}>
            Title <span className="font-normal text-mute">(optional)</span>
          </label>
          <Input id="document-title" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="The file name" />
        </div>
        <div className={field}>
          <label htmlFor="document-language" className={label}>
            Language
          </label>
          <Input id="document-language" value={language} onChange={(event) => setLanguage(event.target.value)} placeholder="en" className="font-mono" />
        </div>
      </div>

      <div className={field}>
        <label htmlFor="document-tags" className={label}>
          Tags <span className="font-normal text-mute">(comma separated)</span>
        </label>
        <Input id="document-tags" value={tags} onChange={(event) => setTags(event.target.value)} placeholder="travel, receipts" />
      </div>

      {errorMessage ? (
        <p role="alert" className="text-danger">
          {errorMessage}
        </p>
      ) : null}

      {duplicate ? (
        <div role="alert" className="flex flex-col gap-2.5 rounded-lg border border-warn/40 p-3.5">
          <p>{duplicate.message}</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" asChild>
              <Link href={`/dashboard/documents/${duplicate.id}`}>Open it</Link>
            </Button>
            <Button variant="outline" size="sm" onClick={() => void upload(true)} disabled={isUploading}>
              Keep both
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setDuplicate(null)}>
              Skip
            </Button>
          </div>
        </div>
      ) : null}

      <Button type="submit" disabled={isUploading} className="self-start">
        <FileUp aria-hidden="true" />
        {isUploading ? "Uploading…" : "Upload"}
      </Button>
    </form>
  );
}
