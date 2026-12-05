import { describe, expect, it } from "vitest";

import { documentSteps } from "@/components/features/documents/DocumentDetails";
import { documentState, isWebUrl, matchesKind } from "@/components/features/documents/utils";
import type { DocumentResponse } from "@/types";

const doc = (overrides: Partial<DocumentResponse>): DocumentResponse => ({
  id: 1,
  user_id: 1,
  title: "budget.csv",
  file_name: "budget.csv",
  file_path: "uploads/budget.csv",
  file_size: 2048,
  file_type: ".csv",
  mime_type: "text/csv",
  status: "completed",
  language: "en",
  tags: [],
  keywords: [],
  chunk_count: 1,
  embedding_status: "indexed",
  is_deleted: false,
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-01T00:00:00Z",
  ...overrides,
});

describe("documentState", () => {
  it("names each pipeline state, and only a reading failure is Failed", () => {
    expect(documentState(doc({ status: "processing", embedding_status: "pending" })).label).toBe("Reading text…");
    expect(documentState(doc({ status: "failed", embedding_status: "pending" })).label).toBe("Failed");
    expect(documentState(doc({})).label).toBe("Indexed");
    expect(documentState(doc({ embedding_status: "failed" }))).toEqual({ label: "Text only", tone: "warn" });
  });
});

describe("matchesKind", () => {
  it("matches file types with or without the dot, in any case", () => {
    expect(matchesKind(".PNG", "images")).toBe(true);
    expect(matchesKind("pdf", "pdf")).toBe(true);
    expect(matchesKind(".csv", "pdf")).toBe(false);
    expect(matchesKind(".docx", "all")).toBe(true);
  });
});

describe("documentSteps", () => {
  it("shows the AI index needing a model when only embedding failed", () => {
    const steps = documentSteps(doc({ embedding_status: "failed", word_count: 12 }));
    expect(steps.map((step) => `${step.label}:${step.state}:${step.detail}`)).toEqual([
      "Uploaded:done:2.0 KB",
      "Text extracted:done:12 words",
      "AI index:warn:needs a model",
    ]);
  });

  it("skips the index when reading failed", () => {
    expect(documentSteps(doc({ status: "failed", embedding_status: "pending" }))[2]).toMatchObject({ state: "failed", detail: "skipped" });
  });
});

describe("isWebUrl", () => {
  it("links only http and https addresses", () => {
    expect(isWebUrl("https://example.com/page")).toBe(true);
    expect(isWebUrl("HTTP://example.com")).toBe(true);
    expect(isWebUrl("javascript:alert(1)")).toBe(false);
    expect(isWebUrl(" JavaScript:alert(1)")).toBe(false);
    expect(isWebUrl("data:text/html,<script>alert(1)</script>")).toBe(false);
  });
});
