"use client";

import { TriangleAlert } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { getUserAISettings, updateUserAISettings } from "@/lib/api/settings";
import type { UserAISettings } from "@/types";

import { SettingsGroup, SettingsRow, StatusPill } from "./SettingsRows";

function formatModelSize(bytes: number): string {
  if (bytes <= 0) return "size unknown";
  const gigabytes = bytes / 1024 ** 3;
  return gigabytes >= 1 ? `${gigabytes.toFixed(1)} GB` : `${Math.round(bytes / 1024 ** 2)} MB`;
}

/** Which installed Ollama model answers chats, and retrieval diagnostics. Saves on change. */
export function AIModelSettings() {
  const [settings, setSettings] = useState<UserAISettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      setSettings(await getUserAISettings());
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "AI settings could not be loaded.");
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => void load());
  }, [load]);

  const save = async (change: Partial<Pick<UserAISettings, "llm_model" | "rag_diagnostics_enabled">>) => {
    if (!settings) return;
    const previous = settings;
    setSettings({ ...settings, ...change });
    setIsSaving(true);
    try {
      setSettings(
        await updateUserAISettings({
          llm_model: change.llm_model ?? settings.llm_model,
          rag_diagnostics_enabled: change.rag_diagnostics_enabled ?? settings.rag_diagnostics_enabled,
        })
      );
    } catch (caught) {
      setSettings(previous);
      toast.error(caught instanceof Error ? caught.message : "The change could not be saved.");
    } finally {
      setIsSaving(false);
    }
  };

  if (error) {
    return (
      <div role="alert" className="flex items-center gap-3 text-danger">
        {error}
        <Button variant="outline" size="sm" onClick={() => void load()}>
          Try again
        </Button>
      </div>
    );
  }

  if (!settings) {
    return (
      <div aria-busy="true" aria-label="Loading AI settings" className="flex flex-col gap-2">
        <Skeleton className="h-3 w-16" />
        <Skeleton className="h-40 w-full rounded-lg" />
      </div>
    );
  }

  const installed = settings.available_models.some((model) => model.name === settings.llm_model);
  const pull = `ollama pull ${settings.llm_model}`;

  return (
    <>
      {!settings.ollama_available || !installed ? (
        <div role="status" className="flex gap-3 rounded-lg border border-warn/20 bg-warn/10 px-4 py-3.5">
          <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warn" strokeWidth={1.75} />
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <span>
              <b className="font-medium">{settings.ollama_available ? "The chat model isn't installed." : "Ollama isn't reachable."}</b>{" "}
              {settings.ollama_available ? "Chat needs it. Search and notes work without it." : "Start Ollama on this server. Search and notes work without it."}
            </span>
            {settings.ollama_available ? (
              <div className="flex items-center gap-2">
                <code className="min-w-0 flex-1 truncate rounded-md border border-border bg-panel px-2.5 py-1.5 font-mono text-xs">{pull}</code>
                <Button variant="outline" size="sm" onClick={() => void navigator.clipboard?.writeText(pull).then(() => toast.success("Copied"))}>
                  Copy
                </Button>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      <SettingsGroup title="Models">
        <SettingsRow label="Chat model" hint="Answers questions in Chat. Runs through Ollama on this server." htmlFor="chat-model">
          <Select value={settings.llm_model} onValueChange={(value) => void save({ llm_model: value })} disabled={isSaving || settings.available_models.length === 0}>
            <SelectTrigger id="chat-model" className="h-[30px] w-full sm:w-56">
              <SelectValue placeholder="No models installed" />
            </SelectTrigger>
            <SelectContent>
              {installed ? null : (
                <SelectItem value={settings.llm_model} disabled>
                  {settings.llm_model} · not installed
                </SelectItem>
              )}
              {settings.available_models.map((model) => (
                <SelectItem key={model.name} value={model.name}>
                  {model.name} · {formatModelSize(model.size)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingsRow>
        <SettingsRow label="Embedding model" hint="Turns notes and documents into vectors for search by meaning. Set on the server.">
          <span className="font-mono text-xs text-mute">{settings.embedding_model}</span>
        </SettingsRow>
        <SettingsRow label="Ollama">
          {settings.ollama_available ? (
            <StatusPill dot>Reachable</StatusPill>
          ) : (
            <StatusPill tone="danger" dot>
              Not reachable
            </StatusPill>
          )}
          <Button variant="ghost" size="sm" onClick={() => void load()}>
            Check again
          </Button>
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup title="Answers">
        <SettingsRow label="Retrieval details" hint="Show which sources and how much context each answer used." htmlFor="rag-diagnostics">
          <Switch
            id="rag-diagnostics"
            checked={settings.rag_diagnostics_enabled}
            disabled={isSaving}
            onCheckedChange={(checked) => void save({ rag_diagnostics_enabled: checked })}
          />
        </SettingsRow>
      </SettingsGroup>
    </>
  );
}
