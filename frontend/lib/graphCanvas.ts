import type { GraphData } from "@/context/GraphContext";

export type NodeKind = "note" | "document" | "tag";
export type Depth = 1 | 2 | 3 | "all";
/** A note link type, or how a note attaches to a document ("mention") or a tag ("tag"). */
export type EdgeKind = "related" | "referenced" | "parent" | "child" | "mention" | "tag";

export interface CanvasNode {
  key: string;
  kind: NodeKind;
  id: number;
  label: string;
  archived: boolean;
  /** Has at least one visible edge */
  linked: boolean;
}

export interface CanvasEdge {
  key: string;
  source: string;
  target: string;
  kind: EdgeKind;
}

export interface CanvasFilters {
  kinds: Set<NodeKind>;
  linkTypes: Set<string>;
  unlinkedOnly: boolean;
  showArchived: boolean;
  depth: Depth;
}

export const nodeKey = (kind: NodeKind, id: number) => `${kind}:${id}`;

export function parseNodeKey(key: string): { kind: NodeKind; id: number } {
  const [kind, id] = key.split(":");
  return { kind: kind as NodeKind, id: Number(id) };
}

/** Nodes within `depth` hops of `start`, walking edges in either direction. */
function within(start: string, depth: number, edges: CanvasEdge[]): Set<string> {
  const neighbours = new Map<string, string[]>();
  for (const edge of edges) {
    neighbours.set(edge.source, [...(neighbours.get(edge.source) ?? []), edge.target]);
    neighbours.set(edge.target, [...(neighbours.get(edge.target) ?? []), edge.source]);
  }
  const reached = new Set([start]);
  let frontier = [start];
  for (let hop = 0; hop < depth && frontier.length > 0; hop++) {
    frontier = frontier.flatMap((key) => neighbours.get(key) ?? []).filter((key) => !reached.has(key));
    frontier.forEach((key) => reached.add(key));
  }
  return reached;
}

/**
 * What the canvas draws: notes, documents and tags as nodes, with note links, document mentions and
 * tags as edges, cut down by the filters. `focusKey` limits it to `filters.depth` hops from that node.
 */
export function buildCanvas(data: GraphData, filters: CanvasFilters, focusKey: string | null): { nodes: CanvasNode[]; edges: CanvasEdge[] } {
  const all = new Map<string, CanvasNode>();
  const add = (kind: NodeKind, id: number, label: string, archived = false) => {
    if (filters.kinds.has(kind) && (filters.showArchived || !archived)) {
      all.set(nodeKey(kind, id), { key: nodeKey(kind, id), kind, id, label, archived, linked: false });
    }
  };
  data.nodes.forEach((note) => add("note", note.id, note.title || "Untitled", note.is_archived));
  data.documents?.forEach((document) => add("document", document.id, document.title));
  data.tags?.forEach((tag) => add("tag", tag.id, `#${tag.name}`));

  let edges: CanvasEdge[] = [
    ...data.edges
      .filter((edge) => filters.linkTypes.has(edge.link_type))
      .map((edge) => ({ key: `link:${edge.id}`, source: nodeKey("note", edge.source_note_id), target: nodeKey("note", edge.target_note_id), kind: edge.link_type })),
    ...(data.note_documents ?? []).map((pair) => ({
      key: `mention:${pair.note_id}:${pair.target_id}`,
      source: nodeKey("note", pair.note_id),
      target: nodeKey("document", pair.target_id),
      kind: "mention" as const,
    })),
    ...(data.note_tags ?? []).map((pair) => ({
      key: `tag:${pair.note_id}:${pair.target_id}`,
      source: nodeKey("note", pair.note_id),
      target: nodeKey("tag", pair.target_id),
      kind: "tag" as const,
    })),
  ].filter((edge) => all.has(edge.source) && all.has(edge.target));

  for (const edge of edges) {
    all.get(edge.source)!.linked = true;
    all.get(edge.target)!.linked = true;
  }
  let nodes = [...all.values()];

  if (filters.unlinkedOnly) return { nodes: nodes.filter((node) => !node.linked), edges: [] };
  if (focusKey !== null && filters.depth !== "all" && all.has(focusKey)) {
    const keep = within(focusKey, filters.depth, edges);
    nodes = nodes.filter((node) => keep.has(node.key));
    edges = edges.filter((edge) => keep.has(edge.source) && keep.has(edge.target));
  }
  return { nodes, edges };
}
