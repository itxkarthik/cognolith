import { describe, expect, it } from "vitest";

import { greeting, localIsoDate, relativeTime } from "@/lib/utils/dates";

describe("dates", () => {
  const now = new Date(2026, 11, 4, 19, 30);

  it("formats the local calendar day", () => {
    expect(localIsoDate(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
  });

  it("describes age in dense units", () => {
    const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();
    expect(relativeTime(ago(20_000), now)).toBe("just now");
    expect(relativeTime(ago(2 * 60_000), now)).toBe("2m ago");
    expect(relativeTime(ago(3 * 3_600_000), now)).toBe("3h ago");
    expect(relativeTime(ago(26 * 3_600_000), now)).toBe("yesterday");
    expect(relativeTime(ago(4 * 86_400_000), now)).toBe("4d ago");
    expect(relativeTime("not a date", now)).toBe("");
  });

  it("greets by the hour", () => {
    expect(greeting(new Date(2026, 0, 1, 8))).toBe("Good morning");
    expect(greeting(new Date(2026, 0, 1, 13))).toBe("Good afternoon");
    expect(greeting(now)).toBe("Good evening");
  });
});
