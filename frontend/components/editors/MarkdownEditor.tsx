"use client";

import { useEffect, useRef } from "react";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { EditorSelection, EditorState } from "@codemirror/state";
import {
  drawSelection,
  EditorView,
  keymap,
  placeholder,
} from "@codemirror/view";

import { cn } from "@/lib/utils";
import { markdownLivePreview } from "@/components/editors/markdownLivePreview";

interface MarkdownEditorProps {
  value: string;
  onChange: (value: string) => void;
  editable?: boolean;
  className?: string;
}

interface ToolbarButtonProps {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}

function ToolbarButton({ label, onClick, children }: ToolbarButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className="inline-grid h-7 min-w-7 place-items-center rounded-[5px] px-1.5 font-mono text-xs font-medium text-mute transition-colors hover:bg-subtle hover:text-foreground"
    >
      {children}
    </button>
  );
}

export function MarkdownEditor({ value, onChange, editable = true, className }: MarkdownEditorProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  const initialValueRef = useRef(value);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    if (!hostRef.current) return;

    const view = new EditorView({
      parent: hostRef.current,
      state: EditorState.create({
        doc: initialValueRef.current,
        extensions: [
          // GitHub-flavoured: tables and task lists; the plain parser read [x] as a link
          markdown({ base: markdownLanguage }),
          history(),
          drawSelection(),
          EditorView.lineWrapping,
          markdownLivePreview,
          keymap.of([indentWithTab, ...defaultKeymap, ...historyKeymap]),
          placeholder("Start writing in Markdown..."),
          EditorView.editable.of(editable),
          EditorView.contentAttributes.of({ "aria-label": "Markdown note editor" }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) onChangeRef.current(update.state.doc.toString());
          }),
        ],
      }),
    });
    viewRef.current = view;

    const navigate = (event: Event) => {
      const offset = Math.min(
        Math.max(0, (event as CustomEvent<number>).detail),
        view.state.doc.length
      );
      view.dispatch({
        selection: EditorSelection.cursor(offset),
        effects: EditorView.scrollIntoView(offset, { y: "center" }),
      });
      view.focus();
    };
    window.addEventListener("note-editor:navigate", navigate);

    return () => {
      window.removeEventListener("note-editor:navigate", navigate);
      view.destroy();
      viewRef.current = null;
    };
  }, [editable]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view || view.state.doc.toString() === value) return;
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value } });
  }, [value]);

  const replaceSelection = (prefix: string, suffix = "", placeholderText = "text") => {
    const view = viewRef.current;
    if (!view) return;
    const range = view.state.selection.main;
    const selected = view.state.sliceDoc(range.from, range.to) || placeholderText;
    view.dispatch({
      changes: { from: range.from, to: range.to, insert: `${prefix}${selected}${suffix}` },
      selection: EditorSelection.range(range.from + prefix.length, range.from + prefix.length + selected.length),
    });
    view.focus();
  };

  const prefixLines = (prefix: string) => {
    const view = viewRef.current;
    if (!view) return;
    const range = view.state.selection.main;
    const start = view.state.doc.lineAt(range.from).from;
    const end = range.empty ? view.state.doc.lineAt(range.to).to : range.to;
    const selected = view.state.sliceDoc(start, end) || "List item";
    const replacement = selected
      .split("\n")
      .map((line, index) => `${prefix === "1. " ? `${index + 1}. ` : prefix}${line}`)
      .join("\n");
    view.dispatch({
      changes: { from: start, to: end, insert: replacement },
      selection: EditorSelection.range(start, start + replacement.length),
    });
    view.focus();
  };

  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <div role="toolbar" aria-label="Formatting" className="-ml-1.5 flex items-center gap-0.5 overflow-x-auto [scrollbar-width:none] [&>*]:shrink-0">
        <ToolbarButton label="Heading" onClick={() => prefixLines("## ")}>H2</ToolbarButton>
        <ToolbarButton label="Bold" onClick={() => replaceSelection("**", "**")}>
          <span className="font-bold">B</span>
        </ToolbarButton>
        <ToolbarButton label="Italic" onClick={() => replaceSelection("*", "*")}>
          <span className="italic">I</span>
        </ToolbarButton>
        <span aria-hidden="true" className="mx-1 h-4 w-px bg-border" />
        <ToolbarButton label="Bulleted list" onClick={() => prefixLines("- ")}>• list</ToolbarButton>
        <ToolbarButton label="Numbered list" onClick={() => prefixLines("1. ")}>1. list</ToolbarButton>
        <ToolbarButton label="Checklist" onClick={() => prefixLines("- [ ] ")}>[ ]</ToolbarButton>
        <ToolbarButton label="Quote" onClick={() => prefixLines("> ")}>&gt;</ToolbarButton>
        <ToolbarButton label="Code" onClick={() => replaceSelection("`", "`", "code")}>&lt;/&gt;</ToolbarButton>
        <ToolbarButton label="Link to a note" onClick={() => replaceSelection("[[", "]]", "Note title")}>[[ ]]</ToolbarButton>
      </div>
      <div ref={hostRef} id="note-markdown-editor" />
    </div>
  );
}
