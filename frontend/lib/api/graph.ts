import type { GraphData } from "@/context/GraphContext";
import { apiClient } from "@/lib/api/client";

export interface GraphAllResponse extends GraphData {
  cursor?: string;
  has_more: boolean;
}

/** A note that mentions another note's title without linking to it */
export interface LinkSuggestion {
  id: number;
  title: string;
}

/**
 * Fetch the full user knowledge graph with pagination
 */
export async function fetchFullGraph(
  limit: number = 500,
  offset: number = 0
): Promise<GraphAllResponse> {
  const params = new URLSearchParams({
    limit: limit.toString(),
    offset: offset.toString(),
  });

  const response = await apiClient.get<GraphAllResponse>(`/notes/graph/all?${params}`);
  return response.data;
}

export async function fetchLinkSuggestions(noteId: number): Promise<LinkSuggestion[]> {
  const response = await apiClient.get<LinkSuggestion[]>(`/notes/${noteId}/link-suggestions`);
  return response.data;
}

export async function rebuildGraphFromWikiLinks(): Promise<void> {
  await apiClient.post("/notes/graph/rebuild");
}

/**
 * Create a link between two notes
 */
export async function createNoteLink(
  sourceId: number,
  targetId: number,
  linkType: 'related' | 'referenced' | 'parent' | 'child' = 'related',
  description?: string
): Promise<void> {
  const params = new URLSearchParams({
    link_type: linkType,
  });
  if (description) {
    params.append('description', description);
  }

  await apiClient.post(`/notes/${sourceId}/links/${targetId}?${params}`);
}

/**
 * Delete a link between two notes
 */
export async function deleteNoteLink(sourceId: number, targetId: number): Promise<void> {
  await apiClient.delete(`/notes/${sourceId}/links/${targetId}`);
}
