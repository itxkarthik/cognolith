"use client";

import { Loader2, Search } from "lucide-react";

import { Button } from "@/components/ui/button";

interface SearchBarProps {
  query: string;
  isLoading?: boolean;
  onQueryChange: (query: string) => void;
  onSubmit: () => void;
}

export function SearchBar({ query, isLoading = false, onQueryChange, onSubmit }: SearchBarProps) {
  return (
    <form
      role="search"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
      className="flex items-center gap-2 rounded-lg border border-[var(--hairline-strong)] bg-panel p-1.5 pl-3 focus-within:border-sage/50"
    >
      <Search aria-hidden="true" className="size-4 shrink-0 text-mute" strokeWidth={1.75} />
      <label htmlFor="global-search" className="sr-only">
        Search
      </label>
      <input
        id="global-search"
        type="search"
        value={query}
        autoFocus
        maxLength={500}
        onChange={(event) => onQueryChange(event.target.value)}
        placeholder="Search notes, documents and chats"
        className="h-8 min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-mute"
      />
      <Button type="submit" size="sm" disabled={isLoading || !query.trim()}>
        {isLoading ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
        Search
      </Button>
    </form>
  );
}
