import { describe, expect, it } from "vitest";

import type { GraphData, GraphNode } from "@/context/GraphContext";
import { buildCanvas, type CanvasFilters } from "@/lib/graphCanvas";

const note = (id: number, title: string, is_archived = false) => ({ id, title, is_archived }) as GraphNode;

// a → b → c (note links), a has budget.csv, b and d share #travel, e is archived and alone
const data: GraphData = {
  nodes: [note(1, "a"), note(2, "b"), note(3, "c"), note(4, "d"), note(5, "e", true)],
  edges: [
    { id: 10, source_note_id: 1, target_note_id: 2, link_type: "referenced", description: null, created_at: "" },
    { id: 11, source_note_id: 2, target_note_id: 3, link_type: "related", description: null, created_at: "" },
  ],
  documents: [{ id: 7, title: "budget.csv", file_type: "csv" }],
  tags: [{ id: 9, name: "travel" }],
  note_documents: [{ note_id: 1, target_id: 7 }],
  note_tags: [
    { note_id: 2, target_id: 9 },
    { note_id: 4, target_id: 9 },
  ],
};

const filters = (overrides: Partial<CanvasFilters> = {}): CanvasFilters => ({
  kinds: new Set(["note", "document", "tag"]),
  linkTypes: new Set(["related", "referenced", "parent", "child"]),
  unlinkedOnly: false,
  showArchived: false,
  depth: "all",
  ...overrides,
});

const keys = (canvas: ReturnType<typeof buildCanvas>) => canvas.nodes.map((node) => node.key).sort();

describe("buildCanvas", () => {
  it("draws notes, documents and tags with typed edges, hiding archived notes", () => {
    const canvas = buildCanvas(data, filters(), null);
    expect(keys(canvas)).toEqual(["document:7", "note:1", "note:2", "note:3", "note:4", "tag:9"]);
    expect(canvas.edges.map((edge) => edge.kind).sort()).toEqual(["mention", "referenced", "related", "tag", "tag"]);
  });

  it("drops edges to a hidden kind, so a note linked only by tag becomes unlinked", () => {
    const canvas = buildCanvas(data, filters({ kinds: new Set(["note", "document"]), unlinkedOnly: true }), null);
    expect(keys(canvas)).toEqual(["note:4"]);
    expect(canvas.edges).toEqual([]);
  });

  it("keeps only nodes within the depth of the focused node", () => {
    expect(keys(buildCanvas(data, filters({ depth: 1 }), "note:1"))).toEqual(["document:7", "note:1", "note:2"]);
    expect(keys(buildCanvas(data, filters({ depth: 2 }), "note:1"))).toEqual(["document:7", "note:1", "note:2", "note:3", "tag:9"]);
  });

  it("ignores the focus when the focused node is filtered out", () => {
    expect(keys(buildCanvas(data, filters({ depth: 1 }), "note:5"))).toHaveLength(6);
  });
});
