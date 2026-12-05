"use client";

import cytoscape from "cytoscape";
import COSEBilkent from "cytoscape-cose-bilkent";
import { Maximize, Minus, Plus } from "lucide-react";
import { useTheme } from "next-themes";
import { type ReactNode, useEffect, useRef } from "react";

import { Button } from "@/components/ui/button";
import { useGraph } from "@/context/GraphContext";
import type { NodeKind } from "@/lib/graphCanvas";

cytoscape.use(COSEBilkent);

const zoomButton = "grid size-[30px] place-items-center text-mute hover:bg-subtle hover:text-foreground";

/** The kind's dot as an SVG image: filled for notes and documents, a ring for tags. */
function dot(color: string, ring: boolean): string {
  const shape = ring
    ? `<circle cx="4" cy="4" r="3.1" fill="none" stroke="${color}" stroke-width="1.5"/>`
    : `<circle cx="4" cy="4" r="4" fill="${color}"/>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8">${shape}</svg>`)}`;
}

// Room for the kind's dot to the left of the label
const DOT_ROOM = 14;

/** The legend's dot, matching the canvas. */
export function KindDot({ kind }: { kind: NodeKind }) {
  return (
    <span
      aria-hidden="true"
      className={
        kind === "tag"
          ? "inline-block size-2 shrink-0 rounded-full border-[1.5px] border-mute"
          : `inline-block size-2 shrink-0 rounded-full ${kind === "note" ? "bg-sage" : "bg-warn"}`
      }
    />
  );
}

/**
 * Fits the graph to the canvas and centres it, keeping labels readable on phones and few nodes from looming.
 * The phone check is the screen, not the canvas: side panels make a desktop canvas narrow too.
 */
function fitGraph(cy: cytoscape.Core) {
  cy.fit(undefined, 48);
  if (cy.zoom() < 0.75 && window.matchMedia("(max-width: 767px)").matches) {
    cy.zoom(0.75);
    cy.center();
  } else if (cy.zoom() > 1.25) {
    cy.zoom(1.25);
    cy.center();
  }
}

/** The note graph canvas. `header` floats over its top edge. */
export function GraphView({ header, onNodeClick }: { header?: ReactNode; onNodeClick?: (key: string) => void }) {
  const { graphData, canvas, selectedKey, setSelectedKey, isLoading, error, resetFilters } = useGraph();
  const { resolvedTheme } = useTheme();
  const containerRef = useRef<HTMLDivElement>(null);
  const cyRef = useRef<cytoscape.Core | null>(null);

  useEffect(() => {
    if (!containerRef.current || !graphData) return;
    const css = getComputedStyle(document.documentElement);
    // cytoscape rejects #rrggbbaa, so a token with alpha becomes rgba()
    const token = (name: string) => {
      const value = css.getPropertyValue(name).trim();
      const hex = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(value);
      if (!hex) return value;
      const [r, g, b, a] = hex.slice(1).map((pair) => parseInt(pair, 16));
      return `rgba(${r}, ${g}, ${b}, ${(a / 255).toFixed(3)})`;
    };
    // Sized at the selected font size so the pill still fits when a node is selected
    const ruler = document.createElement("canvas").getContext("2d");
    if (ruler) ruler.font = "500 13.5px Geist, system-ui, sans-serif";
    const width = (label: string) => Math.ceil(ruler?.measureText(label).width ?? label.length * 7) + DOT_ROOM;

    const cy = cytoscape({
      container: containerRef.current,
      elements: [
        ...canvas.nodes.map((node) => ({
          data: { id: node.key, label: node.label, width: width(node.label) },
          classes: [node.kind, node.linked ? "" : "unlinked", node.archived ? "archived" : ""].join(" "),
        })),
        ...canvas.edges.map((edge) => ({
          data: { id: edge.key, source: edge.source, target: edge.target },
          classes: edge.kind,
        })),
      ],
      style: [
        {
          selector: "node",
          style: {
            shape: "round-rectangle",
            width: "data(width)",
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
            "text-margin-x": DOT_ROOM / 2,
            "background-width": "8px",
            "background-height": "8px",
            "background-position-x": "12px",
            "background-position-y": "50%",
            "background-clip": "none",
          },
        },
        { selector: "node.note", style: { "background-image": dot(token("--sage"), false) } },
        { selector: "node.document", style: { "background-image": dot(token("--warn"), false) } },
        { selector: "node.tag", style: { "background-image": dot(token("--mute"), true), color: token("--mute") } },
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
      // Strong gravity keeps unlinked notes near the rest; spread out, the fit shrinks every label to unreadable
      layout: {
        name: "cose-bilkent",
        animate: false,
        nodeRepulsion: 6000,
        idealEdgeLength: 100,
        gravity: 2.5,
        gravityRange: 1,
        nodeDimensionsIncludeLabels: true,
        padding: 48,
      } as cytoscape.LayoutOptions,
      wheelSensitivity: 0.2,
      minZoom: 0.2,
      maxZoom: 2,
    });
    cyRef.current = cy;
    fitGraph(cy);
    cy.on("tap", "node", (event) => {
      const key: string = event.target.id();
      setSelectedKey(key);
      onNodeClick?.(key);
    });
    cy.on("tap", (event) => {
      if (event.target === cy) setSelectedKey(null);
    });
    // The panels around the canvas settle after the first fit, so re-fit on resize until the reader pans or zooms
    const container = containerRef.current;
    let touched = false;
    const touch = () => {
      touched = true;
    };
    container.addEventListener("pointerdown", touch);
    container.addEventListener("wheel", touch, { passive: true });
    const observer = new ResizeObserver(() => {
      cy.resize();
      if (!touched) fitGraph(cy);
    });
    observer.observe(container);
    return () => {
      observer.disconnect();
      container.removeEventListener("pointerdown", touch);
      container.removeEventListener("wheel", touch);
      cy.destroy();
      cyRef.current = null;
    };
  }, [graphData, canvas, setSelectedKey, onNodeClick, resolvedTheme]);

  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    cy.elements().removeClass("selected");
    if (selectedKey === null) return;
    const node = cy.getElementById(selectedKey);
    node.addClass("selected");
    node.connectedEdges().addClass("selected");
    // Pan only when the note is off screen, e.g. after Find
    const box = node.boundingBox();
    const view = cy.extent();
    if (node.nonempty() && (box.x1 < view.x1 || box.x2 > view.x2 || box.y1 < view.y1 || box.y2 > view.y2)) {
      cy.animate({ center: { eles: node } }, { duration: 200 });
    }
  }, [selectedKey, canvas, resolvedTheme]);

  const zoom = (factor: number) => {
    const cy = cyRef.current;
    if (cy) cy.zoom({ level: cy.zoom() * factor, renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } });
  };

  const message =
    isLoading && !graphData
      ? null
      : error
        ? { title: "The graph could not be loaded", body: error }
        : graphData && graphData.nodes.length === 0 && !graphData.documents?.length
          ? { title: "No notes yet", body: "Notes appear here once you write some. [[Wikilinks]] between them become links." }
          : graphData && canvas.nodes.length === 0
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
          {graphData && canvas.nodes.length === 0 && message?.title === "Nothing matches these filters" ? (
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
        <button type="button" className={`${zoomButton} border-t border-border`} aria-label="Fit to screen" onClick={() => cyRef.current && fitGraph(cyRef.current)}>
          <Maximize aria-hidden="true" className="size-3.5" strokeWidth={2} />
        </button>
      </div>
      <div className="absolute bg-[var(--glass)] backdrop-blur-[14px] bottom-3 left-3 z-[2] flex gap-3.5 rounded-lg border border-border px-2.5 py-1.5 font-mono text-[11.5px] text-mute max-sm:hidden">
        {(["note", "document", "tag"] as const).map((kind) => (
          <span key={kind} className="inline-flex items-center gap-1.5">
            <KindDot kind={kind} />
            {kind}
          </span>
        ))}
        <span>dashed = no links</span>
      </div>
    </section>
  );
}
