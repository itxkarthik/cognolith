import { PagePanel } from "@/components/layout/PagePanel";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <PagePanel>
      <div className="flex h-14 items-center border-b border-border px-5 md:h-12">
        <Skeleton className="h-3.5 w-48" />
      </div>
      <div aria-busy="true" aria-label="Loading document" className="mx-auto flex w-full max-w-[720px] flex-col gap-3 px-4 py-6">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-4 w-56" />
        <Skeleton className="h-24 w-full" />
      </div>
    </PagePanel>
  );
}
