"use client";

import cytoscape from "cytoscape";
import COSEBilkent from "cytoscape-cose-bilkent";
import { Maximize, Minus, Plus } from "lucide-react";
import { useTheme } from "next-themes";
import { type ReactNode, useEffect, useRef } from "react";

import { Button } from "@/components/ui/button";
import { useGraph } from "@/context/GraphContext";

cytoscape.use(COSEBilkent);

const zoomButton = "grid size-[30px] place-items-center text-mute hover:bg-subtle hover:text-foreground";

/** The note graph canvas. `header` floats over its top edge. */
export function GraphView({ header, onNodeClick }: { header?: ReactNode; onNodeClick?: (nodeId: number) => void }) {
  const { graphData, filteredEdges, visibleNodes, selectedNodeId, setSelectedNodeId, isLoading, error, resetFilters } = useGraph();
  const { resolvedTheme } = useTheme();
  const containerRef = useRef<HTMLDivElement>(null);
  const cyRef = useRef<cytoscape.Core | null>(null);

  useEffect(() => {
    if (!containerRef.current || !graphData) return;
    const css = getComputedStyle(document.documentElement);
    const token = (name: string) => css.getPropertyValue(name).trim();
    const linked = new Set(filteredEdges.flatMap((edge) => [edge.source_note_id, edge.target_note_id]));
    const visible = new Set(visibleNodes.map((node) => node.id));

    const cy = cytoscape({
      container: containerRef.current,
      elements: [
        ...visibleNodes.map((node) => ({
          data: { id: String(node.id), label: node.title || "Untitled" },
          classes: [linked.has(node.id) ? "" : "unlinked", node.is_archived ? "archived" : ""].join(" "),
        })),
        ...filteredEdges
          .filter((edge) => visible.has(edge.source_note_id) && visible.has(edge.target_note_id))
          .map((edge) => ({
            data: { id: `e${edge.id}`, source: String(edge.source_note_id), target: String(edge.target_note_id) },
            classes: edge.link_type,
          })),
      ],
      style: [
        {
          selector: "node",
          style: {
            shape: "round-rectangle",
            width: "label",
            // padding applies on all sides: 4 + 2×12 gives the board's 28px pill
            height: 4,
            padding: "12px",
            "corner-radius": "14px",
            "background-color": token("--raised"),
            "border-width": 1,
            "border-color": token("--hairline-strong"),
            label: "data(label)",
            color: token("--ink"),
            "font-family": "Geist, system-ui, sans-serif",
            "font-size": 12.5,
            "font-weight": 500,
            "text-valign": "center",
            "text-halign": "center",
          },
        },
        { selector: "node.unlinked", style: { "border-style": "dashed", color: token("--mute") } },
        { selector: "node.archived", style: { opacity: 0.55 } },
        {
          selector: "node.selected",
          style: {
            "border-color": token("--sage"),
            "font-size": 13.5,
            height: 10,
            "corner-radius": "17px",
            "underlay-color": token("--sage"),
            "underlay-opacity": 0.14,
            "underlay-padding": 5,
            "underlay-shape": "round-rectangle",
          },
        },
        { selector: "edge", style: { width: 1.25, "line-color": token("--hairline-strong"), "curve-style": "bezier" } },
        { selector: "edge.parent, edge.child", style: { "line-style": "dashed" } },
        { selector: "edge.selected", style: { width: 1.75, "line-color": token("--sage") } },
      ],
      layout: { name: "cose-bilkent", animate: false, nodeRepulsion: 9000, idealEdgeLength: 120, padding: 48 } as cytoscape.LayoutOptions,
      wheelSensitivity: 0.2,
      minZoom: 0.2,
      maxZoom: 2,
    });
    cyRef.current = cy;
    // A fitted graph on a phone can shrink labels past reading; keep them legible and centred instead
    if (cy.zoom() < 0.75) {
      cy.zoom(0.75);
      cy.center();
    }
    cy.on("tap", "node", (event) => {
      const id = Number(event.target.id());
      setSelectedNodeId(id);
      onNodeClick?.(id);
    });
    cy.on("tap", (event) => {
      if (event.target === cy) setSelectedNodeId(null);
    });
    const observer = new ResizeObserver(() => cy.resize());
    observer.observe(containerRef.current);
    return () => {
      observer.disconnect();
      cy.destroy();
      cyRef.current = null;
    };
  }, [graphData, visibleNodes, filteredEdges, setSelectedNodeId, onNodeClick, resolvedTheme]);

  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    cy.elements().removeClass("selected");
    if (selectedNodeId === null) return;
    const node = cy.getElementById(String(selectedNodeId));
    node.addClass("selected");
    node.connectedEdges().addClass("selected");
    // Pan only when the note is off screen, e.g. after Find
    const box = node.boundingBox();
    const view = cy.extent();
    if (node.nonempty() && (box.x1 < view.x1 || box.x2 > view.x2 || box.y1 < view.y1 || box.y2 > view.y2)) {
      cy.animate({ center: { eles: node } }, { duration: 200 });
    }
  }, [selectedNodeId, graphData, visibleNodes, filteredEdges, resolvedTheme]);

  const zoom = (factor: number) => {
    const cy = cyRef.current;
    if (cy) cy.zoom({ level: cy.zoom() * factor, renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } });
  };

  const message =
    isLoading && !graphData
      ? null
      : error
        ? { title: "The graph could not be loaded", body: error }
        : graphData && graphData.nodes.length === 0
          ? { title: "No notes yet", body: "Notes appear here once you write some. [[Wikilinks]] between them become links." }
          : graphData && visibleNodes.length === 0
            ? { title: "Nothing matches these filters", body: null }
            : null;

  return (
    <section
      aria-label="Knowledge graph"
      className="relative min-h-0 min-w-0 overflow-hidden bg-background bg-[radial-gradient(var(--hairline)_1px,transparent_1px)] bg-[length:22px_22px]"
    >
      {header}
      {/* cytoscape sets its own container's position, so the box is sized by a wrapper */}
      <div className="absolute inset-0 top-16" aria-hidden="true">
        <div ref={containerRef} className="size-full" />
      </div>

      {isLoading && !graphData ? (
        <p aria-busy="true" className="absolute inset-0 grid place-items-center font-mono text-[11.5px] text-mute">
          Loading the graph…
        </p>
      ) : null}
      {message ? (
        <div role={error ? "alert" : undefined} className="absolute inset-0 top-16 flex flex-col items-center justify-center gap-1 px-6 text-center">
          <p className="font-medium">{message.title}</p>
          {message.body ? <p className="max-w-sm text-mute">{message.body}</p> : null}
          {graphData && graphData.nodes.length > 0 && visibleNodes.length === 0 ? (
            <Button variant="outline" size="sm" className="mt-2" onClick={resetFilters}>
              Reset filters
            </Button>
          ) : null}
        </div>
      ) : null}

      <div className="absolute bg-[var(--glass)] backdrop-blur-[14px] bottom-3 right-3 z-[2] flex flex-col overflow-hidden rounded-lg border border-border">
        <button type="button" className={zoomButton} aria-label="Zoom in" onClick={() => zoom(1.25)}>
          <Plus aria-hidden="true" className="size-3.5" strokeWidth={2} />
        </button>
        <button type="button" className={`${zoomButton} border-t border-border`} aria-label="Zoom out" onClick={() => zoom(0.8)}>
          <Minus aria-hidden="true" className="size-3.5" strokeWidth={2} />
        </button>
        <button type="button" className={`${zoomButton} border-t border-border`} aria-label="Fit to screen" onClick={() => cyRef.current?.fit(undefined, 48)}>
          <Maximize aria-hidden="true" className="size-3.5" strokeWidth={2} />
        </button>
      </div>
      <div className="absolute bg-[var(--glass)] backdrop-blur-[14px] bottom-3 left-3 z-[2] flex gap-3.5 rounded-lg border border-border px-2.5 py-1.5 font-mono text-[11.5px] text-mute max-sm:hidden">
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className="inline-block h-2.5 w-4 rounded-full border border-[var(--hairline-strong)] bg-raised" />
          note
        </span>
        <span>dashed = no links</span>
      </div>
    </section>
  );
}
