import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <div aria-busy="true" aria-label="Loading chat" className="flex flex-1 flex-col">
      <div className="flex h-14 items-center border-b border-border px-4 md:h-12">
        <Skeleton className="h-3.5 w-40" />
      </div>
      <div className="mx-auto flex w-full max-w-[700px] flex-col gap-3 px-4 py-8">
        <Skeleton className="h-3 w-24" />
        <Skeleton className="h-4 w-4/5" />
        <Skeleton className="h-4 w-3/5" />
      </div>
    </div>
  );
}
