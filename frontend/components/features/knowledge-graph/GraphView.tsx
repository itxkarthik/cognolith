"use client";

import "@xyflow/react/dist/base.css";

import {
  Background,
  BackgroundVariant,
  BaseEdge,
  type Edge,
  type EdgeProps,
  getStraightPath,
  Handle,
  type Node,
  type NodeProps,
  Panel,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useNodesInitialized,
  useNodesState,
  useReactFlow,
} from "@xyflow/react";
import { Maximize, Minus, Plus } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef } from "react";

import { Button } from "@/components/ui/button";
import { useGraph } from "@/context/GraphContext";
import type { CanvasNode, EdgeKind, NodeKind } from "@/lib/graphCanvas";
import { layoutGraph } from "@/lib/graphLayout";
import { cn } from "@/lib/utils";

const zoomButton = "grid size-[30px] place-items-center text-mute hover:bg-subtle hover:text-foreground";

/** The kind's dot: filled for notes and documents, a ring for tags. Shared by the canvas, legend and panels. */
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

// A mapped copy of CanvasNode: React Flow's node data must be an indexable type, which an interface isn't
type PillData = { [K in keyof CanvasNode]: CanvasNode[K] } & { selected: boolean; faded: boolean };
type PillNode = Node<PillData, "pill">;
type LinkEdge = Edge<{ kind: EdgeKind; lit: boolean; faded: boolean }, "link">;

// Edges join pill centres, so both handles sit invisibly in the middle
const centreHandle = "!left-1/2 !top-1/2 !size-px !min-h-0 !min-w-0 !-translate-x-1/2 !-translate-y-1/2 !border-0 !opacity-0";

/** A node as the design draws it: a pill with the kind's dot, grown and haloed when selected. */
function Pill({ data }: NodeProps<PillNode>) {
  return (
    <div className={cn("relative transition-opacity duration-200", data.faded && "opacity-35", data.archived && "opacity-55")}>
      {data.selected ? (
        <span aria-hidden="true" className="pointer-events-none absolute left-1/2 top-1/2 size-[140px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[radial-gradient(var(--sage-soft),transparent_70%)]" />
      ) : null}
      <div
        className={cn(
          "relative inline-flex cursor-pointer items-center gap-[7px] whitespace-nowrap rounded-full border bg-raised font-medium transition-[box-shadow,border-color,transform] duration-150 hover:-translate-y-px hover:border-sage hover:shadow-[0_6px_16px_-8px_rgb(0_0_0/0.35)]",
          data.selected
            ? "h-[34px] border-sage pl-2.5 pr-3.5 text-[13.5px] shadow-[0_0_0_4px_var(--sage-soft)]"
            : "h-7 border-[var(--hairline-strong)] pl-2 pr-2.5 text-[12.5px]",
          !data.linked && "border-dashed",
          (data.kind === "tag" || !data.linked) && !data.selected && "text-mute"
        )}
      >
        <KindDot kind={data.kind} />
        <span className="max-w-[200px] truncate">{data.label}</span>
      </div>
      <Handle type="target" position={Position.Top} isConnectable={false} className={centreHandle} />
      <Handle type="source" position={Position.Bottom} isConnectable={false} className={centreHandle} />
    </div>
  );
}

/** A straight link; the selected node's links turn the accent colour, parent and child links are dashed. */
function Link({ sourceX, sourceY, targetX, targetY, data }: EdgeProps<LinkEdge>) {
  const [path] = getStraightPath({ sourceX, sourceY, targetX, targetY });
  return (
    <BaseEdge
      path={path}
      style={{
        stroke: data?.lit ? "var(--sage)" : "var(--hairline-strong)",
        strokeWidth: data?.lit ? 1.75 : 1.25,
        strokeDasharray: data?.kind === "parent" || data?.kind === "child" ? "4 4" : undefined,
        opacity: data?.faded ? 0.35 : 1,
        transition: "opacity 200ms, stroke 200ms",
      }}
    />
  );
}

const nodeTypes = { pill: Pill };
const edgeTypes = { link: Link };

/**
 * Fits the graph to the canvas, keeping labels readable on phones and a few nodes at the design's size.
 * The phone check is the screen, not the canvas: side panels make a desktop canvas narrow too.
 */
const fitOptions = () => ({
  padding: 0.15,
  maxZoom: 1,
  minZoom: window.matchMedia("(max-width: 767px)").matches ? 0.75 : 0.2,
});

/** The note graph canvas. `header` floats over its top edge. */
export function GraphView(props: { header?: ReactNode; onNodeClick?: (key: string) => void }) {
  return (
    <ReactFlowProvider>
      <GraphCanvas {...props} />
    </ReactFlowProvider>
  );
}

function GraphCanvas({ header, onNodeClick }: { header?: ReactNode; onNodeClick?: (key: string) => void }) {
  const { graphData, canvas, selectedKey, setSelectedKey, isLoading, error, resetFilters } = useGraph();
  const flow = useReactFlow<PillNode, LinkEdge>();
  const wrapperRef = useRef<HTMLDivElement>(null);
  const touchedRef = useRef(false);

  // Laid out once per graph and filter change; selection only restyles
  const positions = useMemo(() => layoutGraph(canvas.nodes, canvas.edges), [canvas]);
  const neighbours = useMemo(() => {
    if (selectedKey === null) return null;
    const near = new Set([selectedKey]);
    for (const edge of canvas.edges) {
      if (edge.source === selectedKey) near.add(edge.target);
      if (edge.target === selectedKey) near.add(edge.source);
    }
    return near;
  }, [canvas.edges, selectedKey]);

  const [nodes, setNodes, onNodesChange] = useNodesState<PillNode>([]);
  useEffect(() => {
    // Keep where the reader dragged a node; only new nodes take the layout's place
    setNodes((current) => {
      const placed = new Map(current.map((node) => [node.id, node.position]));
      return canvas.nodes.map((node) => ({
        id: node.key,
        type: "pill",
        position: placed.get(node.key) ?? positions.get(node.key) ?? { x: 0, y: 0 },
        data: { ...node, selected: node.key === selectedKey, faded: neighbours !== null && !neighbours.has(node.key) },
        ariaLabel: `${node.kind} ${node.label}`,
        zIndex: node.key === selectedKey ? 1 : 0,
      }));
    });
  }, [canvas.nodes, neighbours, positions, selectedKey, setNodes]);

  const edges = useMemo<LinkEdge[]>(
    () =>
      canvas.edges.map((edge) => {
        const lit = selectedKey !== null && (edge.source === selectedKey || edge.target === selectedKey);
        return { id: edge.key, source: edge.source, target: edge.target, type: "link", data: { kind: edge.kind, lit, faded: selectedKey !== null && !lit } };
      }),
    [canvas.edges, selectedKey]
  );

  // A new graph or filter re-fits; the panels around the canvas settle late, so resizes re-fit until the reader moves the view
  // Fit only once the pills are measured: before that React Flow doesn't know their size and crowds the edges
  const measured = useNodesInitialized();
  useEffect(() => {
    touchedRef.current = false;
  }, [canvas]);
  useEffect(() => {
    if (measured && !touchedRef.current) void flow.fitView(fitOptions());
  }, [canvas, flow, measured]);
  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    const observer = new ResizeObserver(() => {
      if (!touchedRef.current) void flow.fitView(fitOptions());
    });
    observer.observe(wrapper);
    return () => observer.disconnect();
  }, [flow]);

  // Find selects a node that may be off screen: bring it into view
  useEffect(() => {
    const wrapper = wrapperRef.current;
    const node = selectedKey ? flow.getNode(selectedKey) : undefined;
    if (!wrapper || !node) return;
    const at = flow.flowToScreenPosition(node.position);
    const box = wrapper.getBoundingClientRect();
    if (at.x < box.left || at.x > box.right || at.y < box.top || at.y > box.bottom) {
      void flow.setCenter(node.position.x, node.position.y, { zoom: flow.getZoom(), duration: 200 });
    }
  }, [flow, selectedKey]);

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
      className="relative min-h-0 min-w-0 overflow-hidden bg-background"
    >
      {header}
      <div ref={wrapperRef} className="absolute inset-0 top-16">
        <ReactFlow<PillNode, LinkEdge>
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodesChange={onNodesChange}
          nodeOrigin={[0.5, 0.5]}
          nodesConnectable={false}
          elementsSelectable={false}
          minZoom={0.2}
          maxZoom={2}
          onNodeClick={(_, node) => {
            setSelectedKey(node.id);
            onNodeClick?.(node.id);
          }}
          onPaneClick={() => setSelectedKey(null)}
          onMoveStart={(event) => {
            if (event) touchedRef.current = true;
          }}
          onNodeDragStart={() => {
            touchedRef.current = true;
          }}
          // React Flow's credit stays, as its authors ask; top right keeps it clear of the legend and zoom controls
          attributionPosition="top-right"
          className="!bg-transparent"
        >
          <Background variant={BackgroundVariant.Dots} gap={22} size={1} color="var(--hairline)" />
          <Panel position="bottom-right" className="!m-3">
            <div className="flex flex-col overflow-hidden rounded-lg border border-border bg-[var(--glass)] backdrop-blur-[14px]">
              <button type="button" className={zoomButton} aria-label="Zoom in" onClick={() => void flow.zoomIn({ duration: 150 })}>
                <Plus aria-hidden="true" className="size-3.5" strokeWidth={2} />
              </button>
              <button type="button" className={`${zoomButton} border-t border-border`} aria-label="Zoom out" onClick={() => void flow.zoomOut({ duration: 150 })}>
                <Minus aria-hidden="true" className="size-3.5" strokeWidth={2} />
              </button>
              <button
                type="button"
                className={`${zoomButton} border-t border-border`}
                aria-label="Fit to screen"
                onClick={() => void flow.fitView({ ...fitOptions(), duration: 200 })}
              >
                <Maximize aria-hidden="true" className="size-3.5" strokeWidth={2} />
              </button>
            </div>
          </Panel>
        </ReactFlow>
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
