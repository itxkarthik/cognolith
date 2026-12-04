import { describe, expect, it } from "vitest";

import { backlinkContext } from "@/components/features/notes/NoteDetails";
import { moveTargets } from "@/components/features/notes/NoteListPane";
import { flattenFolders } from "@/components/layout/Sidebar";
import type { NoteFolder } from "@/types";

const folder = (id: number, name: string, parent: number | null = null): NoteFolder => ({
  id,
  user_id: 1,
  name,
  parent_folder_id: parent,
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-01T00:00:00Z",
});

// Travel > Lisbon > Day trips, plus a separate Daily
const folders = [folder(1, "Travel"), folder(2, "Lisbon", 1), folder(3, "Day trips", 2), folder(4, "Daily")];

describe("moveTargets", () => {
  it("never offers the folder itself, anything inside it, or its current parent", () => {
    expect(moveTargets(folders[0], folders).map((item) => item.name)).toEqual(["Daily"]);
    expect(moveTargets(folders[1], folders).map((item) => item.name)).toEqual(["Daily"]);
    expect(moveTargets(folders[3], folders).map((item) => item.name)).toEqual(["Day trips", "Lisbon", "Travel"]);
  });
});

describe("flattenFolders", () => {
  it("lists folders in tree order with their depth", () => {
    expect(flattenFolders(folders).map(({ folder: item, depth }) => `${depth}:${item.name}`)).toEqual([
      "0:Daily",
      "0:Travel",
      "1:Lisbon",
      "2:Day trips",
    ]);
  });

  it("shows a folder whose parent is missing at the top level instead of dropping it", () => {
    expect(flattenFolders([folder(9, "Orphan", 42)]).map(({ depth }) => depth)).toEqual([0]);
  });
});

describe("backlinkContext", () => {
  it("returns the text around the first link to the title, case-insensitively", () => {
    expect(backlinkContext("Intro line\nCheck [[packing list]] before leaving.\nMore", "Packing list")).toBe(
      "Check packing list before leaving."
    );
  });

  it("returns null when the note does not link to the title", () => {
    expect(backlinkContext("No links here", "Trip plans")).toBeNull();
  });
});
