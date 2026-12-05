"use client";

import { useCallback, useRef, useState, type FormEvent, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

export type TextPromptOptions = {
  title: string;
  description?: string;
  label?: string;
  defaultValue?: string;
  placeholder?: string;
  confirmLabel?: string;
  // Lets an empty answer through as "" (e.g. to clear a value) instead of disabling Save
  allowEmpty?: boolean;
  // A yes/no question: no text field, and a red button for a delete
  question?: boolean;
  destructive?: boolean;
};

export type ConfirmOptions = Omit<TextPromptOptions, "label" | "defaultValue" | "placeholder" | "allowEmpty" | "question">;

type Pending = TextPromptOptions & { resolve: (value: string | null) => void };

/** The dialog's answer for what was typed: trimmed, or null if empty and not allowEmpty. */
export function promptAnswer(typed: string, allowEmpty = false): string | null {
  const trimmed = typed.trim();
  return trimmed || allowEmpty ? trimmed : null;
}

/**
 * In-app replacements for window.prompt and window.confirm: `ask(options)` opens a dialog and resolves to
 * the trimmed text, or null when it is cancelled (or left empty, unless allowEmpty); `confirm(options)`
 * resolves to whether the reader agreed. Render `dialog` once.
 */
export function useTextPrompt(): {
  ask: (options: TextPromptOptions) => Promise<string | null>;
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  dialog: ReactNode;
} {
  const [pending, setPending] = useState<Pending | null>(null);
  const [value, setValue] = useState("");
  const pendingRef = useRef<Pending | null>(null);

  const finish = useCallback((result: string | null) => {
    pendingRef.current?.resolve(result);
    pendingRef.current = null;
    setPending(null);
  }, []);

  const ask = useCallback((options: TextPromptOptions) => {
    // A prompt still open is answered with null before the next one replaces it
    pendingRef.current?.resolve(null);
    return new Promise<string | null>((resolve) => {
      const next = { ...options, resolve };
      pendingRef.current = next;
      setValue(options.defaultValue ?? "");
      setPending(next);
    });
  }, []);

  const confirm = useCallback(
    async (options: ConfirmOptions) => (await ask({ ...options, question: true, allowEmpty: true })) !== null,
    [ask]
  );

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const answer = promptAnswer(value, pending?.allowEmpty);
    if (answer !== null) finish(answer);
  };

  const dialog = (
    <Dialog open={pending !== null} onOpenChange={(open) => (open ? undefined : finish(null))}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={onSubmit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>{pending?.title}</DialogTitle>
            {pending?.description ? <DialogDescription>{pending.description}</DialogDescription> : null}
          </DialogHeader>
          {pending?.question ? null : (
            <label className="block space-y-1.5 text-sm">
              <span className="text-muted-foreground">{pending?.label ?? "Name"}</span>
              <Input
                autoFocus
                value={value}
                placeholder={pending?.placeholder}
                onChange={(event) => setValue(event.target.value)}
                onFocus={(event) => event.currentTarget.select()}
              />
            </label>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => finish(null)}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant={pending?.destructive ? "destructive" : "default"}
              disabled={promptAnswer(value, pending?.allowEmpty) === null}
            >
              {pending?.confirmLabel ?? "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );

  return { ask, confirm, dialog };
}
