import { describe, expect, it } from "vitest";

import { getErrorType } from "@/components/shared/ErrorFallback";

describe("getErrorType", () => {
  it("reads status codes as whole numbers, not stray digits", () => {
    expect(getErrorType(new Error("Request failed with status 500"))).toBe("api");
    expect(getErrorType(new Error("401 Unauthorized"))).toBe("auth");
    expect(getErrorType(new Error("Cannot read properties of undefined (line 40)"))).toBe("unknown");
    expect(getErrorType("Failed to fetch")).toBe("network");
  });
});
