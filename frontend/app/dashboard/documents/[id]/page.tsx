"use client";

import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect } from "react";

import { DocumentDetails } from "@/components/features/documents";
import { documentKind } from "@/components/features/documents/utils";
import { PageHeader, PagePanel } from "@/components/layout/PagePanel";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useDocumentStore } from "@/store/documentStore";

export default function DocumentDetailsPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const selectedDocument = useDocumentStore((state) => state.selectedDocument);
  const isLoading = useDocumentStore((state) => state.isLoading);
  const error = useDocumentStore((state) => state.error);
  const fetchDocumentById = useDocumentStore((state) => state.fetchDocumentById);
  const clearSelectedDocument = useDocumentStore((state) => state.clearSelectedDocument);

  const documentId = Number(params.id);
  const isValidId = Number.isInteger(documentId) && documentId > 0;
  const document = selectedDocument?.id === documentId ? selectedDocument : null;

  useEffect(() => {
    if (!isValidId) return;
    void fetchDocumentById(documentId);
    return () => clearSelectedDocument();
  }, [clearSelectedDocument, documentId, fetchDocumentById, isValidId]);

  return (
    <PagePanel>
      <PageHeader
        leading={
          <Button variant="ghost" size="icon" className="-ml-2" asChild>
            <Link href="/dashboard/documents" aria-label="Back to documents">
              <ChevronLeft aria-hidden="true" />
            </Link>
          </Button>
        }
        title={
          document ? (
            <span className="flex min-w-0 items-center gap-2.5">
              <span className="shrink-0 rounded-sm bg-subtle px-[5px] py-[3px] font-mono text-[10px] leading-none text-mute">
                {documentKind(document.file_type)}
              </span>
              <span className="truncate">{document.title || document.file_name}</span>
            </span>
          ) : (
            "Document"
          )
        }
      />

      <div className="mx-auto flex w-full max-w-[720px] flex-1 flex-col md:py-6">
        {!isValidId ? (
          <p role="alert" className="px-4 py-6 text-danger">This document address isn&apos;t valid.</p>
        ) : document ? (
          <DocumentDetails
            document={document}
            onDeleted={() => router.replace("/dashboard/documents")}
            className="flex-1 md:flex-none md:rounded-[10px] md:border md:border-border md:bg-raised"
          />
        ) : isLoading || !error ? (
          <div aria-busy="true" aria-label="Loading document" className="flex flex-col gap-3 px-4 py-6">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-4 w-56" />
            <Skeleton className="h-24 w-full" />
          </div>
        ) : (
          <p role="alert" className="flex items-center gap-3 px-4 py-6 text-mute">
            <span className="flex-1">{error}</span>
            <button type="button" onClick={() => void fetchDocumentById(documentId)} className="font-medium text-sage hover:underline">
              Try again
            </button>
          </p>
        )}
      </div>
    </PagePanel>
  );
}
