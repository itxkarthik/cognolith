"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";

import { globalSearch, searchErrorMessage, type SearchEntityType } from "@/lib/api/search";
import { SearchBar } from "@/components/features/search/SearchBar";
import { SearchFilters } from "@/components/features/search/SearchFilters";
import { SearchResults } from "@/components/features/search/SearchResults";
import { PageHeader, PagePanel } from "@/components/layout/PagePanel";
import { Button } from "@/components/ui/button";
import type { SearchResultItem } from "@/types";

const DEFAULT_TYPES: SearchEntityType[] = ["document", "note", "chat"];

interface SearchWorkspaceProps {
  initialQuery: string;
}

function SearchWorkspace({ initialQuery }: SearchWorkspaceProps) {
  const [query, setQuery] = useState(initialQuery);
  const [selectedTypes, setSelectedTypes] = useState<SearchEntityType[]>(DEFAULT_TYPES);
  const [results, setResults] = useState<SearchResultItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // False when the server had no embedding model: results are title and text matches only
  const [semanticAvailable, setSemanticAvailable] = useState(true);
  const latestRequest = useRef(0);

  const performSearch = useCallback(
    async (searchQuery: string, targetPage: number, entityTypes: SearchEntityType[]) => {
      const trimmed = searchQuery.trim();
      const request = ++latestRequest.current;
      if (!trimmed) {
        setResults([]);
        setTotal(0);
        setPage(targetPage);
        return;
      }

      setIsLoading(true);
      setError(null);

      try {
        const response = await globalSearch({ query: trimmed, entityTypes, page: targetPage, pageSize: 20 });
        // A slower, older search (earlier page or filter) must not replace a newer one's results
        if (request !== latestRequest.current) return;
        setResults(response.results);
        setTotal(response.total);
        setPage(response.page);
        setSemanticAvailable(response.semantic_available !== false);
      } catch (caught) {
        if (request !== latestRequest.current) return;
        setResults([]);
        setTotal(0);
        setError(searchErrorMessage(caught));
      } finally {
        if (request === latestRequest.current) setIsLoading(false);
      }
    },
    []
  );

  const runSearch = useCallback(
    async (targetPage: number, entityTypes: SearchEntityType[] = selectedTypes) => {
      await performSearch(query, targetPage, entityTypes);
    },
    [performSearch, query, selectedTypes]
  );

  useEffect(() => {
    if (!initialQuery) return;

    const timer = window.setTimeout(() => {
      void performSearch(initialQuery, 1, DEFAULT_TYPES);
    }, 0);

    return () => window.clearTimeout(timer);
  }, [initialQuery, performSearch]);

  const pageSize = 20;
  const hasPrev = page > 1;
  const hasNext = page * pageSize < total;

  return (
    <PagePanel>
      <PageHeader title="Search" />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[760px] flex-col gap-4 px-4 py-6 md:px-8 md:py-8">
          <SearchBar query={query} isLoading={isLoading} onQueryChange={setQuery} onSubmit={() => void runSearch(1)} />
          <SearchFilters
            selectedTypes={selectedTypes}
            onToggleType={(type) => {
              // At least one type stays selected
              if (selectedTypes.includes(type) && selectedTypes.length === 1) return;
              const next = selectedTypes.includes(type) ? selectedTypes.filter((item) => item !== type) : [...selectedTypes, type];
              setSelectedTypes(next);
              if (query.trim()) void runSearch(1, next);
            }}
          />

          {error ? (
            <div role="alert" className="flex items-center gap-3 text-danger">
              {error}
              <Button variant="outline" size="sm" onClick={() => void runSearch(page)}>
                Try again
              </Button>
            </div>
          ) : (
            <>
              {!semanticAvailable && !isLoading ? (
                <p className="flex items-center gap-2 font-mono text-[11.5px] text-mute">
                  <span aria-hidden="true" className="size-1.5 rounded-full bg-warn" />
                  No embedding model, so these are title and text matches only.
                </p>
              ) : null}
              <SearchResults query={query} results={results} total={total} isLoading={isLoading} />
            </>
          )}

          {total > pageSize ? (
            <nav aria-label="Pages" className="flex items-center gap-2">
              <Button variant="outline" size="sm" disabled={!hasPrev || isLoading} onClick={() => void runSearch(page - 1)}>
                Previous
              </Button>
              <span className="font-mono text-xs text-mute">
                page {page} of {Math.ceil(total / pageSize)}
              </span>
              <Button variant="outline" size="sm" disabled={!hasNext || isLoading} onClick={() => void runSearch(page + 1)}>
                Next
              </Button>
            </nav>
          ) : null}
        </div>
      </div>
    </PagePanel>
  );
}

function SearchPageContent() {
  const searchParams = useSearchParams();
  const requestedQuery = searchParams.get("q")?.trim() ?? "";

  return <SearchWorkspace key={requestedQuery} initialQuery={requestedQuery} />;
}

export default function SearchPage() {
  return (
    <Suspense fallback={null}>
      <SearchPageContent />
    </Suspense>
  );
}
