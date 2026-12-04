"use client";

import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";

import { PageHeader, PagePanel } from "@/components/layout/PagePanel";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { getDocumentContent } from "@/lib/api/documents";
import type { DocumentContentResponse } from "@/types";

export default function DocumentFullTextPage() {
  const params = useParams<{ id: string }>();
  const documentId = Number(params.id);
  const isValidId = Number.isInteger(documentId) && documentId > 0;
  const [document, setDocument] = useState<DocumentContentResponse | null>(null);
  const [isLoading, setIsLoading] = useState(isValidId);
  const [errorMessage, setErrorMessage] = useState<string | null>(isValidId ? null : "Invalid document id.");

  useEffect(() => {
    if (!isValidId) return;

    let active = true;

    const loadDocumentContent = async () => {
      setIsLoading(true);
      setErrorMessage(null);
      try {
        const response = await getDocumentContent(documentId);
        if (!active) return;
        setDocument(response);
      } catch (error) {
        if (!active) return;
        setErrorMessage(error instanceof Error ? error.message : "Failed to load document content.");
      } finally {
        if (active) setIsLoading(false);
      }
    };

    void loadDocumentContent();

    return () => {
      active = false;
    };
  }, [documentId, isValidId]);

  return (
    <PagePanel>
      <PageHeader
        leading={
          <Button variant="ghost" size="icon" className="-ml-2" asChild>
            <Link href={`/dashboard/documents/${params.id}`} aria-label="Back to the document">
              <ChevronLeft aria-hidden="true" />
            </Link>
          </Button>
        }
        title={document?.title || "Full text"}
        actions={
          document?.content ? (
            <span className="pr-2 font-mono text-xs text-mute">{document.content.length.toLocaleString()} characters</span>
          ) : null
        }
      />
      <div className="mx-auto w-full max-w-[760px] flex-1 px-4 py-5 md:overflow-y-auto md:px-6 md:py-7">
        {isLoading ? (
          <div aria-busy="true" aria-label="Loading the text" className="flex flex-col gap-2.5">
            <Skeleton className="h-3.5 w-3/4" />
            <Skeleton className="h-3.5 w-full" />
            <Skeleton className="h-3.5 w-2/3" />
          </div>
        ) : errorMessage ? (
          <p role="alert" className="text-danger">{errorMessage}</p>
        ) : document?.content ? (
          <pre className="whitespace-pre-wrap break-words font-mono text-[13px] leading-6">{document.content}</pre>
        ) : (
          <p className="text-mute">
            {document?.status === "processing" ? "The text is still being read. Check back in a moment." : "No text was found in this file."}
          </p>
        )}
      </div>
    </PagePanel>
  );
}
