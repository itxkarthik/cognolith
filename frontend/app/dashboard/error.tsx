"use client";

import { useEffect } from "react";

import { PagePanel } from "@/components/layout/PagePanel";
import { reportClientError } from "@/components/shared/ErrorBoundary";
import { ErrorFallback } from "@/components/shared/ErrorFallback";

/** A crash in one dashboard page shows here, inside its panel; the sidebar and palette keep working. */
export default function DashboardError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
    if (process.env.NODE_ENV === "production") void reportClientError(error);
  }, [error]);

  return (
    <PagePanel>
      <ErrorFallback error={error} onReset={retry} className="min-h-0 flex-1 bg-transparent" />
    </PagePanel>
  );
}
