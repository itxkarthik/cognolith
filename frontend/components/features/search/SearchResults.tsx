"use client";

import Link from "next/link";

import { Skeleton } from "@/components/ui/skeleton";
import { relativeTime } from "@/lib/utils/dates";
import type { SearchResultItem } from "@/types";

import { getSearchResultHref } from "./searchResultHref";

interface SearchResultsProps {
  query: string;
  results: SearchResultItem[];
  total: number;
  isLoading?: boolean;
}

const KIND: Record<SearchResultItem["entity_type"], string> = { note: "NOTE", document: "DOC", chat: "CHAT" };

export function SearchResults({ query, results, total, isLoading = false }: SearchResultsProps) {
  if (isLoading) {
    return (
      <div aria-busy="true" aria-label="Searching" className="flex flex-col gap-4 py-2">
        {[0, 1, 2, 3].map((key) => (
          <div key={key} className="flex flex-col gap-1.5">
            <Skeleton className="h-3.5 w-48" />
            <Skeleton className="h-3 w-full max-w-xl" />
          </div>
        ))}
      </div>
    );
  }

  if (!query.trim()) {
    return <p className="py-6 text-mute">Search finds words and meaning across your notes, documents and chats.</p>;
  }

  if (results.length === 0) {
    return <p className="py-6 text-mute">Nothing matches &ldquo;{query.trim()}&rdquo;.</p>;
  }

  return (
    <section aria-label="Results">
      <h2 className="pb-1.5 font-mono text-[11px] font-medium tracking-[0.02em] text-mute">
        {total} {total === 1 ? "RESULT" : "RESULTS"}
      </h2>
      <ul className="border-t border-border">
        {results.map((result) => (
          <li key={`${result.entity_type}-${result.id}`} className="border-b border-border">
            <Link href={getSearchResultHref(result)} className="-mx-2 flex items-start gap-3 rounded-md px-2 py-3 hover:bg-subtle">
              <span className="mt-0.5 w-10 shrink-0 rounded bg-subtle px-[5px] py-[3px] text-center font-mono text-[10px] font-medium leading-none text-mute">
                {KIND[result.entity_type]}
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate font-medium">{result.title || "Untitled"}</span>
                {result.snippet ? <span className="line-clamp-2 text-mute">{result.snippet}</span> : null}
              </span>
              {result.updated_at ? <span className="shrink-0 font-mono text-xs text-mute max-sm:hidden">{relativeTime(result.updated_at)}</span> : null}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
