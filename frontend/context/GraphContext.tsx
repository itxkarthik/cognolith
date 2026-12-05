'use client';

import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';

import { buildCanvas, type CanvasEdge, type CanvasFilters, type CanvasNode, type NodeKind } from '@/lib/graphCanvas';

export interface GraphNode {
  id: number;
  title: string;
  content_preview: string | null;
  is_favorite: boolean;
  is_archived: boolean;
  is_pinned: boolean;
  color: string | null;
  emoji: string | null;
  created_at: string;
  updated_at: string;
}

export interface GraphEdge {
  id: number;
  source_note_id: number;
  target_note_id: number;
  link_type: 'related' | 'referenced' | 'parent' | 'child';
  description: string | null;
  created_at: string;
}

export interface GraphDocument {
  id: number;
  title: string;
  file_type: string;
}

export interface GraphTag {
  id: number;
  name: string;
}

/** A note attached to a document (its linked document) or a tag */
export interface GraphMembership {
  note_id: number;
  target_id: number;
}

export interface GraphData {
  nodes: GraphNode[];
  edges: GraphEdge[];
  documents?: GraphDocument[];
  tags?: GraphTag[];
  note_documents?: GraphMembership[];
  note_tags?: GraphMembership[];
}

export type GraphFilters = CanvasFilters;

const DEFAULT_FILTERS: GraphFilters = {
  kinds: new Set<NodeKind>(['note', 'document', 'tag']),
  linkTypes: new Set(['related', 'referenced', 'parent', 'child']),
  unlinkedOnly: false,
  showArchived: false,
  depth: 'all',
};

interface GraphContextType {
  graphData: GraphData | null;
  isLoading: boolean;
  error: string | null;
  filters: GraphFilters;
  /** The selected node's key, e.g. "note:12" */
  selectedKey: string | null;

  setGraphData: (data: GraphData) => void;
  setIsLoading: (loading: boolean) => void;
  setError: (error: string | null) => void;
  setSelectedKey: (key: string | null) => void;
  setFilters: (filters: Partial<GraphFilters>) => void;
  toggleKind: (kind: NodeKind) => void;
  toggleLinkTypeFilter: (linkType: string) => void;
  resetFilters: () => void;

  /** What the canvas draws after filters (and depth from the selected node) */
  canvas: { nodes: CanvasNode[]; edges: CanvasEdge[] };
}

const GraphContext = createContext<GraphContextType | undefined>(undefined);

const toggled = <T,>(set: Set<T>, value: T) => {
  const next = new Set(set);
  if (!next.delete(value)) next.add(value);
  return next;
};

export const GraphProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [graphData, setGraphData] = useState<GraphData | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [filters, setFiltersState] = useState<GraphFilters>(DEFAULT_FILTERS);

  const setFilters = useCallback((next: Partial<GraphFilters>) => setFiltersState((prev) => ({ ...prev, ...next })), []);
  const toggleKind = useCallback((kind: NodeKind) => setFiltersState((prev) => ({ ...prev, kinds: toggled(prev.kinds, kind) })), []);
  const toggleLinkTypeFilter = useCallback(
    (linkType: string) => setFiltersState((prev) => ({ ...prev, linkTypes: toggled(prev.linkTypes, linkType) })),
    []
  );
  const resetFilters = useCallback(() => setFiltersState(DEFAULT_FILTERS), []);

  // Selection only reshapes the canvas when a depth is set, so picking a node doesn't re-lay out the whole graph
  const focusKey = filters.depth === 'all' ? null : selectedKey;
  const canvas = useMemo(
    () => (graphData ? buildCanvas(graphData, filters, focusKey) : { nodes: [], edges: [] }),
    [graphData, filters, focusKey]
  );

  const value: GraphContextType = {
    graphData,
    isLoading,
    error,
    filters,
    selectedKey,
    setGraphData,
    setIsLoading,
    setError,
    setSelectedKey,
    setFilters,
    toggleKind,
    toggleLinkTypeFilter,
    resetFilters,
    canvas,
  };

  return <GraphContext.Provider value={value}>{children}</GraphContext.Provider>;
};

export const useGraph = (): GraphContextType => {
  const context = useContext(GraphContext);
  if (!context) {
    throw new Error('useGraph must be used within GraphProvider');
  }
  return context;
};
