import { describe, expect, it } from "vitest";

import { promptAnswer } from "./text-prompt";

describe("promptAnswer", () => {
  it("trims what was typed", () => {
    expect(promptAnswer("  Trips  ")).toBe("Trips");
  });

  it("refuses an empty name, so nothing is created without one", () => {
    expect(promptAnswer("")).toBeNull();
    expect(promptAnswer("   ")).toBeNull();
  });

  it("lets an empty answer through when allowed, e.g. to clear a tag colour", () => {
    expect(promptAnswer("  ", true)).toBe("");
  });
});
