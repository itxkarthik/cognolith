"use client";

import { MarkdownEditor } from "@/components/editors/MarkdownEditor";
import { relativeTime } from "@/lib/utils/dates";
import { cn } from "@/lib/utils/cn";
import type { NoteResponse, NoteTag } from "@/types";

interface NoteEditorProps {
  note: NoteResponse;
  title: string;
  content: string;
  selectedTagIds: number[];
  tags: NoteTag[];
  wordCount: number;
  onTitleChange: (title: string) => void;
  onContentChange: (content: string) => void;
  onToggleTag: (tagId: number) => void;
}

/** The writing surface: title, a quiet meta line (tags, length, age), then the Markdown editor. */
export function NoteEditor({
  note,
  title,
  content,
  selectedTagIds,
  tags,
  wordCount,
  onTitleChange,
  onContentChange,
  onToggleTag,
}: NoteEditorProps) {
  return (
    <article className="flex w-full max-w-[660px] flex-col gap-4">
      <label htmlFor="note-title" className="sr-only">
        Title
      </label>
      <input
        id="note-title"
        type="text"
        data-large-text
        value={title}
        onChange={(event) => onTitleChange(event.target.value)}
        placeholder="Untitled"
        className="w-full bg-transparent text-[26px] font-semibold leading-[34px] tracking-[-0.025em] outline-none placeholder:text-mute md:text-[30px] md:leading-[38px]"
      />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border pb-3.5 font-mono text-xs text-mute">
        {tags.length > 0 ? (
          <div role="group" aria-label="Tags" className="flex flex-wrap gap-1">
            {tags.map((tag) => {
              const active = selectedTagIds.includes(tag.id);
              return (
                <button
                  key={tag.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onToggleTag(tag.id)}
                  className={cn(
                    "rounded-sm px-1 transition-colors",
                    active ? "text-sage hover:bg-sage-soft" : "opacity-60 hover:bg-subtle hover:opacity-100"
                  )}
                >
                  #{tag.name}
                </button>
              );
            })}
          </div>
        ) : null}
        <span>{wordCount === 1 ? "1 word" : `${wordCount} words`}</span>
        <span>Edited {relativeTime(note.updated_at)}</span>
      </div>
      <MarkdownEditor value={content} onChange={onContentChange} />
    </article>
  );
}
