import { apiClient } from "@/lib/api/client";
import type { MessageResponse, TrashResponse } from "@/types";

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
