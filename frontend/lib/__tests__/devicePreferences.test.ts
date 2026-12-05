import { describe, expect, it } from "vitest";

import { parseOpenFolders, readPreference } from "@/lib/devicePreferences";

describe("readPreference", () => {
  it("keeps a stored choice and falls back when it's missing or stale", () => {
    expect(readPreference("editorSize", "17")).toBe("17");
    expect(readPreference("editorSize", null)).toBe("15");
    expect(readPreference("editorSize", "16")).toBe("15");
    expect(readPreference("keepDetails", "off")).toBe("off");
    expect(readPreference("openToday", "yes")).toBe("off");
  });
});

describe("parseOpenFolders", () => {
  it("reads stored folder ids and drops anything else", () => {
    expect([...parseOpenFolders("3,7")]).toEqual([3, 7]);
    expect([...parseOpenFolders(null)]).toEqual([]);
    expect([...parseOpenFolders("4,,x,-2,1.5")]).toEqual([4]);
  });
});
