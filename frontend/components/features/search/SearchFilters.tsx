"use client";

import type { SearchEntityType } from "@/lib/api/search";
import { cn } from "@/lib/utils/cn";

interface SearchFiltersProps {
  selectedTypes: SearchEntityType[];
  onToggleType: (type: SearchEntityType) => void;
}

const SEARCH_TYPES: Array<{ id: SearchEntityType; label: string }> = [
  { id: "note", label: "Notes" },
  { id: "document", label: "Documents" },
  { id: "chat", label: "Chats" },
];

export function SearchFilters({ selectedTypes, onToggleType }: SearchFiltersProps) {
  return (
    <div role="group" aria-label="Search in" className="flex flex-wrap gap-1">
      {SEARCH_TYPES.map((type) => {
        const isSelected = selectedTypes.includes(type.id);
        return (
          <button
            key={type.id}
            type="button"
            aria-pressed={isSelected}
            onClick={() => onToggleType(type.id)}
            className={cn(
              "inline-flex h-7 items-center rounded-md px-2.5 text-[12.5px] font-medium text-mute hover:bg-subtle hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sage/40",
              isSelected && "bg-subtle text-foreground"
            )}
          >
            {type.label}
          </button>
        );
      })}
    </div>
  );
}
