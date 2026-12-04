"use client";

import { type FormEvent, useState } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { NoteFolder } from "@/types";

interface SaveAsNotePayload {
  title?: string | null;
  folder_id?: number | null;
}

interface SaveAsNoteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultTitle?: string | null;
  folders: NoteFolder[];
  isSaving: boolean;
  onSave: (payload: SaveAsNotePayload) => Promise<void>;
}

/** Saves the whole conversation as a note, with a title and an optional folder. */
export function SaveAsNote({ open, onOpenChange, defaultTitle, folders, isSaving, onSave }: SaveAsNoteProps) {
  const [title, setTitle] = useState<string | null>(null);
  const [folderId, setFolderId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const effectiveTitle = title ?? defaultTitle ?? "";

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    try {
      await onSave({ title: effectiveTitle.trim() || undefined, folder_id: folderId ? Number(folderId) : undefined });
      setTitle(null);
      onOpenChange(false);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The chat could not be saved as a note.");
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>Save as a note</DialogTitle>
            <DialogDescription>The questions and answers become one Markdown note.</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="chat-note-title" className="font-medium">
              Title
            </label>
            <Input id="chat-note-title" value={effectiveTitle} onChange={(event) => setTitle(event.target.value)} placeholder="Note title" />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="chat-note-folder" className="font-medium">
              Folder
            </label>
            <select
              id="chat-note-folder"
              value={folderId}
              onChange={(event) => setFolderId(event.target.value)}
              className="h-9 rounded-md border border-border bg-raised px-2.5 text-[13px] focus-visible:border-sage/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sage/25"
            >
              <option value="">No folder</option>
              {folders.map((folder) => (
                <option key={folder.id} value={folder.id}>
                  {folder.name}
                </option>
              ))}
            </select>
          </div>
          {error ? (
            <p role="alert" className="text-danger">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={isSaving}>
              {isSaving ? "Saving…" : "Save note"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
