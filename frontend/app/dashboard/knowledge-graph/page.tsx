"use client";

import { Info, Link2, PanelLeft, PanelRight, RefreshCw, SlidersHorizontal } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import { GraphControls } from "@/components/features/knowledge-graph/GraphControls";
import { GraphView } from "@/components/features/knowledge-graph/GraphView";
import { PagePanel } from "@/components/layout/PagePanel";
import { Button } from "@/components/ui/button";
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { GraphProvider, useGraph } from "@/context/GraphContext";
import { createNoteLink, fetchFullGraph, fetchNoteGraph, rebuildGraphFromWikiLinks } from "@/lib/api/graph";
import { cn } from "@/lib/utils/cn";
import { relativeTime } from "@/lib/utils/dates";

const LINK_LABEL: Record<string, string> = { referenced: "wikilink", related: "related", parent: "parent", child: "child" };
const heading = "font-mono text-[11px] font-medium tracking-[0.02em] text-mute";

// Tailwind needs whole class names, so each pane combination is spelled out
const COLUMNS = {
  both: "min-[1200px]:grid-cols-[240px_minmax(0,1fr)_300px]",
  filters: "min-[1200px]:grid-cols-[240px_minmax(0,1fr)]",
  details: "min-[1200px]:grid-cols-[minmax(0,1fr)_300px]",
  none: "min-[1200px]:grid-cols-1",
};

/** Links, connections and the "connect to" form for the selected note. */
function NodeDetails({ onLinked }: { onLinked: () => void }) {
  const { graphData, selectedNodeId, setSelectedNodeId } = useGraph();
  const [target, setTarget] = useState("");
  const [isLinking, setIsLinking] = useState(false);
  const node = graphData?.nodes.find((item) => item.id === selectedNodeId) ?? null;

  if (!graphData || !node) {
    return <p className="px-4 py-3.5 text-mute">Select a note in the graph to see its links.</p>;
  }

  const edges = graphData.edges.filter((edge) => edge.source_note_id === node.id || edge.target_note_id === node.id);
  const outgoing = edges.filter((edge) => edge.source_note_id === node.id).length;
  const byId = new Map(graphData.nodes.map((item) => [item.id, item]));
  // One row per connected note, even when it links both ways
  const connected = new Map<number, Set<string>>();
  for (const edge of edges) {
    const otherId = edge.source_note_id === node.id ? edge.target_note_id : edge.source_note_id;
    connected.set(otherId, (connected.get(otherId) ?? new Set()).add(LINK_LABEL[edge.link_type]));
  }
  const linkedIds = new Set(connected.keys());
  const targets = graphData.nodes.filter((item) => item.id !== node.id && !linkedIds.has(item.id));

  const connect = async () => {
    setIsLinking(true);
    try {
      await createNoteLink(node.id, Number(target), "related");
      setTarget("");
      onLinked();
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "The notes could not be linked.");
    } finally {
      setIsLinking(false);
    }
  };

  return (
    <>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 border-b border-border px-4 py-3.5 [&_dd]:text-right">
        <dt className="text-mute">Type</dt>
        <dd>{["Note", node.is_pinned && "pinned", node.is_archived && "archived"].filter(Boolean).join(" · ")}</dd>
        <dt className="text-mute">Links</dt>
        <dd className="font-mono">
          {outgoing} out · {edges.length - outgoing} in
        </dd>
        <dt className="text-mute">Updated</dt>
        <dd className="font-mono">{relativeTime(node.updated_at)}</dd>
      </dl>

      <div className="flex flex-col gap-1 border-b border-border px-4 py-3.5">
        <h3 className={cn(heading, "mb-1")}>CONNECTED</h3>
        {connected.size === 0 ? <p className="text-mute">No links yet.</p> : null}
        {[...connected].map(([otherId, labels]) => (
          <button
            key={otherId}
            type="button"
            onClick={() => setSelectedNodeId(otherId)}
            className="-mx-1.5 flex h-7 items-center gap-2 rounded-md px-1.5 text-left hover:bg-subtle"
          >
            <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-sage" />
            <span className="flex-1 truncate">{byId.get(otherId)?.title || "Untitled"}</span>
            <span className="font-mono text-[11px] text-mute">{[...labels].join(" · ")}</span>
          </button>
        ))}
      </div>

      <form
        className="flex flex-col gap-2 px-4 py-3.5"
        onSubmit={(event) => {
          event.preventDefault();
          if (target && !isLinking) void connect();
        }}
      >
        <label htmlFor="graph-link-target" className={heading}>
          LINK TO ANOTHER NOTE
        </label>
        <div className="flex gap-2">
          <select
            id="graph-link-target"
            value={target}
            onChange={(event) => setTarget(event.target.value)}
            disabled={targets.length === 0}
            className="h-8 min-w-0 flex-1 rounded-md border border-input bg-field px-2 outline-none focus-visible:border-sage"
          >
            <option value="">{targets.length ? "Choose a note" : "Every note is linked"}</option>
            {targets.map((item) => (
              <option key={item.id} value={item.id}>
                {item.title || "Untitled"}
              </option>
            ))}
          </select>
          <Button type="submit" variant="outline" size="sm" disabled={!target || isLinking}>
            <Link2 aria-hidden="true" />
            Link
          </Button>
        </div>
      </form>
    </>
  );
}

function GraphPageContent() {
  const { setGraphData, setIsLoading, setError, setSelectedNodeId, graphData, selectedNodeId, visibleNodes, filteredEdges, isLoading } = useGraph();
  const [scope, setScope] = useState<"full" | "local">("full");
  const [reloadToken, setReloadToken] = useState(0);
  const [filtersOpen, setFiltersOpen] = useState(true);
  const [detailsOpen, setDetailsOpen] = useState(true);
  const [sheet, setSheet] = useState<"filters" | "details" | null>(null);
  const [find, setFind] = useState("");
  const focusId = scope === "local" ? selectedNodeId : null;

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setError(null);
    (async () => {
      try {
        await rebuildGraphFromWikiLinks();
        const data = focusId !== null ? await fetchNoteGraph(focusId) : await fetchFullGraph();
        if (!cancelled) setGraphData(data);
      } catch (caught) {
        if (!cancelled) setError(caught instanceof Error ? caught.message : "The graph could not be loaded.");
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [focusId, reloadToken, setError, setGraphData, setIsLoading]);

  const selected = graphData?.nodes.find((node) => node.id === selectedNodeId) ?? null;
  const openDetailsOnSmallScreens = useCallback(() => {
    if (!window.matchMedia("(min-width: 900px)").matches) setSheet("details");
  }, []);

  const findNode = () => {
    const query = find.trim().toLowerCase();
    if (!query) return;
    const match = visibleNodes.find((node) => node.title.toLowerCase().includes(query));
    if (!match) {
      toast.error("No note in the graph matches.");
      return;
    }
    setSelectedNodeId(match.id);
    openDetailsOnSmallScreens();
  };

  const detailsHeader = (
    <div className="flex h-12 shrink-0 items-center gap-2.5 border-b border-border px-4">
      {selected ? <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-sage" /> : null}
      <h2 className="flex-1 truncate text-[13.5px] font-semibold">{selected ? selected.title || "Untitled" : "Details"}</h2>
      {selected ? (
        <Link href={`/dashboard/notes?note=${selected.id}`} className="whitespace-nowrap font-mono text-[11.5px] text-sage hover:underline">
          Open →
        </Link>
      ) : null}
    </div>
  );

  const header = (
    <header className="absolute inset-x-3 top-3 z-[2] flex items-center gap-2">
      <div className="flex items-center gap-1 rounded-lg border border-border bg-[var(--glass)] p-1 backdrop-blur-[14px]">
        <Button
          variant="ghost"
          size="icon"
          className="hidden size-7 min-[1200px]:inline-flex"
          aria-label={filtersOpen ? "Hide filters" : "Show filters"}
          aria-expanded={filtersOpen}
          onClick={() => setFiltersOpen((open) => !open)}
        >
          <PanelLeft aria-hidden="true" strokeWidth={1.75} />
        </Button>
        <Button variant="ghost" size="icon" className="size-7 min-[1200px]:hidden" aria-label="Filters" onClick={() => setSheet("filters")}>
          <SlidersHorizontal aria-hidden="true" strokeWidth={1.75} />
        </Button>
        <h1 className="pl-0.5 pr-2 text-[13px] font-semibold">Graph</h1>
        <span className="pr-2 font-mono text-[11.5px] text-mute max-sm:hidden">
          {visibleNodes.length} {visibleNodes.length === 1 ? "note" : "notes"} · {filteredEdges.length} {filteredEdges.length === 1 ? "link" : "links"}
        </span>
      </div>
      <div className="flex-1" />
      <form
        role="search"
        className="flex min-w-0 items-center gap-1 rounded-lg border border-border bg-[var(--glass)] p-1 backdrop-blur-[14px]"
        onSubmit={(event) => {
          event.preventDefault();
          findNode();
        }}
      >
        <label htmlFor="graph-find" className="sr-only">
          Find a note
        </label>
        <input
          id="graph-find"
          type="search"
          value={find}
          onChange={(event) => setFind(event.target.value)}
          placeholder="Find a note"
          className="h-7 w-28 min-w-0 bg-transparent px-2 text-[13px] outline-none placeholder:text-mute sm:w-40"
        />
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-7"
          aria-label="Reload the graph"
          disabled={isLoading}
          onClick={() => setReloadToken((value) => value + 1)}
        >
          <RefreshCw aria-hidden="true" strokeWidth={1.75} />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="hidden size-7 min-[900px]:inline-flex"
          aria-label={detailsOpen ? "Hide note details" : "Show note details"}
          aria-expanded={detailsOpen}
          onClick={() => setDetailsOpen((open) => !open)}
        >
          <PanelRight aria-hidden="true" strokeWidth={1.75} />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-7 min-[900px]:hidden"
          aria-label="Note details"
          disabled={!selected}
          onClick={() => setSheet("details")}
        >
          <Info aria-hidden="true" strokeWidth={1.75} />
        </Button>
      </form>
    </header>
  );

  return (
    <PagePanel className="h-[calc(100dvh-6.5rem-env(safe-area-inset-bottom))] min-h-0 md:h-[calc(100dvh-1rem-2px)]">
      <div
        className={cn(
          "grid min-h-0 flex-1 grid-cols-1",
          detailsOpen && "min-[900px]:grid-cols-[minmax(0,1fr)_300px]",
          COLUMNS[filtersOpen && detailsOpen ? "both" : filtersOpen ? "filters" : detailsOpen ? "details" : "none"]
        )}
      >
        <GraphControls
          scope={scope}
          onScopeChange={setScope}
          canFocus={selectedNodeId !== null}
          className={cn("hidden", filtersOpen && "min-[1200px]:flex")}
        />
        <GraphView header={header} onNodeClick={openDetailsOnSmallScreens} />
        <aside aria-label="Note details" className={cn("hidden min-h-0 flex-col overflow-y-auto border-l border-border", detailsOpen && "min-[900px]:flex")}>
          {detailsHeader}
          <NodeDetails onLinked={() => setReloadToken((value) => value + 1)} />
        </aside>
      </div>

      <Drawer open={sheet !== null} onOpenChange={(open) => !open && setSheet(null)}>
        <DrawerContent>
          <DrawerHeader className="sr-only">
            <DrawerTitle>{sheet === "filters" ? "Filters" : "Note details"}</DrawerTitle>
            <DrawerDescription>{sheet === "filters" ? "Choose which links and notes the graph shows." : "Links for the selected note."}</DrawerDescription>
          </DrawerHeader>
          <div className="flex max-h-[70dvh] flex-col overflow-y-auto pb-4">
            {sheet === "filters" ? (
              <GraphControls scope={scope} onScopeChange={setScope} canFocus={selectedNodeId !== null} className="flex border-r-0" />
            ) : (
              <>
                {detailsHeader}
                <NodeDetails onLinked={() => setReloadToken((value) => value + 1)} />
              </>
            )}
          </div>
        </DrawerContent>
      </Drawer>
    </PagePanel>
  );
}

export default function KnowledgeGraphPage() {
  return (
    <GraphProvider>
      <GraphPageContent />
    </GraphProvider>
  );
}
