"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";

/** Appearance choices kept on this device only, like the sidebar's open state. */
export const PREFERENCES = {
  editorSize: { key: "cognolith-editor-size", values: ["14", "15", "17"], fallback: "15" },
  density: { key: "cognolith-density", values: ["comfortable", "compact"], fallback: "comfortable" },
  keepDetails: { key: "cognolith-keep-details", values: ["on", "off"], fallback: "on" },
  openToday: { key: "cognolith-open-today", values: ["off", "on"], fallback: "off" },
} as const;

export type PreferenceName = keyof typeof PREFERENCES;
export type PreferenceValue<N extends PreferenceName> = (typeof PREFERENCES)[N]["values"][number];

const CHANGE_EVENT = "cognolith-preferences-change";

function subscribe(callback: () => void) {
  window.addEventListener("storage", callback);
  window.addEventListener(CHANGE_EVENT, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(CHANGE_EVENT, callback);
  };
}

/** The stored value, or the fallback when it's missing or no longer one of the choices. */
export function readPreference<N extends PreferenceName>(name: N, stored: string | null): PreferenceValue<N> {
  const { values, fallback } = PREFERENCES[name];
  return (values as readonly string[]).includes(stored ?? "") ? (stored as PreferenceValue<N>) : fallback;
}

export function usePreference<N extends PreferenceName>(name: N): [PreferenceValue<N>, (value: PreferenceValue<N>) => void] {
  const { key, fallback } = PREFERENCES[name];
  const value = useSyncExternalStore(
    subscribe,
    () => readPreference(name, window.localStorage.getItem(key)),
    () => fallback
  );
  const setValue = useCallback(
    (next: PreferenceValue<N>) => {
      window.localStorage.setItem(key, next);
      window.dispatchEvent(new Event(CHANGE_EVENT));
    },
    [key]
  );
  return [value, setValue];
}

const OPEN_FOLDERS_KEY = "cognolith-open-folders";

/** Folder ids stored as "3,7": anything that isn't a positive whole number is dropped. */
export function parseOpenFolders(stored: string | null): Set<number> {
  return new Set((stored ?? "").split(",").map(Number).filter((id) => Number.isInteger(id) && id > 0));
}

/** The sidebar tree's open folders, kept on this device so they survive a refresh. */
export function useOpenFolders(): [Set<number>, (next: Set<number>) => void] {
  const stored = useSyncExternalStore(
    subscribe,
    () => window.localStorage.getItem(OPEN_FOLDERS_KEY) ?? "",
    () => ""
  );
  const open = useMemo(() => parseOpenFolders(stored), [stored]);
  const setOpen = useCallback((next: Set<number>) => {
    window.localStorage.setItem(OPEN_FOLDERS_KEY, [...next].join(","));
    window.dispatchEvent(new Event(CHANGE_EVENT));
  }, []);
  return [open, setOpen];
}
