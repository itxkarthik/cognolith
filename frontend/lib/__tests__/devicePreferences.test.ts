import { describe, expect, it } from "vitest";

import { readPreference } from "@/lib/devicePreferences";

describe("readPreference", () => {
  it("keeps a stored choice and falls back when it's missing or stale", () => {
    expect(readPreference("editorSize", "17")).toBe("17");
    expect(readPreference("editorSize", null)).toBe("15");
    expect(readPreference("editorSize", "16")).toBe("15");
    expect(readPreference("keepDetails", "off")).toBe("off");
    expect(readPreference("openToday", "yes")).toBe("off");
  });
});
