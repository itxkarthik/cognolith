'use client';

import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';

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

export interface GraphData {
  nodes: GraphNode[];
  edges: GraphEdge[];
  center_node_id?: number;
}

export interface GraphFilters {
  linkTypes: Set<string>;
  unlinkedOnly: boolean;
  showArchived: boolean;
}

interface GraphContextType {
  // Data
  graphData: GraphData | null;
  isLoading: boolean;
  error: string | null;

  // Filters & Selection
  filters: GraphFilters;
  selectedNodeId: number | null;
  hoveredNodeId: number | null;

  // Actions
  setGraphData: (data: GraphData) => void;
  setIsLoading: (loading: boolean) => void;
  setError: (error: string | null) => void;
  setSelectedNodeId: (id: number | null) => void;
  setHoveredNodeId: (id: number | null) => void;
  setFilters: (filters: Partial<GraphFilters>) => void;
  toggleLinkTypeFilter: (linkType: string) => void;
  resetFilters: () => void;

  // Computed
  filteredEdges: GraphEdge[];
  visibleNodes: GraphNode[];
}

const GraphContext = createContext<GraphContextType | undefined>(undefined);

export const GraphProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [graphData, setGraphData] = useState<GraphData | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<number | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<number | null>(null);
  const [filters, setFiltersState] = useState<GraphFilters>({
    linkTypes: new Set(['related', 'referenced', 'parent', 'child']),
    unlinkedOnly: false,
    showArchived: false,
  });

  const setFilters = useCallback((newFilters: Partial<GraphFilters>) => {
    setFiltersState((prev) => ({
      ...prev,
      ...newFilters,
    }));
  }, []);

  const toggleLinkTypeFilter = useCallback((linkType: string) => {
    setFiltersState((prev) => {
      const newTypes = new Set(prev.linkTypes);
      if (newTypes.has(linkType)) {
        newTypes.delete(linkType);
      } else {
        newTypes.add(linkType);
      }
      return { ...prev, linkTypes: newTypes };
    });
  }, []);

  const resetFilters = useCallback(() => {
    setFiltersState({
      linkTypes: new Set(['related', 'referenced', 'parent', 'child']),
      unlinkedOnly: false,
      showArchived: false,
    });
  }, []);

  // Memoised so the canvas only re-lays out when the data or filters change, not on every selection
  const filteredEdges = useMemo(
    () => graphData?.edges.filter((edge) => filters.linkTypes.has(edge.link_type)) ?? [],
    [graphData, filters.linkTypes]
  );

  const visibleNodes = useMemo(() => {
    const linked = new Set(filteredEdges.flatMap((edge) => [edge.source_note_id, edge.target_note_id]));
    return (
      graphData?.nodes.filter(
        (node) => (filters.showArchived || !node.is_archived) && (!filters.unlinkedOnly || !linked.has(node.id))
      ) ?? []
    );
  }, [graphData, filteredEdges, filters.showArchived, filters.unlinkedOnly]);

  const value: GraphContextType = {
    graphData,
    isLoading,
    error,
    filters,
    selectedNodeId,
    hoveredNodeId,
    setGraphData,
    setIsLoading,
    setError,
    setSelectedNodeId,
    setHoveredNodeId,
    setFilters,
    toggleLinkTypeFilter,
    resetFilters,
    filteredEdges,
    visibleNodes,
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
