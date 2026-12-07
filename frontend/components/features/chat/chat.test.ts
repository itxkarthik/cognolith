import { isValidElement } from "react";
import { describe, expect, it } from "vitest";

import { groupSessions } from "@/components/features/chat/ChatList";
import { withCitations } from "@/components/features/chat/ChatMessage";
import { CitationChip } from "@/components/features/chat/SourceReference";
import type { ChatSessionSummary } from "@/types";

const session = (id: number, lastMessageAt: string, isPinned = false) =>
  ({ id, title: `Chat ${id}`, is_pinned: isPinned, last_message_at: lastMessageAt }) as ChatSessionSummary;

describe("groupSessions", () => {
  it("puts pinned chats first, then groups by day in local time", () => {
    const now = new Date(2026, 11, 5, 18, 0);
    const groups = groupSessions(
      [
        session(1, new Date(2026, 11, 5, 9, 0).toISOString()),
        session(2, new Date(2026, 11, 4, 23, 30).toISOString()),
        session(3, new Date(2026, 11, 1, 12, 0).toISOString()),
        session(4, new Date(2026, 10, 1, 12, 0).toISOString()),
        session(5, new Date(2026, 10, 1, 12, 0).toISOString(), true),
      ],
      now
    );
    expect(groups.map((group) => `${group.label}:${group.items.map((item) => item.id).join(",")}`)).toEqual([
      "PINNED:5",
      "TODAY:1",
      "YESTERDAY:2",
      "LAST 7 DAYS:3",
      "OLDER:4",
    ]);
  });
});

describe("withCitations", () => {
  it("turns [n] markers into chips and leaves other brackets as text", () => {
    const parts = withCitations("Book the flight [1], then the hotel [2]. See [[Trip plans]].");
    const chips = parts.filter(isValidElement);
    expect(chips).toHaveLength(2);
    expect(parts.filter((part) => typeof part === "string").join("")).toBe("Book the flight , then the hotel . See [[Trip plans]].");
  });

  it("renders **bold** and `code` instead of showing the markers", () => {
    const parts = withCitations("1. **Idempotent writes** keyed by `event_id` [1].");
    const elements = parts.filter(isValidElement);
    expect(elements.map((element) => element.type)).toEqual(["strong", "code", CitationChip]);
    expect(parts.filter((part) => typeof part === "string").join("")).toBe("1.  keyed by  .");
  });
});

