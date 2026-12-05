"use client";

import { ArrowLeft, CalendarDays, Check, MoreHorizontal, Plus, Upload } from "lucide-react";
import { useMemo, useRef } from "react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { markdownToPlainText } from "@/lib/markdown";
import { relativeTime } from "@/lib/utils/dates";
import { cn } from "@/lib/utils/cn";
import type { DailyNoteSettings, NoteFolder, NoteResponse, NoteTag, NoteTemplate } from "@/types";

interface NoteListPaneProps {
  title: string;
  folders: NoteFolder[];
  notes: NoteResponse[];
  tags: NoteTag[];
  isLoading: boolean;
  selectedFolderId: number | null;
  selectedNoteId: number | null;
  selectedTagId: number | null;
  hasSelectedNote: boolean;
  search: string;
  templates: NoteTemplate[];
  dailySettings: DailyNoteSettings;
  onSearchChange: (search: string) => void;
  onSelectFolder: (folderId: number | null) => void;
  onSelectNote: (note: NoteResponse) => void;
  onSelectTag: (tagId: number | null) => void;
  onCreateNote: () => void;
  onCreateFolder: (parentFolderId: number | null) => void;
  onRenameFolder: (folder: NoteFolder) => void;
  onMoveFolder: (folder: NoteFolder, parentFolderId: number | null) => void;
  onDeleteFolder: (folder: NoteFolder) => void;
  onCreateTag: () => void;
  onRenameTag: (tag: NoteTag) => void;
  onRecolorTag: (tag: NoteTag) => void;
  onMergeTag: (tag: NoteTag, into: NoteTag) => void;
  onDeleteTag: (tag: NoteTag) => void;
  onOpenToday: () => void;
  onUseTemplate: (template: NoteTemplate) => void;
  onSaveAsTemplate: () => void;
  onDeleteTemplate: (template: NoteTemplate) => void;
  onSetDailyTemplate: (templateId: number | null) => void;
  onSetDailyFolder: (folderId: number | null) => void;
  onExport: (scope: "all" | "folder" | "note") => void;
  onImport: (file: File) => void;
  className?: string;
}

/** Folders a folder may move under: not itself, nothing inside it, not its current parent. */
export function moveTargets(folder: NoteFolder, folders: NoteFolder[]): NoteFolder[] {
  const excluded = new Set([folder.id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const candidate of folders) {
      if (candidate.parent_folder_id != null && excluded.has(candidate.parent_folder_id) && !excluded.has(candidate.id)) {
        excluded.add(candidate.id);
        grew = true;
      }
    }
  }
  return folders
    .filter((candidate) => !excluded.has(candidate.id) && candidate.id !== folder.parent_folder_id)
    .sort((a, b) => a.name.localeCompare(b.name));
}

const chip =
  "inline-flex h-8 shrink-0 items-center rounded-full border border-border px-3 text-[13px] font-medium text-mute aria-pressed:border-foreground aria-pressed:bg-foreground aria-pressed:text-background";

export function NoteListPane(props: NoteListPaneProps) {
  const {
    title,
    folders,
    notes,
    tags,
    isLoading,
    selectedFolderId,
    selectedNoteId,
    selectedTagId,
    hasSelectedNote,
    search,
    templates,
    dailySettings,
    className,
  } = props;
  const importInput = useRef<HTMLInputElement>(null);
  const folder = folders.find((item) => item.id === selectedFolderId) ?? null;
  // Back goes up one level: the parent folder, or all notes from a top-level folder
  const parent = folder ? (folders.find((item) => item.id === folder.parent_folder_id) ?? null) : null;
  const sortedFolders = useMemo(() => [...folders].sort((a, b) => a.name.localeCompare(b.name)), [folders]);

  return (
    <section aria-label={`Notes in ${title}`} className={cn("flex min-w-0 flex-col", className)}>
      <div className={cn("flex h-12 shrink-0 items-center gap-1 border-b border-border pr-2", folder ? "pl-2" : "pl-4")}>
        {folder ? (
          <Button
            variant="ghost"
            size="icon-sm"
            className="text-mute"
            aria-label={`Back to ${parent?.name ?? "All notes"}`}
            title={`Back to ${parent?.name ?? "All notes"}`}
            onClick={() => props.onSelectFolder(parent?.id ?? null)}
          >
            <ArrowLeft strokeWidth={1.75} aria-hidden="true" />
          </Button>
        ) : null}
        <h2 className="min-w-0 flex-1 truncate text-[13.5px] font-semibold">{title}</h2>
        <Button variant="ghost" size="icon-sm" className="text-mute" aria-label="Today's note" title="Today's note" onClick={props.onOpenToday}>
          <CalendarDays strokeWidth={1.75} aria-hidden="true" />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          className="text-mute"
          aria-label="Import Markdown (.zip or .md)"
          title="Import Markdown"
          onClick={() => importInput.current?.click()}
        >
          <Upload strokeWidth={1.75} aria-hidden="true" />
        </Button>
        <input
          ref={importInput}
          type="file"
          accept=".zip,.md,.markdown"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) props.onImport(file);
          }}
        />
        <Button variant="ghost" size="icon-sm" aria-label="New note" title="New note" onClick={props.onCreateNote}>
          <Plus strokeWidth={1.75} aria-hidden="true" />
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" className="text-mute" aria-label="Folder, tag and template actions">
              <MoreHorizontal strokeWidth={1.75} aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60">
            <DropdownMenuItem onSelect={() => props.onCreateFolder(null)}>New folder</DropdownMenuItem>
            {folder ? (
              <>
                <DropdownMenuItem onSelect={() => props.onCreateFolder(folder.id)}>New folder inside {folder.name}</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => props.onRenameFolder(folder)}>Rename {folder.name}</DropdownMenuItem>
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>Move {folder.name} to</DropdownMenuSubTrigger>
                  <DropdownMenuSubContent>
                    {folder.parent_folder_id != null ? (
                      <DropdownMenuItem onSelect={() => props.onMoveFolder(folder, null)}>Top level</DropdownMenuItem>
                    ) : null}
                    {moveTargets(folder, folders).map((target) => (
                      <DropdownMenuItem key={target.id} onSelect={() => props.onMoveFolder(folder, target.id)}>
                        {target.name}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
                <DropdownMenuItem onSelect={() => props.onSetDailyFolder(dailySettings.folder_id === folder.id ? null : folder.id)}>
                  {dailySettings.folder_id === folder.id ? "Stop keeping daily notes here" : "Keep daily notes here"}
                </DropdownMenuItem>
                <DropdownMenuItem variant="destructive" onSelect={() => props.onDeleteFolder(folder)}>
                  Delete {folder.name}
                </DropdownMenuItem>
              </>
            ) : null}
            <DropdownMenuSeparator />
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>Templates</DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-64">
                {templates.length === 0 ? (
                  <DropdownMenuLabel className="font-normal text-mute">
                    No templates yet. Save a note as one; {"{{date}}"} and {"{{title}}"} are filled in.
                  </DropdownMenuLabel>
                ) : (
                  templates.map((template) => (
                    <DropdownMenuItem key={template.id} onSelect={() => props.onUseTemplate(template)}>
                      New from {template.name}
                    </DropdownMenuItem>
                  ))
                )}
                {hasSelectedNote ? <DropdownMenuItem onSelect={props.onSaveAsTemplate}>Save this note as a template</DropdownMenuItem> : null}
                <DropdownMenuSeparator />
                <DropdownMenuLabel className="text-mute">Daily notes start from</DropdownMenuLabel>
                {[{ id: null, name: "A blank page" }, ...templates].map((template) => (
                  <DropdownMenuItem key={template.id ?? "none"} onSelect={() => props.onSetDailyTemplate(template.id)}>
                    <Check className={cn(dailySettings.template_id !== template.id && "invisible")} aria-hidden="true" />
                    {template.name}
                  </DropdownMenuItem>
                ))}
                {templates.length > 0 ? (
                  <DropdownMenuSub>
                    <DropdownMenuSubTrigger>Delete a template</DropdownMenuSubTrigger>
                    <DropdownMenuSubContent>
                      {templates.map((template) => (
                        <DropdownMenuItem key={template.id} variant="destructive" onSelect={() => props.onDeleteTemplate(template)}>
                          {template.name}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                ) : null}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>Tags</DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-56">
                <DropdownMenuItem onSelect={props.onCreateTag}>New tag</DropdownMenuItem>
                {tags.map((tag) => (
                  <DropdownMenuSub key={tag.id}>
                    <DropdownMenuSubTrigger>#{tag.name}</DropdownMenuSubTrigger>
                    <DropdownMenuSubContent>
                      <DropdownMenuItem onSelect={() => props.onRenameTag(tag)}>Rename</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => props.onRecolorTag(tag)}>Change colour</DropdownMenuItem>
                      {tags.length > 1 ? (
                        <DropdownMenuSub>
                          <DropdownMenuSubTrigger>Merge into</DropdownMenuSubTrigger>
                          <DropdownMenuSubContent>
                            {tags
                              .filter((other) => other.id !== tag.id)
                              .map((other) => (
                                <DropdownMenuItem key={other.id} onSelect={() => props.onMergeTag(tag, other)}>
                                  #{other.name}
                                </DropdownMenuItem>
                              ))}
                          </DropdownMenuSubContent>
                        </DropdownMenuSub>
                      ) : null}
                      <DropdownMenuItem variant="destructive" onSelect={() => props.onDeleteTag(tag)}>
                        Delete
                      </DropdownMenuItem>
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>Export as Markdown</DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                <DropdownMenuItem onSelect={() => props.onExport("all")}>All notes</DropdownMenuItem>
                {folder ? <DropdownMenuItem onSelect={() => props.onExport("folder")}>This folder</DropdownMenuItem> : null}
                {hasSelectedNote ? <DropdownMenuItem onSelect={() => props.onExport("note")}>This note</DropdownMenuItem> : null}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* Phones have no sidebar: folders become a row of chips, as on the phone board */}
      <div className="flex gap-2 overflow-x-auto px-4 pt-3 md:hidden">
        <button type="button" className={chip} aria-pressed={selectedFolderId === null} onClick={() => props.onSelectFolder(null)}>
          All
        </button>
        {sortedFolders.map((item) => (
          <button key={item.id} type="button" className={chip} aria-pressed={selectedFolderId === item.id} onClick={() => props.onSelectFolder(item.id)}>
            {item.name}
          </button>
        ))}
        <button type="button" className={chip} onClick={() => props.onCreateFolder(null)}>
          + Folder
        </button>
      </div>

      <div className="px-2.5 pb-1.5 pt-2.5">
        <label htmlFor="note-filter" className="sr-only">
          Filter notes
        </label>
        <Input
          id="note-filter"
          type="search"
          value={search}
          onChange={(event) => props.onSearchChange(event.target.value)}
          placeholder="Filter by title, tag or text"
          className="h-8"
        />
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-1.5 py-1">
        {isLoading && notes.length === 0 ? (
          [0, 1, 2].map((key) => (
            <div key={key} className="flex flex-col gap-2 px-3 py-2.5">
              <Skeleton className="h-3.5 w-32" />
              <Skeleton className="h-3 w-52" />
            </div>
          ))
        ) : notes.length === 0 ? (
          <div className="flex flex-col items-start gap-2 px-3 py-4 text-mute">
            <p>{search ? `Nothing matches “${search}”.` : "No notes here yet."}</p>
            <Button variant="outline" onClick={props.onCreateNote}>
              <Plus aria-hidden="true" />
              New note
            </Button>
          </div>
        ) : (
          notes.map((note) => {
            const active = note.id === selectedNoteId;
            return (
              <button
                key={note.id}
                type="button"
                aria-current={active ? "true" : undefined}
                onClick={() => props.onSelectNote(note)}
                data-list-row
                className={cn("flex w-full flex-col gap-0.5 rounded-md px-3 py-2.5 text-left hover:bg-subtle", active && "bg-subtle")}
              >
                <span className="flex gap-2">
                  <span className="min-w-0 flex-1 truncate font-medium">{note.title || "Untitled"}</span>
                  <span className="shrink-0 font-mono text-[11px] leading-5 text-mute">{relativeTime(note.updated_at).replace(" ago", "")}</span>
                </span>
                <span className="truncate text-mute">{markdownToPlainText(note.content).slice(0, 120) || "Empty note"}</span>
              </button>
            );
          })
        )}
      </div>

      {tags.length > 0 ? (
        <div className="flex flex-wrap gap-1.5 border-t border-border px-4 pb-3.5 pt-3">
          <span className="mr-1 font-mono text-[11px] font-medium leading-[22px] text-mute">TAGS</span>
          {tags.map((tag) => {
            const active = selectedTagId === tag.id;
            return (
              <button
                key={tag.id}
                type="button"
                aria-pressed={active}
                onClick={() => props.onSelectTag(active ? null : tag.id)}
                className={cn(
                  "h-[22px] rounded-md border px-2 font-mono text-[11.5px]",
                  active ? "border-transparent bg-sage-soft text-sage" : "border-border bg-raised text-mute hover:bg-subtle"
                )}
              >
                #{tag.name}
              </button>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}
