"use client";

import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { DocumentUpload } from "@/components/features/documents";
import { PageHeader, PagePanel } from "@/components/layout/PagePanel";
import { Button } from "@/components/ui/button";

export default function UploadDocumentPage() {
  const router = useRouter();

  return (
    <PagePanel>
      <PageHeader
        title="Upload a document"
        leading={
          <Button variant="ghost" size="icon" className="-ml-2" asChild>
            <Link href="/dashboard/documents" aria-label="Back to documents">
              <ChevronLeft aria-hidden="true" />
            </Link>
          </Button>
        }
      />
      <div className="mx-auto w-full max-w-[560px] px-4 py-6 md:py-10">
        <DocumentUpload onSuccess={(document) => router.push(`/dashboard/documents/${document.id}`)} />
      </div>
    </PagePanel>
  );
}
