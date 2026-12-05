import { describe, expect, it } from "vitest";

import { backlinkContext } from "@/components/features/notes/NoteDetails";
import { moveTargets } from "@/components/features/notes/NoteListPane";
import { folderChildren, folderPath } from "@/components/layout/Sidebar";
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

describe("folderChildren", () => {
  it("groups subfolders under their parent, A to Z", () => {
    const children = folderChildren(folders);
    expect(children.get(null)?.map((item) => item.name)).toEqual(["Daily", "Travel"]);
    expect(children.get(1)?.map((item) => item.name)).toEqual(["Lisbon"]);
    expect(children.get(2)?.map((item) => item.name)).toEqual(["Day trips"]);
  });

  it("shows a folder whose parent is missing at the top level instead of dropping it", () => {
    expect(folderChildren([folder(9, "Orphan", 42)]).get(null)?.map((item) => item.name)).toEqual(["Orphan"]);
  });
});

describe("folderPath", () => {
  it("returns the folder and every folder above it", () => {
    expect([...folderPath(3, folders)].sort()).toEqual([1, 2, 3]);
    expect([...folderPath(null, folders)]).toEqual([]);
  });

  it("stops at a parent loop instead of hanging", () => {
    expect([...folderPath(1, [folder(1, "A", 2), folder(2, "B", 1)])].sort()).toEqual([1, 2]);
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
