"use client";

import { KindDot } from "@/components/features/knowledge-graph/GraphView";
import { useGraph } from "@/context/GraphContext";
import type { Depth, NodeKind } from "@/lib/graphCanvas";
import { cn } from "@/lib/utils/cn";

const KINDS: { id: NodeKind; label: string }[] = [
  { id: "note", label: "Notes" },
  { id: "document", label: "Documents" },
  { id: "tag", label: "Tags" },
];
const DEPTHS: Depth[] = [1, 2, 3, "all"];

const legend = "px-1.5 pb-1.5 font-mono text-[11px] font-medium tracking-[0.02em] text-mute";
const row = "flex h-[30px] cursor-pointer items-center gap-2.5 rounded-md px-1.5 hover:bg-subtle";

/** Left pane of the graph: which kinds of node to show, and how far out from the selected one. */
export function GraphControls({ className }: { className?: string }) {
  const { filters, toggleKind, setFilters, graphData, selectedKey } = useGraph();
  const counts: Record<NodeKind, number> = {
    note: graphData?.nodes.length ?? 0,
    document: graphData?.documents?.length ?? 0,
    tag: graphData?.tags?.length ?? 0,
  };
  const depthIndex = DEPTHS.indexOf(filters.depth);

  return (
    <section aria-label="Graph filters" className={cn("min-h-0 flex-col gap-[18px] overflow-y-auto border-r border-border pb-4", className)}>
      <div className="flex h-12 shrink-0 items-center border-b border-border px-4">
        <h2 className="text-[13.5px] font-semibold">Filters</h2>
      </div>

      <fieldset className="flex flex-col gap-0.5 px-2.5">
        <legend className={legend}>SHOW</legend>
        {KINDS.map((kind) => (
          <label key={kind.id} className={row}>
            <input type="checkbox" className="accent-[var(--sage)]" checked={filters.kinds.has(kind.id)} onChange={() => toggleKind(kind.id)} />
            <KindDot kind={kind.id} />
            <span className="flex-1">{kind.label}</span>
            <span className="font-mono text-[11px] text-mute">{counts[kind.id]}</span>
          </label>
        ))}
        <label className={row}>
          <input type="checkbox" className="accent-[var(--sage)]" checked={filters.unlinkedOnly} onChange={(event) => setFilters({ unlinkedOnly: event.target.checked })} />
          <span className="flex-1">Unlinked only</span>
        </label>
        <label className={row}>
          <input type="checkbox" className="accent-[var(--sage)]" checked={filters.showArchived} onChange={(event) => setFilters({ showArchived: event.target.checked })} />
          <span className="flex-1">Archived notes</span>
        </label>
      </fieldset>

      <div className="flex flex-col gap-1.5 px-4">
        <label htmlFor="graph-depth" className={cn(legend, "px-0")}>
          DEPTH FROM SELECTED
        </label>
        <input
          id="graph-depth"
          type="range"
          min={0}
          max={DEPTHS.length - 1}
          step={1}
          value={depthIndex}
          aria-valuetext={filters.depth === "all" ? "All" : `${filters.depth} ${filters.depth === 1 ? "hop" : "hops"}`}
          onChange={(event) => setFilters({ depth: DEPTHS[Number(event.target.value)] })}
          className="accent-[var(--sage)]"
        />
        <div aria-hidden="true" className="flex justify-between font-mono text-[11px] text-mute">
          {DEPTHS.map((depth) => (
            <span key={depth} className={cn(depth === filters.depth && "text-foreground")}>
              {depth}
            </span>
          ))}
        </div>
        {filters.depth !== "all" && !selectedKey ? <p className="text-[12px] text-mute">Select a node to focus on it.</p> : null}
      </div>

      <div className="flex-1" />
      <p className="px-4 font-mono text-[11.5px] leading-[17px] text-mute">Links come from [[wikilinks]] in your notes and the links you add here.</p>
    </section>
  );
}
