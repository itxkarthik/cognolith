"use client";

import { useGraph } from "@/context/GraphContext";
import { cn } from "@/lib/utils/cn";

const LINK_TYPES = [
  { id: "related", label: "Related" },
  { id: "referenced", label: "Wikilinks" },
  { id: "parent", label: "Parent" },
  { id: "child", label: "Child" },
] as const;

const legend = "px-1.5 pb-1.5 font-mono text-[11px] font-medium tracking-[0.02em] text-mute";
const row = "flex h-[30px] cursor-pointer items-center gap-2.5 rounded-md px-1.5 hover:bg-subtle";

/** Left pane of the graph: which links and notes to show, and how far out from the selected note. */
export function GraphControls({
  scope,
  onScopeChange,
  canFocus,
  className,
}: {
  scope: "full" | "local";
  onScopeChange: (scope: "full" | "local") => void;
  canFocus: boolean;
  className?: string;
}) {
  const { filters, toggleLinkTypeFilter, setFilters, graphData } = useGraph();
  const count = (type: string) => graphData?.edges.filter((edge) => edge.link_type === type).length ?? 0;

  return (
    <section aria-label="Graph filters" className={cn("min-h-0 flex-col gap-[18px] overflow-y-auto border-r border-border pb-4", className)}>
      <div className="flex h-12 shrink-0 items-center border-b border-border px-4">
        <h2 className="text-[13.5px] font-semibold">Filters</h2>
      </div>

      <fieldset className="flex flex-col gap-0.5 px-2.5">
        <legend className={legend}>SHOW</legend>
        {LINK_TYPES.map((type) => (
          <label key={type.id} className={row}>
            <input type="checkbox" className="accent-[var(--sage)]" checked={filters.linkTypes.has(type.id)} onChange={() => toggleLinkTypeFilter(type.id)} />
            <span className="flex-1">{type.label}</span>
            <span className="font-mono text-[11px] text-mute">{count(type.id)}</span>
          </label>
        ))}
        <label className={row}>
          <input type="checkbox" className="accent-[var(--sage)]" checked={filters.unlinkedOnly} onChange={(event) => setFilters({ unlinkedOnly: event.target.checked })} />
          <span className="flex-1">Unlinked notes only</span>
        </label>
        <label className={row}>
          <input type="checkbox" className="accent-[var(--sage)]" checked={filters.showArchived} onChange={(event) => setFilters({ showArchived: event.target.checked })} />
          <span className="flex-1">Archived notes</span>
        </label>
      </fieldset>

      <fieldset className="flex flex-col gap-1.5 px-4">
        <legend className={cn(legend, "px-0")}>SCOPE</legend>
        <div role="radiogroup" aria-label="Scope" className="grid grid-cols-2 rounded-md border border-border p-0.5">
          {(["full", "local"] as const).map((value) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={scope === value}
              disabled={value === "local" && !canFocus}
              onClick={() => onScopeChange(value)}
              className={cn("h-7 rounded-[5px] text-mute disabled:opacity-50", scope === value && "bg-subtle font-medium text-foreground")}
            >
              {value === "full" ? "Everything" : "Selected + links"}
            </button>
          ))}
        </div>
      </fieldset>

      <div className="flex-1" />
      <p className="px-4 font-mono text-[11.5px] leading-[17px] text-mute">Links come from [[wikilinks]] in your notes and the links you add here.</p>
    </section>
  );
}
