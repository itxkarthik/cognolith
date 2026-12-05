import { describe, expect, it } from "vitest";

import { brokenLinksWarning } from "@/lib/api/trash";
import type { TrashItem } from "@/types";

const target = (linked_from: string[]) => ({ item: { linked_from } as TrashItem });

describe("brokenLinksWarning", () => {
  it("names the linking notes, keeping commas inside titles", () => {
    expect(brokenLinksWarning([target([])])).toBe("");
    expect(brokenLinksWarning([target(["Trip plans"])])).toBe("The link from Trip plans will break.");
    expect(brokenLinksWarning([target(["Paris, France", "Trip plans"])])).toBe("The links from Paris, France and Trip plans will break.");
    expect(brokenLinksWarning([target(["A", "B"]), target(["B", "C", "D"])])).toBe("Links from 4 notes will break.");
  });
});
