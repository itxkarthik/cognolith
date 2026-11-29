import { describe, expect, it } from "vitest";

import { diffLines } from "../lineDiff";

const render = (before: string, after: string) =>
	diffLines(before, after).map(({ kind, text }) => `${kind === "same" ? " " : kind === "added" ? "+" : "-"}${text}`);

describe("diffLines", () => {
	it("marks only the changed lines", () => {
		expect(render("a\nb\nc", "a\nB\nc")).toEqual([" a", "-b", "+B", " c"]);
	});

	it("keeps lines common to both sides in the middle", () => {
		expect(render("x\na\ny", "a\nz")).toEqual(["-x", " a", "-y", "+z"]);
	});

	it("treats an empty side as no lines", () => {
		expect(render("", "a\nb")).toEqual(["+a", "+b"]);
		expect(render("a", "")).toEqual(["-a"]);
		expect(render("", "")).toEqual([]);
	});

	it("ignores Windows line endings", () => {
		expect(render("a\r\nb", "a\nb")).toEqual([" a", " b"]);
	});

	it("falls back to removed-then-added for a huge changed middle", () => {
		const before = Array.from({ length: 2100 }, (_, i) => `old ${i}`).join("\n");
		const after = Array.from({ length: 2100 }, (_, i) => `new ${i}`).join("\n");
		const result = diffLines(before, after);
		expect(result).toHaveLength(4200);
		expect(result[0].kind).toBe("removed");
		expect(result[4199].kind).toBe("added");
	});
});
