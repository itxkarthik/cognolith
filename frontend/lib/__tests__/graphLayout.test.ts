import { describe, expect, it } from "vitest";

import type { CanvasEdge, CanvasNode } from "@/lib/graphCanvas";
import { layoutGraph, pillWidth } from "@/lib/graphLayout";

const node = (key: string, label: string, linked = true): CanvasNode => ({ key, kind: "note", id: 1, label, archived: false, linked });
const nodes = [node("note:1", "Trip plans"), node("note:2", "Packing list"), node("note:3", "Weekly review"), node("note:4", "Alone", false)];
const edges: CanvasEdge[] = [
  { key: "a", source: "note:1", target: "note:2", kind: "related" },
  { key: "b", source: "note:1", target: "note:3", kind: "related" },
];

describe("layoutGraph", () => {
  it("places every node, the same way each time", () => {
    const first = layoutGraph(nodes, edges);
    expect([...first.keys()].sort()).toEqual(nodes.map((item) => item.key).sort());
    expect([...first.values()].every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y))).toBe(true);
    expect(layoutGraph(nodes, edges)).toEqual(first);
  });

  it("keeps pills from overlapping and an unlinked note close to the rest", () => {
    const at = layoutGraph(nodes, edges);
    const keys = [...at.keys()];
    for (const a of keys) {
      for (const b of keys) {
        if (a >= b) continue;
        const [p, q] = [at.get(a)!, at.get(b)!];
        expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeGreaterThan(pillWidth("Trip plans") / 2);
      }
    }
    const alone = at.get("note:4")!;
    expect(Math.hypot(alone.x, alone.y)).toBeLessThan(400);
  });

  it("lays out a big vault without overlapping pills, on a smaller step budget", () => {
    const many = Array.from({ length: 1000 }, (_, i) => node(`note:${i}`, `Note number ${i}`));
    const links = many.map((item, i): CanvasEdge => ({ key: `e${i}`, source: item.key, target: many[(i * 7 + 3) % many.length].key, kind: "related" }));
    const points = [...layoutGraph(many, links).values()];
    let overlapping = 0;
    for (let a = 0; a < points.length; a++) {
      for (let b = a + 1; b < points.length; b++) {
        if (Math.abs(points[a].x - points[b].x) < 60 && Math.abs(points[a].y - points[b].y) < 20) overlapping += 1;
      }
    }
    expect(overlapping).toBe(0);
  });
});
