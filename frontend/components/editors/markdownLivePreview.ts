import { HighlightStyle, syntaxHighlighting, syntaxTree } from "@codemirror/language";
import { type EditorState, type Extension, type Range, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate, WidgetType } from "@codemirror/view";
import { tags } from "@lezer/highlight";

function buildDecorations(view: EditorView): DecorationSet {
  const decorations: Range<Decoration>[] = [];
  const activeLines = new Set<number>();
  view.state.selection.ranges.forEach((range) => {
    const first = view.state.doc.lineAt(range.from).number;
    const last = view.state.doc.lineAt(range.to).number;
    for (let line = first; line <= last; line += 1) activeLines.add(line);
  });

  const hiddenMarks = new Set(["HeaderMark", "EmphasisMark", "CodeMark", "LinkMark"]);
  syntaxTree(view.state).iterate({
    enter(node) {
      const line = view.state.doc.lineAt(node.from);
      if (activeLines.has(line.number)) return;
      if (hiddenMarks.has(node.name)) {
        // "## " hides with its space, or the heading text starts indented
        const end = node.name === "HeaderMark" && view.state.sliceDoc(node.to, node.to + 1) === " " ? node.to + 1 : node.to;
        decorations.push(Decoration.replace({}).range(node.from, end));
      }

      const className = {
        ATXHeading1: "cm-live-atxheading1",
        ATXHeading2: "cm-live-atxheading2",
        ATXHeading3: "cm-live-atxheading3",
      }[node.name];
      if (className) decorations.push(Decoration.line({ attributes: { class: className } }).range(line.from));
      else if (node.name === "StrongEmphasis") decorations.push(Decoration.mark({ class: "cm-live-strong" }).range(node.from, node.to));
      else if (node.name === "Emphasis") decorations.push(Decoration.mark({ class: "cm-live-emphasis" }).range(node.from, node.to));
      else if (node.name === "InlineCode") decorations.push(Decoration.mark({ class: "cm-live-code" }).range(node.from, node.to));
      else if (node.name === "Link") decorations.push(Decoration.mark({ class: "cm-live-link" }).range(node.from, node.to));
      else if (node.name === "TaskMarker") {
        const done = /x/i.test(view.state.sliceDoc(node.from, node.to));
        decorations.push(Decoration.mark({ class: done ? "cm-live-task cm-live-task-done" : "cm-live-task" }).range(node.from, node.to));
      }
    },
  });

  for (let number = 1; number <= view.state.doc.lines; number += 1) {
    if (activeLines.has(number)) continue;
    const line = view.state.doc.line(number);
    for (const match of line.text.matchAll(/\[\[([^\[\]\n]+?)\]\]/g)) {
      const start = line.from + (match.index ?? 0);
      const end = start + match[0].length;
      decorations.push(Decoration.replace({}).range(start, start + 2));
      decorations.push(Decoration.mark({ class: "cm-live-wikilink" }).range(start + 2, end - 2));
      decorations.push(Decoration.replace({}).range(end - 2, end));
    }
  }
  return Decoration.set(decorations, true);
}

/** Rows of a GitHub table, without its |---| delimiter row. */
export function tableRows(source: string): string[][] {
  // shortcut: a pipe escaped as \| inside a cell splits it; switch to the parse tree's TableCell nodes if that matters
  return source
    .split("\n")
    .filter((_, index) => index !== 1)
    .map((line) => line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cell.trim()));
}

type CellPart = { tag: "strong" | "code" | "span" | null; className?: string; text: string };

/** A cell's text split into plain runs and the **bold**, `code` and [[links]] the editor draws. */
export function cellParts(text: string): CellPart[] {
  return text
    .split(/(\*\*[^*\n]+\*\*|`[^`\n]+`|\[\[[^\[\]\n]+?\]\])/)
    .filter(Boolean)
    .map((part) =>
      /^\*\*.+\*\*$/.test(part)
        ? { tag: "strong", className: "cm-live-strong", text: part.slice(2, -2) }
        : /^`.+`$/.test(part)
          ? { tag: "code", className: "cm-live-code", text: part.slice(1, -1) }
          : /^\[\[.+\]\]$/.test(part)
            ? { tag: "span", className: "cm-live-wikilink", text: part.slice(2, -2) }
            : { tag: null, text: part }
    );
}

class TableWidget extends WidgetType {
  constructor(readonly source: string) { super(); }
  eq(other: TableWidget) { return other.source === this.source; }
  toDOM() {
    const table = document.createElement("table");
    table.className = "cm-live-table";
    tableRows(this.source).forEach((cells, rowIndex) => {
      const row = table.insertRow();
      cells.forEach((text) => {
        const cell = document.createElement(rowIndex === 0 ? "th" : "td");
        for (const part of cellParts(text)) {
          if (!part.tag) {
            cell.append(part.text);
            continue;
          }
          const element = document.createElement(part.tag);
          element.className = part.className ?? "";
          element.textContent = part.text;
          cell.append(element);
        }
        row.append(cell);
      });
    });
    return table;
  }
  // Clicks go to the editor, which puts the cursor in the table and shows its Markdown
  ignoreEvent() { return false; }
}

/** Tables drawn as tables, except the one the cursor is in. Block widgets must come from a state field. */
export function tableDecorations(state: EditorState): DecorationSet {
  const ranges: Range<Decoration>[] = [];
  syntaxTree(state).iterate({
    enter(node) {
      if (node.name !== "Table") return;
      const from = state.doc.lineAt(node.from).from;
      const to = state.doc.lineAt(node.to).to;
      const editing = state.selection.ranges.some((range) => range.from <= to && range.to >= from);
      if (!editing) ranges.push(Decoration.replace({ widget: new TableWidget(state.sliceDoc(from, to)), block: true }).range(from, to));
      return false;
    },
  });
  return Decoration.set(ranges);
}

const tables = StateField.define<DecorationSet>({
  create: tableDecorations,
  update(value, transaction) {
    const reparsed = syntaxTree(transaction.state) !== syntaxTree(transaction.startState);
    return transaction.docChanged || transaction.selection || reparsed ? tableDecorations(transaction.state) : value;
  },
  provide: (field) => EditorView.decorations.from(field),
});

const livePreview = ViewPlugin.fromClass(class {
  decorations: DecorationSet;
  constructor(view: EditorView) { this.decorations = buildDecorations(view); }
  update(update: ViewUpdate) {
    if (update.docChanged || update.selectionSet || update.viewportChanged) this.decorations = buildDecorations(update.view);
  }
}, { decorations: (value) => value.decorations });

const theme = EditorView.theme({
  "&": { minHeight: "50dvh", backgroundColor: "transparent", color: "var(--foreground)", fontFamily: "inherit", fontSize: "var(--editor-size)" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { overflow: "visible", fontFamily: "inherit" },
  ".cm-content": { minHeight: "50dvh", padding: "4px 0 48px", caretColor: "var(--sage)" },
  ".cm-line": { padding: "0", lineHeight: "var(--editor-leading)" },
  ".cm-gutters": { display: "none" },
  ".cm-cursor": { borderLeftColor: "var(--sage)", borderLeftWidth: "2px" },
  ".cm-placeholder": { color: "var(--mute)" },
  ".cm-selectionBackground, &.cm-focused .cm-selectionBackground": { backgroundColor: "var(--sage-soft)" },
  ".cm-live-atxheading1": { fontSize: "22px", fontWeight: "600", lineHeight: "30px", letterSpacing: "-0.015em" },
  ".cm-live-atxheading2": { fontSize: "17px", fontWeight: "600", lineHeight: "24px" },
  ".cm-live-atxheading3": { fontSize: "15px", fontWeight: "600", lineHeight: "24px" },
  ".cm-live-strong": { fontWeight: "600" },
  ".cm-live-emphasis": { fontStyle: "italic" },
  ".cm-live-code": { backgroundColor: "var(--panel)", border: "1px solid var(--border)", borderRadius: "4px", padding: "1px 4px", fontFamily: "var(--font-mono)", fontSize: "12.5px" },
  ".cm-live-link": { color: "var(--sage)", textDecoration: "underline", textUnderlineOffset: "3px" },
  ".cm-live-wikilink": { color: "var(--sage)", textDecoration: "underline dotted", textUnderlineOffset: "3px" },
  ".cm-live-task": { fontFamily: "var(--font-mono)", fontSize: "12.5px", color: "var(--mute)" },
  ".cm-live-task-done": { color: "var(--sage)" },
  ".cm-live-table": { borderCollapse: "collapse", margin: "4px 0 8px", fontSize: "0.92em" },
  ".cm-live-table th, .cm-live-table td": { border: "1px solid var(--border)", padding: "4px 10px", textAlign: "left", verticalAlign: "top" },
  ".cm-live-table th": { fontWeight: "600", backgroundColor: "var(--panel)" },
});

const highlighting = HighlightStyle.define([
  { tag: tags.heading, fontWeight: "600" }, { tag: tags.strong, fontWeight: "600" },
  { tag: tags.emphasis, fontStyle: "italic" }, { tag: tags.monospace, fontFamily: "var(--font-mono)" },
  { tag: tags.link, textDecoration: "underline" }, { tag: tags.meta, color: "var(--mute)" },
]);

export const markdownLivePreview: Extension = [livePreview, tables, theme, syntaxHighlighting(highlighting)];
