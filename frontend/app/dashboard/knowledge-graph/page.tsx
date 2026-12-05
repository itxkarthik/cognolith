"use client";

import { Info, Link2, PanelLeft, PanelRight, Plus, RefreshCw, SlidersHorizontal } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { GraphControls } from "@/components/features/knowledge-graph/GraphControls";
import { GraphView, KindDot } from "@/components/features/knowledge-graph/GraphView";
import { PagePanel } from "@/components/layout/PagePanel";
import { Button } from "@/components/ui/button";
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { type GraphFilters, GraphProvider, useGraph } from "@/context/GraphContext";
import { createNoteLink, fetchFullGraph, fetchLinkSuggestions, type LinkSuggestion, rebuildGraphFromWikiLinks } from "@/lib/api/graph";
import { buildCanvas, type EdgeKind, type NodeKind, nodeKey } from "@/lib/graphCanvas";

type Canvas = ReturnType<typeof buildCanvas>;
import { cn } from "@/lib/utils/cn";
import { relativeTime } from "@/lib/utils/dates";

const LINK_LABEL: Record<EdgeKind, string> = {
  referenced: "wikilink",
  related: "related",
  parent: "parent",
  child: "child",
  mention: "mention",
  tag: "tag",
};
const heading = "font-mono text-[11px] font-medium tracking-[0.02em] text-mute";
const ALL: GraphFilters = {
  kinds: new Set<NodeKind>(["note", "document", "tag"]),
  linkTypes: new Set(["related", "referenced", "parent", "child"]),
  unlinkedOnly: false,
  showArchived: true,
  depth: "all",
};

// Tailwind needs whole class names, so each pane combination is spelled out
const COLUMNS = {
  both: "min-[1200px]:grid-cols-[240px_minmax(0,1fr)_300px]",
  filters: "min-[1200px]:grid-cols-[240px_minmax(0,1fr)]",
  details: "min-[1200px]:grid-cols-[minmax(0,1fr)_300px]",
  none: "min-[1200px]:grid-cols-1",
};

/** Notes that mention the selected note's title, each with a button that links it. Keyed by note, so it starts fresh per note. */
function SuggestedLinks({ noteId, title, onLinked }: { noteId: number; title: string; onLinked: () => void }) {
  const [suggestions, setSuggestions] = useState<LinkSuggestion[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [linking, setLinking] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchLinkSuggestions(noteId)
      .then((found) => !cancelled && setSuggestions(found))
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
  }, [noteId]);

  const link = async (sourceId: number) => {
    setLinking(sourceId);
    try {
      await createNoteLink(sourceId, noteId, "related");
      setSuggestions((current) => current?.filter((suggestion) => suggestion.id !== sourceId) ?? null);
      onLinked();
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "The notes could not be linked.");
    } finally {
      setLinking(null);
    }
  };

  if (failed) return <p className="text-mute">Suggestions could not be loaded.</p>;
  if (suggestions === null) return <p className="text-mute">Looking for mentions…</p>;
  if (suggestions.length === 0) return <p className="text-mute">No unlinked mentions.</p>;
  return suggestions.map((suggestion) => (
    <div key={suggestion.id} className="flex items-start gap-2">
      <p className="flex-1 leading-5">
        <span className="font-medium">{suggestion.title || "Untitled"}</span> <span className="text-mute">mentions &ldquo;{title}&rdquo;</span>
      </p>
      <Button
        variant="outline"
        size="icon"
        className="size-6"
        aria-label={`Link ${suggestion.title || "Untitled"}`}
        disabled={linking !== null}
        onClick={() => void link(suggestion.id)}
      >
        <Plus aria-hidden="true" />
      </Button>
    </div>
  ));
}

/** Type, connections and link actions for the selected note, document or tag. */
function NodeDetails({ full, onLinked }: { full: Canvas | null; onLinked: () => void }) {
  const { graphData, selectedKey, setSelectedKey } = useGraph();
  const [target, setTarget] = useState("");
  const [isLinking, setIsLinking] = useState(false);
  const node = full?.nodes.find((item) => item.key === selectedKey) ?? null;

  if (!graphData || !full || !node) {
    return <p className="px-4 py-3.5 text-mute">Select a node in the graph to see its links.</p>;
  }

  const byKey = new Map(full.nodes.map((item) => [item.key, item]));
  const edges = full.edges.filter((edge) => edge.source === node.key || edge.target === node.key);
  const outgoing = edges.filter((edge) => edge.source === node.key && edge.kind !== "mention" && edge.kind !== "tag").length;
  const noteLinks = edges.filter((edge) => edge.kind !== "mention" && edge.kind !== "tag").length;
  // One row per connected node, even when it links both ways
  const connected = new Map<string, Set<string>>();
  for (const edge of edges) {
    const other = edge.source === node.key ? edge.target : edge.source;
    connected.set(other, (connected.get(other) ?? new Set()).add(LINK_LABEL[edge.kind]));
  }
  const note = node.kind === "note" ? graphData.nodes.find((item) => item.id === node.id) : undefined;
  const document = node.kind === "document" ? graphData.documents?.find((item) => item.id === node.id) : undefined;
  const targets = graphData.nodes.filter((item) => item.id !== node.id && !connected.has(nodeKey("note", item.id)));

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
        <dd>
          {note
            ? ["Note", note.is_pinned && "pinned", note.is_archived && "archived"].filter(Boolean).join(" · ")
            : document
              ? `Document · ${document.file_type}`
              : `Tag · ${connected.size} ${connected.size === 1 ? "note" : "notes"}`}
        </dd>
        {note ? (
          <>
            <dt className="text-mute">Links</dt>
            <dd className="font-mono">
              {outgoing} out · {noteLinks - outgoing} in
            </dd>
            <dt className="text-mute">Updated</dt>
            <dd className="font-mono">{relativeTime(note.updated_at)}</dd>
          </>
        ) : null}
      </dl>

      <div className="flex flex-col gap-1 border-b border-border px-4 py-3.5">
        <h3 className={cn(heading, "mb-1")}>CONNECTED</h3>
        {connected.size === 0 ? <p className="text-mute">No links yet.</p> : null}
        {[...connected].map(([otherKey, labels]) => {
          const other = byKey.get(otherKey);
          return (
            <button
              key={otherKey}
              type="button"
              onClick={() => setSelectedKey(otherKey)}
              className="-mx-1.5 flex h-7 items-center gap-2 rounded-md px-1.5 text-left hover:bg-subtle"
            >
              <KindDot kind={other?.kind ?? "note"} />
              <span className="flex-1 truncate">{other?.label ?? "Untitled"}</span>
              <span className="font-mono text-[11px] text-mute">{[...labels].join(" · ")}</span>
            </button>
          );
        })}
      </div>

      {note ? (
        <>
          <div className="flex flex-col gap-2 border-b border-border px-4 py-3.5">
            <h3 className={heading}>SUGGESTED LINK</h3>
            <SuggestedLinks key={note.id} noteId={note.id} title={note.title || "Untitled"} onLinked={onLinked} />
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
      ) : null}
    </>
  );
}

function GraphPageContent() {
  const { graphData, setGraphData, setIsLoading, setError, setSelectedKey, selectedKey, canvas, isLoading } = useGraph();
  // Every node and edge regardless of filters, so details cover a node the filters hide
  const full = useMemo(() => (graphData ? buildCanvas(graphData, ALL, null) : null), [graphData]);
  const [reloadToken, setReloadToken] = useState(0);
  const [filtersOpen, setFiltersOpen] = useState(true);
  const [detailsOpen, setDetailsOpen] = useState(true);
  const [sheet, setSheet] = useState<"filters" | "details" | null>(null);
  const [find, setFind] = useState("");

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setError(null);
    (async () => {
      try {
        await rebuildGraphFromWikiLinks();
        const data = await fetchFullGraph();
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
  }, [reloadToken, setError, setGraphData, setIsLoading]);

  const selected = full?.nodes.find((node) => node.key === selectedKey) ?? null;
  const openDetailsOnSmallScreens = useCallback(() => {
    if (!window.matchMedia("(min-width: 900px)").matches) setSheet("details");
  }, []);

  const findNode = () => {
    const query = find.trim().toLowerCase();
    if (!query) return;
    const match = canvas.nodes.find((node) => node.label.toLowerCase().includes(query));
    if (!match) {
      toast.error("Nothing in the graph matches.");
      return;
    }
    setSelectedKey(match.key);
    openDetailsOnSmallScreens();
  };

  const detailsHeader = (
    <div className="flex h-12 shrink-0 items-center gap-2.5 border-b border-border px-4">
      {selected ? <KindDot kind={selected.kind} /> : null}
      <h2 className="flex-1 truncate text-[13.5px] font-semibold">{selected ? selected.label : "Details"}</h2>
      {selected && selected.kind !== "tag" ? (
        <Link
          href={selected.kind === "note" ? `/dashboard/notes?note=${selected.id}` : "/dashboard/documents"}
          className="whitespace-nowrap font-mono text-[11.5px] text-sage hover:underline"
        >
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
          {canvas.nodes.length} {canvas.nodes.length === 1 ? "node" : "nodes"} · {canvas.edges.length} {canvas.edges.length === 1 ? "link" : "links"}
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
          Find a note, document or tag
        </label>
        <input
          id="graph-find"
          type="search"
          value={find}
          onChange={(event) => setFind(event.target.value)}
          placeholder="Find"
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
          aria-label={detailsOpen ? "Hide details" : "Show details"}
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
          aria-label="Details"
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
        <GraphControls className={cn("hidden", filtersOpen && "min-[1200px]:flex")} />
        <GraphView header={header} onNodeClick={openDetailsOnSmallScreens} />
        <aside aria-label="Details" className={cn("hidden min-h-0 flex-col overflow-y-auto border-l border-border", detailsOpen && "min-[900px]:flex")}>
          {detailsHeader}
          <NodeDetails full={full} onLinked={() => setReloadToken((value) => value + 1)} />
        </aside>
      </div>

      <Drawer open={sheet !== null} onOpenChange={(open) => !open && setSheet(null)}>
        <DrawerContent>
          <DrawerHeader className="sr-only">
            <DrawerTitle>{sheet === "filters" ? "Filters" : "Details"}</DrawerTitle>
            <DrawerDescription>{sheet === "filters" ? "Choose what the graph shows." : "Links for the selected node."}</DrawerDescription>
          </DrawerHeader>
          <div className="flex max-h-[70dvh] flex-col overflow-y-auto pb-4">
            {sheet === "filters" ? (
              <GraphControls className="flex border-r-0" />
            ) : (
              <>
                {detailsHeader}
                <NodeDetails full={full} onLinked={() => setReloadToken((value) => value + 1)} />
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
