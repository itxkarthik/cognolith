"use client";

import { CalendarDays, Check, ChevronDown, ChevronRight, Download, FileText, Folder, FolderOpen, FolderPlus, LayoutTemplate, MoreHorizontal, Plus, Search, Tag, Upload } from "lucide-react";
import { type DragEvent, useMemo, useRef, useState } from "react";

import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Input,
} from "@/components/ui";
import { cn } from "@/lib/utils/cn";
import type { DailyNoteSettings, NoteFolder, NoteResponse, NoteTag, NoteTemplate } from "@/types";

interface NoteSidebarProps {
  folders: NoteFolder[];
  notes: NoteResponse[];
  tags: NoteTag[];
  selectedFolderId: number | null;
  selectedNoteId: number | null;
  selectedTagId: number | null;
  search: string;
  total: number;
  onSearchChange: (search: string) => void;
  onSelectFolder: (folderId: number | null) => void;
  onSelectNote: (note: NoteResponse) => void;
  onSelectTag: (tagId: number | null) => void;
  onCreateFolder: (parentFolderId?: number | null) => void;
  onCreateNote: (folderId?: number | null) => void;
  onCreateTag: () => void;
  onRenameFolder: (folder: NoteFolder) => void;
  onMoveFolder: (folder: NoteFolder, parentFolderId: number | null) => void;
  onDeleteFolder: (folder: NoteFolder) => void;
  onRenameTag: (tag: NoteTag) => void;
  onRecolorTag: (tag: NoteTag) => void;
  onMergeTag: (tag: NoteTag, into: NoteTag) => void;
  onDeleteTag: (tag: NoteTag) => void;
  onExport: (scope: "all" | "folder" | "note") => void;
  onImport: (file: File) => void;
  templates: NoteTemplate[];
  dailySettings: DailyNoteSettings;
  onOpenToday: () => void;
  onUseTemplate: (template: NoteTemplate) => void;
  onSaveAsTemplate: () => void;
  onDeleteTemplate: (template: NoteTemplate) => void;
  onSetDailyTemplate: (templateId: number | null) => void;
  onSetDailyFolder: (folderId: number | null) => void;
}

const FOLDER_DRAG_TYPE = "application/x-cognolith-folder";

const menuButtonClass =
  "inline-flex h-6 w-6 shrink-0 items-center justify-center border border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground";

function sortByName<T extends { name: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => a.name.localeCompare(b.name));
}

function sortNotes(notes: NoteResponse[]): NoteResponse[] {
  return [...notes].sort((a, b) => a.title.localeCompare(b.title));
}

export function NoteSidebar({
  folders,
  notes,
  tags,
  selectedFolderId,
  selectedNoteId,
  selectedTagId,
  search,
  total,
  onSearchChange,
  onSelectFolder,
  onSelectNote,
  onSelectTag,
  onCreateFolder,
  onCreateNote,
  onCreateTag,
  onRenameFolder,
  onMoveFolder,
  onDeleteFolder,
  onRenameTag,
  onRecolorTag,
  onMergeTag,
  onDeleteTag,
  onExport,
  onImport,
  templates,
  dailySettings,
  onOpenToday,
  onUseTemplate,
  onSaveAsTemplate,
  onDeleteTemplate,
  onSetDailyTemplate,
  onSetDailyFolder,
}: NoteSidebarProps) {
  const importInput = useRef<HTMLInputElement>(null);
  const [collapsedFolderIds, setCollapsedFolderIds] = useState<Set<number>>(() => new Set());
  const [isRootExpanded, setIsRootExpanded] = useState(true);
  const [dropTargetKey, setDropTargetKey] = useState<string | null>(null);

  const foldersByParent = useMemo(() => {
    return folders.reduce<Record<string, NoteFolder[]>>((acc, folder) => {
      const key = String(folder.parent_folder_id ?? "root");
      acc[key] = [...(acc[key] ?? []), folder];
      return acc;
    }, {});
  }, [folders]);

  const notesByFolder = useMemo(() => {
    return notes.reduce<Record<string, NoteResponse[]>>((acc, note) => {
      const key = String(note.folder_id ?? "root");
      acc[key] = [...(acc[key] ?? []), note];
      return acc;
    }, {});
  }, [notes]);

  // A folder can't move into itself or anything below it
  const subtreeIds = (folderId: number): Set<number> => {
    const ids = new Set([folderId]);
    const pending = [folderId];
    while (pending.length > 0) {
      for (const child of foldersByParent[String(pending.pop())] ?? []) {
        ids.add(child.id);
        pending.push(child.id);
      }
    }
    return ids;
  };

  const moveTargets = (folder: NoteFolder): NoteFolder[] => {
    const excluded = subtreeIds(folder.id);
    return sortByName(folders.filter((candidate) => !excluded.has(candidate.id) && candidate.id !== folder.parent_folder_id));
  };

  const dropHandlers = (key: string, parentFolderId: number | null) => ({
    onDragOver: (event: DragEvent) => {
      if (!event.dataTransfer.types.includes(FOLDER_DRAG_TYPE)) return;
      event.preventDefault();
      setDropTargetKey(key);
    },
    onDragLeave: () => setDropTargetKey((current) => (current === key ? null : current)),
    onDrop: (event: DragEvent) => {
      setDropTargetKey(null);
      const folder = folders.find((item) => String(item.id) === event.dataTransfer.getData(FOLDER_DRAG_TYPE));
      if (!folder) return;
      event.preventDefault();
      if (parentFolderId !== null && subtreeIds(folder.id).has(parentFolderId)) return;
      if ((folder.parent_folder_id ?? null) === parentFolderId) return;
      onMoveFolder(folder, parentFolderId);
    },
  });

  const toggleFolder = (folderId: number) => {
    setCollapsedFolderIds((current) => {
      const next = new Set(current);
      if (next.has(folderId)) {
        next.delete(folderId);
      } else {
        next.add(folderId);
      }
      return next;
    });
  };

  const renderNote = (note: NoteResponse, depth: number) => {
    const active = selectedNoteId === note.id;

    return (
      <button
        key={note.id}
        type="button"
        onClick={() => onSelectNote(note)}
        className={cn(
          "flex h-8 w-full items-center gap-2 px-2 text-left text-sm transition",
          active ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground"
        )}
        style={{ paddingLeft: `${depth * 14 + 12}px` }}
        title={note.title}
      >
        <FileText className="h-4 w-4 shrink-0" />
        <span className="min-w-0 flex-1 truncate">{note.title || "Untitled note"}</span>
      </button>
    );
  };

  const renderFolder = (folder: NoteFolder, depth: number) => {
    const childFolders = sortByName(foldersByParent[String(folder.id)] ?? []);
    const childNotes = sortNotes(notesByFolder[String(folder.id)] ?? []);
    const expanded = !collapsedFolderIds.has(folder.id);
    const active = selectedFolderId === folder.id && selectedNoteId === null;

    return (
      <div key={folder.id}>
        <div
          draggable
          onDragStart={(event) => {
            event.dataTransfer.setData(FOLDER_DRAG_TYPE, String(folder.id));
            event.dataTransfer.effectAllowed = "move";
          }}
          {...dropHandlers(`folder:${folder.id}`, folder.id)}
          className={cn(
            "group/folder flex h-8 items-center gap-1 pr-1 text-sm transition",
            active ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
            dropTargetKey === `folder:${folder.id}` && "ring-1 ring-inset ring-ring"
          )}
          style={{ paddingLeft: `${depth * 14 + 4}px` }}
        >
          <button
            type="button"
            onClick={() => toggleFolder(folder.id)}
            className="inline-flex h-7 w-5 shrink-0 items-center justify-center text-muted-foreground hover:text-foreground"
            aria-label={expanded ? `Collapse ${folder.name}` : `Expand ${folder.name}`}
          >
            {expanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => onSelectFolder(folder.id)}
            className="flex min-w-0 flex-1 items-center gap-2 text-left"
            title={folder.name}
          >
            {expanded ? <FolderOpen className="h-4 w-4 shrink-0" /> : <Folder className="h-4 w-4 shrink-0" />}
            <span className="truncate">{folder.name}</span>
          </button>
          <button
            type="button"
            onClick={() => onCreateNote(folder.id)}
            className="hidden h-6 w-6 shrink-0 items-center justify-center border border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground group-hover/folder:inline-flex"
            aria-label={`Create note in ${folder.name}`}
            title="New note"
          >
            <Plus className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => onCreateFolder(folder.id)}
            className="hidden h-6 w-6 shrink-0 items-center justify-center border border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground group-hover/folder:inline-flex"
            aria-label={`Create subfolder in ${folder.name}`}
            title="New subfolder"
          >
            <FolderPlus className="h-3 w-3" />
          </button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" className={menuButtonClass} aria-label={`More actions for ${folder.name}`} title="More">
                <MoreHorizontal className="h-3 w-3" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="max-h-80 w-56 overflow-y-auto">
              <DropdownMenuItem onClick={() => onRenameFolder(folder)}>Rename</DropdownMenuItem>
              <DropdownMenuItem onClick={() => onSetDailyFolder(dailySettings.folder_id === folder.id ? null : folder.id)}>
                {dailySettings.folder_id === folder.id ? "Stop using for daily notes" : "Use for daily notes"}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => onDeleteFolder(folder)} variant="destructive">
                Delete folder
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <p className="px-2 py-1 text-xs text-muted-foreground">Move to</p>
              {folder.parent_folder_id != null ? (
                <DropdownMenuItem onClick={() => onMoveFolder(folder, null)}>Top level</DropdownMenuItem>
              ) : null}
              {moveTargets(folder).map((target) => (
                <DropdownMenuItem key={target.id} onClick={() => onMoveFolder(folder, target.id)}>
                  {target.name}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {expanded ? (
          <div>
            {childFolders.map((child) => renderFolder(child, depth + 1))}
            {childNotes.map((note) => renderNote(note, depth + 1))}
          </div>
        ) : null}
      </div>
    );
  };

  const rootFolders = sortByName(foldersByParent.root ?? []);
  const rootNotes = sortNotes(notesByFolder.root ?? []);

  return (
    <aside className="max-h-[45dvh] min-h-0 overflow-y-auto border-b border-border bg-background xl:max-h-none xl:overflow-visible xl:border-b-0 xl:border-r">
      <section className="flex h-full min-h-0 flex-col">
        <div className="border-b border-border p-3">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-medium text-muted-foreground">VAULT</p>
              <p className="mt-1 text-[10px] text-muted-foreground">{total} {total === 1 ? "file" : "files"}</p>
            </div>
            <div className="flex items-center gap-1">
              <Button type="button" size="icon-xs" variant="outline" onClick={() => onCreateNote(selectedFolderId)} aria-label="Create note" title="New note">
                <Plus className="h-3.5 w-3.5" />
              </Button>
              <Button type="button" size="icon-xs" variant="outline" onClick={onOpenToday} aria-label="Open today's note" title="Today's note">
                <CalendarDays className="h-3.5 w-3.5" />
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button type="button" size="icon-xs" variant="outline" aria-label="Templates" title="Templates">
                    <LayoutTemplate className="h-3.5 w-3.5" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="max-h-96 w-60 overflow-y-auto">
                  {templates.length === 0 ? (
                    <p className="px-2 py-1.5 text-xs text-muted-foreground">No templates yet. Save a note as one; {"{{date}}"} and {"{{title}}"} are filled in.</p>
                  ) : (
                    templates.map((template) => (
                      <DropdownMenuItem key={template.id} onClick={() => onUseTemplate(template)}>
                        New from {template.name}
                      </DropdownMenuItem>
                    ))
                  )}
                  {selectedNoteId !== null ? (
                    <DropdownMenuItem onClick={onSaveAsTemplate}>Save this note as a template</DropdownMenuItem>
                  ) : null}
                  <DropdownMenuSeparator />
                  <p className="px-2 py-1 text-xs text-muted-foreground">Daily notes start from</p>
                  {[{ id: null, name: "A date heading" }, ...templates].map((template) => (
                    <DropdownMenuItem key={template.id ?? "none"} onClick={() => onSetDailyTemplate(template.id)}>
                      <Check className={cn("h-3.5 w-3.5", dailySettings.template_id === template.id ? "opacity-100" : "opacity-0")} />
                      {template.name}
                    </DropdownMenuItem>
                  ))}
                  {templates.length > 0 ? (
                    <>
                      <DropdownMenuSeparator />
                      <p className="px-2 py-1 text-xs text-muted-foreground">Delete a template</p>
                      {templates.map((template) => (
                        <DropdownMenuItem key={template.id} variant="destructive" onClick={() => onDeleteTemplate(template)}>
                          {template.name}
                        </DropdownMenuItem>
                      ))}
                    </>
                  ) : null}
                </DropdownMenuContent>
              </DropdownMenu>
              <Button type="button" size="icon-xs" variant="outline" onClick={() => onCreateFolder(selectedFolderId)} aria-label="Create folder" title="New folder">
                <FolderPlus className="h-3.5 w-3.5" />
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button type="button" size="icon-xs" variant="outline" aria-label="Export as Markdown" title="Export as Markdown">
                    <Download className="h-3.5 w-3.5" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-52">
                  <DropdownMenuItem onClick={() => onExport("all")}>Export all notes</DropdownMenuItem>
                  {selectedFolderId !== null ? (
                    <DropdownMenuItem onClick={() => onExport("folder")}>Export this folder</DropdownMenuItem>
                  ) : null}
                  {selectedNoteId !== null ? (
                    <DropdownMenuItem onClick={() => onExport("note")}>Export this note</DropdownMenuItem>
                  ) : null}
                </DropdownMenuContent>
              </DropdownMenu>
              <Button
                type="button"
                size="icon-xs"
                variant="outline"
                onClick={() => importInput.current?.click()}
                aria-label="Import Markdown (.zip or .md)"
                title="Import Markdown (.zip or .md)"
              >
                <Upload className="h-3.5 w-3.5" />
              </Button>
              <input
                ref={importInput}
                type="file"
                accept=".zip,.md,.markdown"
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (file) onImport(file);
                }}
              />
            </div>
          </div>

          <div className="relative mt-3">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input type="search" value={search} onChange={(event) => onSearchChange(event.target.value)} placeholder="Search vault" className="h-9 pl-9" />
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          <div>
            <div
              {...dropHandlers("root", null)}
              className={cn(
                "group/root flex h-8 items-center gap-1 pr-1 text-sm transition",
                selectedFolderId === null && selectedNoteId === null ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
                dropTargetKey === "root" && "ring-1 ring-inset ring-ring"
              )}
            >
              <button
                type="button"
                onClick={() => setIsRootExpanded((current) => !current)}
                className="inline-flex h-7 w-5 shrink-0 items-center justify-center text-muted-foreground hover:text-foreground"
                aria-label={isRootExpanded ? "Collapse all notes" : "Expand all notes"}
              >
                {isRootExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
              </button>
              <button type="button" onClick={() => onSelectFolder(null)} className="flex min-w-0 flex-1 items-center gap-2 text-left">
                {isRootExpanded ? <FolderOpen className="h-4 w-4 shrink-0" /> : <Folder className="h-4 w-4 shrink-0" />}
                <span className="truncate">All notes</span>
              </button>
              <button
                type="button"
                onClick={() => onCreateNote(null)}
                className="hidden h-6 w-6 shrink-0 items-center justify-center border border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground group-hover/root:inline-flex"
                aria-label="Create unfiled note"
                title="New note"
              >
                <Plus className="h-3 w-3" />
              </button>
            </div>

            {isRootExpanded ? (
              <div>
                {rootFolders.map((folder) => renderFolder(folder, 1))}
                {rootNotes.map((note) => renderNote(note, 1))}
              </div>
            ) : null}
          </div>
        </div>

        <section className="border-t border-border">
          <div className="flex h-10 items-center justify-between border-b border-border px-3">
            <p className="text-xs font-medium text-muted-foreground">TAGS</p>
            <Button type="button" onClick={onCreateTag} size="icon-xs" variant="outline" aria-label="Create tag" title="New tag">
              <Plus className="h-3.5 w-3.5" />
            </Button>
          </div>
          <div className="flex max-h-32 flex-wrap gap-2 overflow-y-auto p-3">
            <button
              type="button"
              onClick={() => onSelectTag(null)}
              className={cn(
                "rounded-sm border px-2.5 py-1 text-xs transition",
                selectedTagId === null ? "border-border bg-accent text-foreground" : "border-border bg-muted text-muted-foreground hover:bg-accent"
              )}
            >
              All
            </button>
            {tags.map((tag) => (
              <span
                key={tag.id}
                className={cn(
                  "inline-flex items-center rounded-sm border text-xs transition",
                  selectedTagId === tag.id ? "border-border bg-accent text-foreground" : "border-border bg-muted text-muted-foreground hover:bg-accent"
                )}
              >
                <button type="button" onClick={() => onSelectTag(tag.id)} className="inline-flex items-center gap-1 py-1 pl-2.5 pr-1">
                  <Tag className="h-3 w-3" style={tag.color ? { color: tag.color } : undefined} />
                  {tag.name}
                </button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button type="button" className="px-1 py-1 hover:text-foreground" aria-label={`More actions for tag ${tag.name}`}>
                      <MoreHorizontal className="h-3 w-3" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="max-h-80 w-56 overflow-y-auto">
                    <DropdownMenuItem onClick={() => onRenameTag(tag)}>Rename</DropdownMenuItem>
                    <DropdownMenuItem onClick={() => onRecolorTag(tag)}>Change colour</DropdownMenuItem>
                    <DropdownMenuItem onClick={() => onDeleteTag(tag)} variant="destructive">
                      Delete tag
                    </DropdownMenuItem>
                    {tags.length > 1 ? (
                      <>
                        <DropdownMenuSeparator />
                        <p className="px-2 py-1 text-xs text-muted-foreground">Merge into</p>
                        {tags
                          .filter((other) => other.id !== tag.id)
                          .map((other) => (
                            <DropdownMenuItem key={other.id} onClick={() => onMergeTag(tag, other)}>
                              {other.name}
                            </DropdownMenuItem>
                          ))}
                      </>
                    ) : null}
                  </DropdownMenuContent>
                </DropdownMenu>
              </span>
            ))}
          </div>
        </section>
      </section>
    </aside>
  );
}
