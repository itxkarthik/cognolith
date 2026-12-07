import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { EditorSelection, EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";

import { tableDecorations, tableRows } from "@/components/editors/markdownLivePreview";

const TABLE = "| Algorithm | Used by |\n| --- | --- |\n| Raft | etcd, Consul |";
const doc = `Intro\n\n${TABLE}\n\n- [x] Done\n- [ ] Open`;

function stateWithCursorAt(position: number) {
  const state = EditorState.create({ doc, selection: EditorSelection.cursor(position), extensions: [markdown({ base: markdownLanguage })] });
  ensureSyntaxTree(state, state.doc.length);
  return state;
}

function nodeNames(state: EditorState): string[] {
  const names: string[] = [];
  syntaxTree(state).iterate({ enter: (node) => void names.push(node.name) });
  return names;
}

describe("markdown live preview", () => {
  it("reads task boxes as tasks, not links", () => {
    const names = nodeNames(stateWithCursorAt(0));
    expect(names.filter((name) => name === "TaskMarker")).toHaveLength(2);
    expect(names).not.toContain("Link");
  });

  it("draws a table unless the cursor is in it", () => {
    expect(tableDecorations(stateWithCursorAt(0)).size).toBe(1);
    expect(tableDecorations(stateWithCursorAt(doc.indexOf("Raft"))).size).toBe(0);
  });

  it("splits a table into rows of cells without the delimiter row", () => {
    expect(tableRows(TABLE)).toEqual([
      ["Algorithm", "Used by"],
      ["Raft", "etcd, Consul"],
    ]);
  });
});
