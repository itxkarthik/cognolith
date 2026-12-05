import { apiClient } from "@/lib/api/client";
import type { MessageResponse, TrashItem, TrashResponse } from "@/types";

export type TrashKind = "notes" | "documents";

export async function getTrash(): Promise<TrashResponse> {
	const response = await apiClient.get<TrashResponse>("/trash");
	return response.data;
}

export async function restoreFromTrash(kind: TrashKind, id: number): Promise<MessageResponse> {
	const response = await apiClient.post<MessageResponse>(`/trash/${kind}/${id}/restore`);
	return response.data;
}

export async function deleteForever(kind: TrashKind, id: number): Promise<MessageResponse> {
	const response = await apiClient.delete<MessageResponse>(`/trash/${kind}/${id}`);
	return response.data;
}

/** Names the live notes whose links a permanent delete would break, or nothing when there are none. */
export function brokenLinksWarning(targets: { item: TrashItem }[]): string {
	const sources = [...new Set(targets.flatMap(({ item }) => item.linked_from ?? []))];
	if (sources.length === 0) return "";
	if (sources.length > 3) return `Links from ${sources.length} notes will break.`;
	const names = sources.length === 1 ? sources[0] : `${sources.slice(0, -1).join(", ")} and ${sources.at(-1)}`;
	return `The ${sources.length === 1 ? "link" : "links"} from ${names} will break.`;
}
