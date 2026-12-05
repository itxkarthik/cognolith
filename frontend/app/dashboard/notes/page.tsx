"use client";

import { Check, ChevronLeft, Download, History, Info, LayoutTemplate, MoreHorizontal, PanelLeft, PanelRight, Plus, Trash2 } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { NoteDetails } from "@/components/features/notes/NoteDetails";
import { NoteEditor } from "@/components/features/notes/NoteEditor";
import { NoteHistory } from "@/components/features/notes/NoteHistory";
import { NoteListPane } from "@/components/features/notes/NoteListPane";
import { PagePanel } from "@/components/layout/PagePanel";
import { Button } from "@/components/ui/button";
import { Drawer, DrawerContent, DrawerDescription, DrawerTitle } from "@/components/ui/drawer";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useTextPrompt } from "@/components/ui/text-prompt";
import { toast } from "sonner";

import {
  createNoteFromTemplate,
  createTemplate,
  deleteFolder,
  deleteTag,
  deleteTemplate,
  getDailyNoteSettings,
  listTemplates,
  openDailyNote,
  updateDailyNoteSettings,
  exportNotesMarkdown,
  importNotesMarkdown,
  listAllNotes,
  mergeTag,
  saveNoteVersion,
  updateFolder,
  updateTag,
} from "@/lib/api/notes";
import { restoreFromTrash } from "@/lib/api/trash";
import { useAutoSave } from "@/lib/hooks/useAutoSave";
import { useNotes } from "@/lib/hooks/useNotes";
import { useNoteStore } from "@/store/noteStore";
import { folderPath } from "@/components/layout/Sidebar";
import { cn } from "@/lib/utils";
import { showTrashedToast } from "@/lib/utils/undoToast";
import {
  ensureMarkdown,
  extractMarkdownHeadings,
  extractWikiLinkTitles,
  markdownToPlainText,
} from "@/lib/markdown";
import { usePreference } from "@/lib/devicePreferences";
import { localIsoDate } from "@/lib/utils/dates";
import type { NoteConflict, NoteDraftUpdate } from "@/store/noteStore";
import type { DailyNoteSettings, NoteFolder, NoteResponse, NoteTag, NoteTemplate } from "@/types";

type DraftState = {
  title: string;
  content: string;
  tagIds: number[];
};

const EMPTY_DRAFT: DraftState = {
  title: "",
  content: "",
  tagIds: [],
};

function draftUpdate(value: DraftState, note: NoteResponse): NoteDraftUpdate {
  return {
    title: value.title.trim() || "Untitled note",
    content: value.content,
    content_type: "markdown",
    tag_ids: value.tagIds,
    folder_id: note.folder_id ?? null,
  };
}

function draftFromNote(note: NoteResponse): DraftState {
  return {
    title: note.title,
    content: ensureMarkdown(note.content || "", note.content_type),
    tagIds: note.tag_ids ?? [],
  };
}

function sameDraft(a: DraftState, b: DraftState): boolean {
  return a.title === b.title && a.content === b.content && a.tagIds.length === b.tagIds.length && a.tagIds.every((id, index) => id === b.tagIds[index]);
}

function draftFromConflict(draft: NoteDraftUpdate, latest: NoteResponse): DraftState {
  const server = draftFromNote(latest);
  return {
    title: draft.title ?? server.title,
    content: draft.content ?? server.content,
    tagIds: draft.tag_ids ?? server.tagIds,
  };
}

// The draft an editor starts from: offline edits the server refused (e.g. after a
// reload) when there are some, so "Keep mine" saves what was typed; else the note
function startingDraft(note: NoteResponse, conflict: NoteConflict | null): DraftState {
  if (conflict?.noteId === note.id && conflict.draft) return draftFromConflict(conflict.draft, conflict.latest);
  return draftFromNote(note);
}

export default function NotesPage() {
  return (
    <Suspense>
      <NotesWorkspace />
    </Suspense>
  );
}

function NotesWorkspace() {
  // Names and titles are asked in an in-app dialog, not the browser's prompt()
  const { ask, confirm, dialog: promptDialog } = useTextPrompt();
  // Read as state, so a palette link to ?note= or ?new=1 works while this page is open
  const searchParams = useSearchParams();
  const router = useRouter();
  const requestedNote = searchParams.get("note");
  const wantsNewNote = searchParams.get("new") === "1";
  const requestedFolder = searchParams.get("folder");
  const {
    notes,
    selectedNote,
    folders,
    tags,
    filters,
    isLoading,
    isSaving,
    isDeleting,
    error,
    createNote,
    noteConflict,
    saveNoteDraft,
    resolveNoteConflict,
    restoreNoteConflict,
    restoreNoteVersion,
    deleteNoteById,
    createFolder,
    createTag,
    setSelectedNote,
    setSearch,
    setFolderFilter,
    setTagFilter,
    clearError,
    fetchNoteById,
    fetchNotes,
    fetchFolders,
    fetchTags,
  } = useNotes();

  const [draftsByNoteId, setDraftsByNoteId] = useState<Record<number, DraftState>>({});
  const [isCreatingNote, setIsCreatingNote] = useState(false);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [listOpen, setListOpen] = useState(true);
  const [keepDetails] = usePreference("keepDetails");
  // null until toggled, so the panel follows Settings → Keep context visible
  const [detailsToggle, setDetailsOpen] = useState<boolean | null>(null);
  const detailsOpen = detailsToggle ?? keepDetails === "on";
  const [detailsSheetOpen, setDetailsSheetOpen] = useState(false);
  // Phones show one pane at a time: the list, or the open note
  const [phoneView, setPhoneView] = useState<"list" | "editor">(requestedNote || wantsNewNote ? "editor" : "list");
  const [fetchedVaultNotes, setFetchedVaultNotes] = useState<NoteResponse[]>([]);
  const [isVaultLoading, setIsVaultLoading] = useState(false);
  const handledNewNoteQueryRef = useRef(false);
  const deletingNoteIdsRef = useRef<Set<number>>(new Set());
  const savedNoteIdsRef = useRef<Set<number>>(new Set());

  useEffect(() => {
    if (isLoading || !requestedNote) return;
    // Cleared, so the same link opens the note again after switching away
    window.history.replaceState(null, "", "/dashboard/notes");
    const noteId = Number(requestedNote);
    if (!Number.isInteger(noteId) || noteId <= 0) return;
    queueMicrotask(() => {
      setPhoneView("editor");
      void fetchNoteById(noteId);
    });
  }, [fetchNoteById, isLoading, requestedNote]);

  // The sidebar's folder links arrive as ?folder=<id>
  useEffect(() => {
    if (!requestedFolder) return;
    window.history.replaceState(null, "", "/dashboard/notes");
    const folderId = Number(requestedFolder);
    if (!Number.isInteger(folderId) || folderId <= 0) return;
    setFolderFilter(folderId);
  }, [requestedFolder, setFolderFilter]);

  const draft = useMemo(() => {
    if (!selectedNote) {
      return EMPTY_DRAFT;
    }

    return draftsByNoteId[selectedNote.id] ?? startingDraft(selectedNote, noteConflict);
  }, [draftsByNoteId, noteConflict, selectedNote]);

  useEffect(() => {
    if (selectedNote) return;
    // Never the note being deleted: it stays in the list until the server answers
    const first = notes.find((note) => !deletingNoteIdsRef.current.has(note.id));
    if (first) setSelectedNote(first);
  }, [notes, selectedNote, setSelectedNote]);

  const refreshVaultNotes = useCallback(async () => {
    setIsVaultLoading(true);
    try {
      // Every note, unfiltered: it feeds the Links and Backlinks panels, which the search box must not hide
      setFetchedVaultNotes(await listAllNotes());
    } finally {
      setIsVaultLoading(false);
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => void refreshVaultNotes());
  }, [refreshVaultNotes]);

  const vaultNotes = useMemo(() => {
    const byId = new Map(fetchedVaultNotes.map((note) => [note.id, note]));
    notes.forEach((note) => byId.set(note.id, note));
    return Array.from(byId.values());
  }, [fetchedVaultNotes, notes]);

  const setDraftForSelectedNote = useCallback(
    (updater: (prev: DraftState) => DraftState) => {
      if (!selectedNote) return;

      setDraftsByNoteId((prev) => {
        // Start from what the editor shows, recovered offline edits included
        const current = prev[selectedNote.id] ?? startingDraft(selectedNote, noteConflict);
        return {
          ...prev,
          [selectedNote.id]: updater(current),
        };
      });
    },
    [noteConflict, selectedNote]
  );

  const saveDraft = useCallback(
    async (value: DraftState) => {
      if (!selectedNote) return;
      if (deletingNoteIdsRef.current.has(selectedNote.id)) return;
      // Opening a note changes the autosaved value without an edit; don't save (and re-date) an untouched note.
      // Once a note has been saved here, always save, so reverting an edit (maybe queued offline) is saved too.
      if (!savedNoteIdsRef.current.has(selectedNote.id) && sameDraft(value, draftFromNote(selectedNote))) return;
      savedNoteIdsRef.current.add(selectedNote.id);

      await saveNoteDraft(selectedNote.id, draftUpdate(value, selectedNote));
    },
    [selectedNote, saveNoteDraft]
  );

  const { isSaving: isAutoSaving, lastSavedAt, error: autoSaveError } = useAutoSave({
    value: draft,
    onSave: saveDraft,
    enabled: Boolean(selectedNote),
    delayMs: 850,
    skipInitial: true,
  });

  const handleCreateNote = useCallback(async (folderId = filters.folderId) => {
    if (isCreatingNote) return;

    setIsCreatingNote(true);
    try {
      const created = await createNote({
        title: "Untitled note",
        content: "",
        content_type: "markdown",
        folder_id: folderId,
        is_pinned: false,
        is_favorite: false,
        tag_ids: [],
      });
      setFolderFilter(folderId);
      setSelectedNote(created);
      setPhoneView("editor");
      await refreshVaultNotes();
    } finally {
      setIsCreatingNote(false);
    }
  }, [createNote, filters.folderId, isCreatingNote, refreshVaultNotes, setFolderFilter, setSelectedNote]);

  useEffect(() => {
    if (!wantsNewNote) {
      handledNewNoteQueryRef.current = false;
      return;
    }
    if (handledNewNoteQueryRef.current || isLoading || isCreatingNote) return;

    handledNewNoteQueryRef.current = true;
    window.history.replaceState(null, "", "/dashboard/notes");
    queueMicrotask(() => void handleCreateNote());
  }, [handleCreateNote, isCreatingNote, isLoading, wantsNewNote]);

  const handleCreateFolder = useCallback(
    async (parentFolderId?: number | null) => {
      const name = await ask({ title: parentFolderId ? "New subfolder" : "New folder", label: "Folder name", confirmLabel: "Create" });
      if (!name) return;

      const folder = await createFolder({ name, parent_folder_id: parentFolderId ?? null });
      setFolderFilter(folder.id);
    },
    [ask, createFolder, setFolderFilter]
  );

  const handleDeleteSelected = useCallback(async () => {
    if (!selectedNote) return;

    const noteId = selectedNote.id;
    deletingNoteIdsRef.current.add(noteId);
    // Open the note below it (or above, at the end) now: clearing the selection let the list re-open the
    // note being deleted until the server answered, so the editor flickered between notes
    const index = notes.findIndex((note) => note.id === noteId);
    setSelectedNote(notes[index + 1] ?? notes[index - 1] ?? null);
    setDraftsByNoteId((prev) => {
      const next = { ...prev };
      delete next[noteId];
      return next;
    });

    try {
      await deleteNoteById(noteId);
      setFetchedVaultNotes((current) => current.filter((note) => note.id !== noteId));
      clearError();
      showTrashedToast("Note", async () => {
        await restoreFromTrash("notes", noteId);
        useNoteStore.getState().vaultChanged();
        await refreshVaultNotes();
        await fetchNoteById(noteId);
      });
    } finally {
      deletingNoteIdsRef.current.delete(noteId);
    }
  }, [clearError, deleteNoteById, fetchNoteById, notes, refreshVaultNotes, selectedNote, setSelectedNote]);

  const isSavingState = isSaving || isAutoSaving;
  const hasConflict = Boolean(selectedNote && noteConflict?.noteId === selectedNote.id);
  const selectedNoteId = selectedNote?.id;

  // Offline edits refused in an earlier session are offered again when the note opens
  useEffect(() => {
    if (selectedNoteId !== undefined) void restoreNoteConflict(selectedNoteId).catch(() => undefined);
  }, [restoreNoteConflict, selectedNoteId]);

  const handleLoadLatest = useCallback(async () => {
    const latest = await resolveNoteConflict("theirs");
    if (latest) setDraftsByNoteId((prev) => ({ ...prev, [latest.id]: draftFromNote(latest) }));
  }, [resolveNoteConflict]);

  const handleKeepMine = useCallback(async () => {
    if (!noteConflict) return;
    try {
      // Fields the editor doesn't show (the folder) come from the newer server copy
      await resolveNoteConflict("mine", draftUpdate(draft, noteConflict.latest));
    } catch {
      // A newer conflict or a failed save is shown by the banner or the save status
    }
  }, [draft, noteConflict, resolveNoteConflict]);

  // Save what's typed first: a version then includes the last edits, and a pending
  // autosave can't overwrite a restore afterwards
  const handleSaveVersion = useCallback(async () => {
    if (!selectedNote) return;
    await saveDraft(draft);
    await saveNoteVersion(selectedNote.id);
  }, [draft, saveDraft, selectedNote]);

  const handleRestoreVersion = useCallback(
    async (version: number) => {
      if (!selectedNote) return;
      await saveDraft(draft);
      const restored = await restoreNoteVersion(selectedNote.id, version);
      setDraftsByNoteId((prev) => ({ ...prev, [restored.id]: draftFromNote(restored) }));
    },
    [draft, restoreNoteVersion, saveDraft, selectedNote]
  );

  // Folder and tag changes reach notes the editor may hold (a deleted folder's notes
  // move up, a merged tag is renamed), so reload them and the open note
  const refreshAfterOrganizing = useCallback(async () => {
    await Promise.all([
      fetchFolders(),
      fetchTags(),
      refreshVaultNotes(),
      // The store's current filters, not this render's: a deleted folder has already been left
      fetchNotes({ skip: 0 }),
    ]);
    // Still open after the reload: a note trashed with its folder has been dropped from the list
    const stillOpen = useNoteStore.getState().selectedNote;
    if (stillOpen) await fetchNoteById(stillOpen.id);
  }, [fetchFolders, fetchNoteById, fetchNotes, fetchTags, refreshVaultNotes]);

  const organize = useCallback(
    async (action: () => Promise<unknown>, fallback: string) => {
      try {
        await action();
      } catch (caught) {
        toast.error(caught instanceof Error ? caught.message : fallback);
      } finally {
        await refreshAfterOrganizing();
      }
    },
    [refreshAfterOrganizing]
  );

  // Replace (or with `into` null, drop) a tag in every unsaved draft
  const retagDrafts = useCallback((tagId: number, into: number | null) => {
    setDraftsByNoteId((prev) =>
      Object.fromEntries(
        Object.entries(prev).map(([noteId, value]) => {
          if (!value.tagIds.includes(tagId)) return [noteId, value];
          const replaced = value.tagIds.map((id) => (id === tagId ? into : id)).filter((id): id is number => id !== null);
          return [noteId, { ...value, tagIds: Array.from(new Set(replaced)) }];
        })
      )
    );
  }, []);

  const handleRenameFolder = useCallback(
    async (folder: NoteFolder) => {
      const name = await ask({ title: "Rename folder", label: "Folder name", defaultValue: folder.name, confirmLabel: "Rename" });
      if (!name || name === folder.name) return;
      void organize(() => updateFolder(folder.id, { name }), "The folder could not be renamed.");
    },
    [ask, organize]
  );

  const handleMoveFolder = useCallback(
    (folder: NoteFolder, parentFolderId: number | null) => {
      void organize(() => updateFolder(folder.id, { parent_folder_id: parentFolderId }), "The folder could not be moved.");
    },
    [organize]
  );

  const handleDeleteFolder = useCallback(
    async (folder: NoteFolder) => {
      const agreed = await confirm({
        title: `Delete "${folder.name}"?`,
        description: "Its subfolders are deleted too, and every note in them moves to the trash.",
        confirmLabel: "Delete folder",
        destructive: true,
      });
      if (!agreed) return;
      await organize(async () => {
        await deleteFolder(folder.id);
        // A list showing the folder or anything below it goes up to the folder's parent
        if (folderPath(filters.folderId, folders).has(folder.id)) setFolderFilter(folder.parent_folder_id ?? null);
        toast.success(`Deleted "${folder.name}". Its notes are in the trash.`, {
          action: { label: "Open trash", onClick: () => router.push("/dashboard/trash") },
        });
      }, "The folder could not be deleted.");
    },
    [confirm, filters.folderId, folders, organize, router, setFolderFilter]
  );

  const handleRenameTag = useCallback(
    async (tag: NoteTag) => {
      const name = await ask({ title: "Rename tag", label: "Tag name", defaultValue: tag.name, confirmLabel: "Rename" });
      if (!name || name === tag.name) return;
      void organize(() => updateTag(tag.id, { name }), "The tag could not be renamed.");
    },
    [ask, organize]
  );

  const handleRecolorTag = useCallback(
    async (tag: NoteTag) => {
      const color = await ask({
        title: "Tag colour",
        label: "Hex code, like #3b82f6. Leave empty for no colour.",
        defaultValue: tag.color ?? "",
        placeholder: "#3b82f6",
        allowEmpty: true,
      });
      if (color === null || color === (tag.color ?? "")) return;
      if (color && !/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(color)) {
        toast.error("Use a hex colour such as #3b82f6.");
        return;
      }
      void organize(() => updateTag(tag.id, { color: color || null }), "The tag colour could not be changed.");
    },
    [ask, organize]
  );

  const handleDeleteTag = useCallback(
    async (tag: NoteTag) => {
      const agreed = await confirm({
        title: `Delete the tag "${tag.name}"?`,
        description: "It is removed from its notes. The notes stay.",
        confirmLabel: "Delete tag",
        destructive: true,
      });
      if (!agreed) return;
      await organize(async () => {
        await deleteTag(tag.id);
        retagDrafts(tag.id, null);
        if (filters.tagId === tag.id) setTagFilter(null);
        toast.success(`Deleted the tag "${tag.name}".`);
      }, "The tag could not be deleted.");
    },
    [confirm, filters.tagId, organize, retagDrafts, setTagFilter]
  );

  const handleMergeTag = useCallback(
    async (tag: NoteTag, into: NoteTag) => {
      const agreed = await confirm({
        title: `Merge "${tag.name}" into "${into.name}"?`,
        description: `Its notes get "${into.name}", and "${tag.name}" is deleted.`,
        confirmLabel: "Merge",
      });
      if (!agreed) return;
      await organize(async () => {
        await mergeTag(tag.id, into.id);
        retagDrafts(tag.id, into.id);
        if (filters.tagId === tag.id) setTagFilter(into.id);
        toast.success(`Merged "${tag.name}" into "${into.name}".`);
      }, "The tags could not be merged.");
    },
    [confirm, filters.tagId, organize, retagDrafts, setTagFilter]
  );

  const [templates, setTemplates] = useState<NoteTemplate[]>([]);
  const [dailySettings, setDailySettings] = useState<DailyNoteSettings>({ folder_id: null, template_id: null });

  const loadTemplates = useCallback(async () => {
    try {
      const [loaded, settings] = await Promise.all([listTemplates(), getDailyNoteSettings()]);
      setTemplates(loaded);
      setDailySettings(settings);
    } catch {
      // The menu just stays empty; the actions report their own errors
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => void loadTemplates());
  }, [loadTemplates]);

  // Create or open a note on the server, then show it
  const openCreated = useCallback(
    async (make: () => Promise<NoteResponse>, fallback: string) => {
      let noteId: number | undefined;
      await organize(async () => {
        noteId = (await make()).id;
      }, fallback);
      if (noteId === undefined) return;
      setPhoneView("editor");
      await fetchNoteById(noteId);
    },
    [fetchNoteById, organize]
  );

  const handleOpenToday = useCallback(() => {
    void openCreated(async () => {
      const note = await openDailyNote(localIsoDate());
      await loadTemplates(); // the first daily note may have made the "Daily" folder the setting
      return note;
    }, "Today's note could not be opened.");
  }, [loadTemplates, openCreated]);

  const handleUseTemplate = useCallback(
    async (template: NoteTemplate) => {
      const title = await ask({
        title: `New note from "${template.name}"`,
        label: "Note title",
        defaultValue: template.name,
        confirmLabel: "Create note",
      });
      if (!title) return;
      void openCreated(
        () => createNoteFromTemplate(template.id, { date: localIsoDate(), title, folder_id: filters.folderId }),
        "The note could not be created from the template."
      );
    },
    [ask, filters.folderId, openCreated]
  );

  const handleSaveAsTemplate = useCallback(async () => {
    if (!selectedNote || !draft.content.trim()) return;
    const name = await ask({
      title: "Save as template",
      description: "New notes made from it start with this note's text. {{date}} and {{title}} are filled in.",
      label: "Template name",
      defaultValue: draft.title || selectedNote.title,
    });
    if (!name) return;
    createTemplate({ name, content: draft.content })
      .then(() => {
        toast.success(`Saved "${name}" as a template`);
        return loadTemplates();
      })
      .catch((caught: unknown) => toast.error(caught instanceof Error ? caught.message : "The template could not be saved."));
  }, [ask, draft.content, draft.title, loadTemplates, selectedNote]);

  const handleDeleteTemplate = useCallback(
    async (template: NoteTemplate) => {
      const agreed = await confirm({
        title: `Delete the template "${template.name}"?`,
        description: "Notes made from it are kept.",
        confirmLabel: "Delete template",
        destructive: true,
      });
      if (!agreed) return;
      await deleteTemplate(template.id)
        .then(loadTemplates)
        .then(() => toast.success(`Deleted the template "${template.name}".`))
        .catch((caught: unknown) => toast.error(caught instanceof Error ? caught.message : "The template could not be deleted."));
    },
    [confirm, loadTemplates]
  );

  const changeDailySettings = useCallback(
    (change: Partial<DailyNoteSettings>) => {
      updateDailyNoteSettings(change)
        .then((saved) => {
          setDailySettings(saved);
          toast.success("Daily notes updated");
        })
        .catch((caught: unknown) => toast.error(caught instanceof Error ? caught.message : "The setting could not be saved."));
    },
    []
  );

  const handleExport = useCallback(
    async (scope: "all" | "folder" | "note") => {
      try {
        const params =
          scope === "note" && selectedNoteId !== undefined
            ? { note_id: selectedNoteId }
            : scope === "folder" && filters.folderId !== null
              ? { folder_id: filters.folderId }
              : {};
        const blob = await exportNotesMarkdown(params);
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `cognolith-notes-${new Date().toISOString().slice(0, 10)}.zip`;
        link.click();
        URL.revokeObjectURL(url);
      } catch (caught) {
        toast.error(caught instanceof Error ? caught.message : "The export failed.");
      }
    },
    [filters.folderId, selectedNoteId]
  );

  const handleImport = useCallback(
    (file: File) => {
      void organize(async () => {
        const result = await importNotesMarkdown(file, filters.folderId);
        const skipped = result.skipped_count ? `, ${result.skipped_count} skipped` : "";
        toast(`Imported ${result.notes_created} ${result.notes_created === 1 ? "note" : "notes"}${skipped}`, {
          description: result.skipped
            .slice(0, 5)
            .map((item) => `${item.path}: ${item.reason}`)
            .join("\n") || undefined,
        });
      }, "The import failed.");
    },
    [filters.folderId, organize]
  );

  // The open note's own folder, not the folder filter: a note opened from "All notes" still lives somewhere
  const selectedFolderName = useMemo(() => {
    const folderId = selectedNote ? (selectedNote.folder_id ?? null) : filters.folderId;
    if (folderId === null) {
      return selectedNote ? "No folder" : "All notes";
    }

    return folders.find((folder) => folder.id === folderId)?.name ?? "Folder";
  }, [filters.folderId, folders, selectedNote]);

  const treeNotes = vaultNotes.length > 0 ? vaultNotes : notes;
  const headings = useMemo(() => extractMarkdownHeadings(draft.content), [draft.content]);
  const previewText = useMemo(() => markdownToPlainText(draft.content), [draft.content]);
  const wordCount = previewText.split(/\s+/).filter(Boolean).length;
  const wikiLinkTitles = useMemo(() => extractWikiLinkTitles(draft.content), [draft.content]);
  const linkedNotes = useMemo(
    () =>
      wikiLinkTitles
        .map((title) => treeNotes.find((note) => note.title.toLocaleLowerCase() === title.toLocaleLowerCase()))
        .filter((note): note is NoteResponse => Boolean(note)),
    [treeNotes, wikiLinkTitles]
  );
  const backlinks = useMemo(
    () =>
      selectedNote
        ? treeNotes.filter(
            (note) => note.id !== selectedNote.id && note.linked_note_ids.includes(selectedNote.id)
          )
        : [],
    [selectedNote, treeNotes]
  );

  const navigateToHeading = useCallback(
    (offset: number) => {
      window.dispatchEvent(new CustomEvent<number>("note-editor:navigate", { detail: offset }));
    },
    []
  );

  // Opening a note leaves the list as the reader set it, like a file explorer
  const selectNote = (note: NoteResponse) => {
    setSelectedNote(note);
    setPhoneView("editor");
  };

  const listTitle =
    filters.folderId === null ? "All notes" : (folders.find((folder) => folder.id === filters.folderId)?.name ?? "Folder");

  const saveState = hasConflict ? (
    <span className="text-warn">Not saved</span>
  ) : autoSaveError ? (
    <span className="text-danger">{autoSaveError}</span>
  ) : isSavingState ? (
    "Saving…"
  ) : lastSavedAt ? (
    <>
      <Check className="size-3" aria-hidden="true" />
      Saved
    </>
  ) : null;

  const details = selectedNote ? (
    <NoteDetails
      note={selectedNote}
      title={draft.title}
      folderName={selectedFolderName}
      wordCount={wordCount}
      headings={headings}
      linkTitles={wikiLinkTitles}
      linkedNotes={linkedNotes}
      backlinks={backlinks}
      onSelectNote={(note) => {
        setDetailsSheetOpen(false);
        setSelectedNote(note);
      }}
      onNavigateHeading={(offset) => {
        setDetailsSheetOpen(false);
        navigateToHeading(offset);
      }}
      className="h-full"
    />
  ) : null;

  return (
    <PagePanel className="md:h-[calc(100dvh-1rem-2px)]">
      {promptDialog}
      <div
        className={cn(
          "grid min-h-0 flex-1 grid-cols-1 transition-[grid-template-columns] duration-200",
          listOpen ? "md:grid-cols-[260px_minmax(0,1fr)]" : "md:grid-cols-[0_minmax(0,1fr)]",
          listOpen && detailsOpen && "wide:grid-cols-[288px_minmax(0,1fr)_280px]",
          listOpen && !detailsOpen && "wide:grid-cols-[288px_minmax(0,1fr)_0]",
          !listOpen && detailsOpen && "wide:grid-cols-[0_minmax(0,1fr)_280px]",
          !listOpen && !detailsOpen && "wide:grid-cols-[0_minmax(0,1fr)_0]"
        )}
      >
        <NoteListPane
          title={listTitle}
          folders={folders}
          notes={notes}
          tags={tags}
          isLoading={isLoading || isVaultLoading}
          selectedFolderId={filters.folderId}
          selectedNoteId={selectedNote?.id ?? null}
          selectedTagId={filters.tagId}
          hasSelectedNote={Boolean(selectedNote)}
          search={filters.search}
          templates={templates}
          dailySettings={dailySettings}
          onSearchChange={setSearch}
          onSelectFolder={setFolderFilter}
          onSelectNote={selectNote}
          onSelectTag={setTagFilter}
          onCreateNote={() => void handleCreateNote(filters.folderId)}
          onCreateFolder={(parentFolderId) => void handleCreateFolder(parentFolderId)}
          onRenameFolder={handleRenameFolder}
          onMoveFolder={handleMoveFolder}
          onDeleteFolder={handleDeleteFolder}
          onCreateTag={async () => {
            const name = await ask({ title: "New tag", label: "Tag name", confirmLabel: "Create" });
            if (!name) return;
            void createTag({ name, color: "#8c9590" });
          }}
          onRenameTag={handleRenameTag}
          onRecolorTag={handleRecolorTag}
          onMergeTag={handleMergeTag}
          onDeleteTag={handleDeleteTag}
          onOpenToday={handleOpenToday}
          onUseTemplate={handleUseTemplate}
          onSaveAsTemplate={handleSaveAsTemplate}
          onDeleteTemplate={handleDeleteTemplate}
          onSetDailyTemplate={(templateId) => changeDailySettings({ template_id: templateId })}
          onSetDailyFolder={(folderId) => changeDailySettings({ folder_id: folderId })}
          onExport={(scope) => void handleExport(scope)}
          onImport={handleImport}
          className={cn(
            "min-h-[calc(100dvh-7rem)] md:min-h-0 md:border-r md:border-border",
            phoneView === "editor" && "max-md:hidden",
            !listOpen && "md:invisible md:border-r-0"
          )}
        />

        <section
          aria-label="Editor"
          className={cn("flex min-h-0 min-w-0 flex-col bg-raised", phoneView === "list" && "max-md:hidden")}
        >
          <div className="sticky top-0 z-10 flex h-14 shrink-0 items-center gap-1.5 border-b border-border bg-raised pl-1.5 pr-2 md:static md:h-12 md:pl-3 md:pr-3">
            <Button variant="ghost" size="icon-lg" className="md:hidden" aria-label="Back to notes" onClick={() => setPhoneView("list")}>
              <ChevronLeft aria-hidden="true" />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              className="hidden text-mute md:inline-flex"
              aria-label={listOpen ? "Hide the note list" : "Show the note list"}
              aria-expanded={listOpen}
              onClick={() => setListOpen((open) => !open)}
            >
              <PanelLeft strokeWidth={1.75} aria-hidden="true" />
            </Button>
            <nav aria-label="Breadcrumb" className="flex min-w-0 flex-1 items-center gap-1.5 font-mono text-xs text-mute">
              <span className="hidden truncate md:inline">{selectedFolderName}</span>
              <span aria-hidden="true" className="hidden md:inline">
                /
              </span>
              <span className="truncate text-foreground">{selectedNote ? draft.title || "Untitled" : "No note open"}</span>
            </nav>
            {saveState ? (
              <span role="status" className="hidden items-center gap-1.5 font-mono text-[11.5px] text-mute sm:inline-flex">
                {saveState}
              </span>
            ) : null}
            {selectedNote ? (
              <>
                <Button variant="outline" className="hidden sm:inline-flex" onClick={() => setIsHistoryOpen(true)}>
                  <History aria-hidden="true" />
                  History
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="hidden text-mute wide:inline-flex"
                  aria-label={detailsOpen ? "Hide details" : "Show details"}
                  aria-expanded={detailsOpen}
                  onClick={() => setDetailsOpen(!detailsOpen)}
                >
                  <PanelRight strokeWidth={1.75} aria-hidden="true" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-lg"
                  className="text-mute md:size-7 wide:hidden"
                  aria-label="Note details"
                  onClick={() => setDetailsSheetOpen(true)}
                >
                  <Info strokeWidth={1.75} aria-hidden="true" />
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon-lg" className="text-mute md:size-7" aria-label="More actions">
                      <MoreHorizontal strokeWidth={1.75} aria-hidden="true" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-52">
                    <DropdownMenuItem className="sm:hidden" onSelect={() => setIsHistoryOpen(true)}>
                      <History aria-hidden="true" />
                      History
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => void handleExport("note")}>
                      <Download aria-hidden="true" />
                      Export as Markdown
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => void handleSaveAsTemplate()}>
                      <LayoutTemplate aria-hidden="true" />
                      Save as template
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" disabled={isDeleting} onSelect={() => void handleDeleteSelected()}>
                      <Trash2 aria-hidden="true" />
                      {isDeleting ? "Moving to trash…" : "Move to trash"}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </>
            ) : null}
          </div>

          {error ? (
            <p role="alert" className="flex items-center gap-3 border-b border-danger/30 bg-danger/10 px-5 py-2 text-danger">
              <span className="flex-1">{error}</span>
              <button type="button" onClick={clearError} className="font-medium underline-offset-2 hover:underline">
                Dismiss
              </button>
            </p>
          ) : null}

          {hasConflict ? (
            <div role="alert" className="flex flex-wrap items-center gap-2 border-b border-warn/30 bg-warn/10 px-5 py-2">
              <span className="flex-1">This note changed in another tab or device. Your latest edits are not saved.</span>
              <Button variant="outline" size="sm" onClick={() => void handleLoadLatest()}>
                Load latest
              </Button>
              <Button variant="outline" size="sm" onClick={() => void handleKeepMine()}>
                Keep mine
              </Button>
            </div>
          ) : null}

          <div className="flex min-h-0 flex-1 justify-center overflow-y-auto px-4 pb-8 pt-6 md:px-10 md:pt-11">
            {selectedNote ? (
              <NoteEditor
                note={selectedNote}
                title={draft.title}
                content={draft.content}
                selectedTagIds={draft.tagIds}
                tags={tags}
                wordCount={wordCount}
                onTitleChange={(title) => setDraftForSelectedNote((prev) => ({ ...prev, title }))}
                onContentChange={(content) => setDraftForSelectedNote((prev) => ({ ...prev, content }))}
                onToggleTag={(tagId) =>
                  setDraftForSelectedNote((prev) => ({
                    ...prev,
                    tagIds: prev.tagIds.includes(tagId) ? prev.tagIds.filter((id) => id !== tagId) : [...prev.tagIds, tagId],
                  }))
                }
              />
            ) : (
              <div className="flex max-w-sm flex-col items-center gap-3 self-center text-center text-mute">
                <p>
                  {isLoading || isVaultLoading || isCreatingNote ? "Opening your notes…" : "Pick a note from the list, or start a new one."}
                </p>
                {!(isLoading || isVaultLoading || isCreatingNote) ? (
                  <Button onClick={() => void handleCreateNote(filters.folderId)}>
                    <Plus aria-hidden="true" />
                    New note
                  </Button>
                ) : null}
              </div>
            )}
          </div>
          {selectedNote ? (
            <NoteHistory
              noteId={selectedNote.id}
              title={draft.title}
              content={draft.content}
              open={isHistoryOpen}
              onOpenChange={setIsHistoryOpen}
              onSaveVersion={handleSaveVersion}
              onRestore={handleRestoreVersion}
            />
          ) : null}
        </section>

        <div className={cn("hidden min-h-0 min-w-0 wide:block", detailsOpen ? "border-l border-border" : "invisible")}>
          {details}
        </div>
      </div>

      {/* Below 1100px the details pane becomes a bottom sheet, as on the phone board */}
      <Drawer open={detailsSheetOpen} onOpenChange={setDetailsSheetOpen}>
        <DrawerContent>
          <DrawerTitle className="sr-only">Note details</DrawerTitle>
          <DrawerDescription className="sr-only">Folder, dates, links and backlinks for this note.</DrawerDescription>
          <div className="min-h-0 overflow-y-auto">{details}</div>
        </DrawerContent>
      </Drawer>
    </PagePanel>
  );
}
