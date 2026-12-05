import { forceCenter, forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type SimulationNodeDatum } from "d3-force";

import type { CanvasEdge, CanvasNode } from "@/lib/graphCanvas";

/** A pill's width for its label: the kind dot, padding and about 7px a character at 12.5px. */
export const pillWidth = (label: string) => Math.min(240, 34 + label.length * 7);

interface Body extends SimulationNodeDatum {
  key: string;
  width: number;
}

/**
 * Node centres from a force layout. d3 seeds positions in a fixed spiral, so the same graph gets the same
 * picture on every visit. The pull to the middle keeps unlinked nodes close instead of drifting off.
 */
export function layoutGraph(nodes: CanvasNode[], edges: CanvasEdge[]): Map<string, { x: number; y: number }> {
  // About 0.25 s of work at most: past 200 nodes, fewer steps, and the layout cools in that many instead of 300
  const ticks = Math.max(40, Math.min(300, Math.ceil(60000 / Math.max(1, nodes.length))));
  const bodies: Body[] = nodes.map((node) => ({ key: node.key, width: pillWidth(node.label) }));
  const links = edges.map((edge) => ({ source: edge.source, target: edge.target }));
  forceSimulation(bodies)
    .force("link", forceLink<Body, { source: string; target: string }>(links).id((body) => body.key).distance(110).strength(0.6))
    .force("charge", forceManyBody().strength(-420))
    .force("collide", forceCollide<Body>((body) => body.width / 2 + 10))
    .force("x", forceX(0).strength(0.07))
    .force("y", forceY(0).strength(0.1))
    .force("center", forceCenter(0, 0))
    .alphaDecay(1 - Math.pow(0.001, 1 / ticks))
    .stop()
    .tick(ticks);
  return new Map(bodies.map((body) => [body.key, { x: body.x ?? 0, y: body.y ?? 0 }]));
}
