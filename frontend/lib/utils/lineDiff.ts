export type DiffLine = { kind: "same" | "added" | "removed"; text: string };

// shortcut: a changed middle bigger than this shows as all removed then all added,
// upgrade to a Myers diff if notes that long need a readable diff
const MAX_TABLE_CELLS = 4_000_000;

function toLines(text: string): string[] {
	return text === "" ? [] : text.replace(/\r\n/g, "\n").split("\n");
}

/** Line diff from `before` to `after`, by longest common subsequence. */
export function diffLines(before: string, after: string): DiffLine[] {
	const a = toLines(before);
	const b = toLines(after);
	let start = 0;
	while (start < a.length && start < b.length && a[start] === b[start]) start++;
	let endA = a.length;
	let endB = b.length;
	while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
		endA--;
		endB--;
	}
	const same = (text: string): DiffLine => ({ kind: "same", text });
	return [
		...a.slice(0, start).map(same),
		...diffMiddle(a.slice(start, endA), b.slice(start, endB)),
		...a.slice(endA).map(same),
	];
}

function diffMiddle(a: string[], b: string[]): DiffLine[] {
	const removed = (text: string): DiffLine => ({ kind: "removed", text });
	const added = (text: string): DiffLine => ({ kind: "added", text });
	if (a.length * b.length > MAX_TABLE_CELLS) return [...a.map(removed), ...b.map(added)];

	// common[i * width + j]: LCS length of a[i..] and b[j..]
	const width = b.length + 1;
	const common = new Uint32Array((a.length + 1) * width);
	for (let i = a.length - 1; i >= 0; i--) {
		for (let j = b.length - 1; j >= 0; j--) {
			common[i * width + j] =
				a[i] === b[j]
					? common[(i + 1) * width + j + 1] + 1
					: Math.max(common[(i + 1) * width + j], common[i * width + j + 1]);
		}
	}

	const out: DiffLine[] = [];
	let i = 0;
	let j = 0;
	while (i < a.length && j < b.length) {
		if (a[i] === b[j]) {
			out.push({ kind: "same", text: a[i] });
			i++;
			j++;
		} else if (common[(i + 1) * width + j] >= common[i * width + j + 1]) {
			out.push(removed(a[i++]));
		} else {
			out.push(added(b[j++]));
		}
	}
	while (i < a.length) out.push(removed(a[i++]));
	while (j < b.length) out.push(added(b[j++]));
	return out;
}
