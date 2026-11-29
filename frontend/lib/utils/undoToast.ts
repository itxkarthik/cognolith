import { toast } from "sonner";

/** Tell the user an item went to the trash, with an Undo that restores it. */
export function showTrashedToast(label: string, undo: () => Promise<void>): void {
	toast(`${label} moved to the trash`, {
		action: {
			label: "Undo",
			onClick: () => {
				undo().catch((error: unknown) => {
					toast.error(error instanceof Error ? error.message : `Could not restore the ${label.toLowerCase()}.`);
				});
			},
		},
	});
}
