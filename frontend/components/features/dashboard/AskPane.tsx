"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { createChatSession } from "@/lib/api/chat";
import type { AIReadiness } from "@/lib/api/health";
import { cn } from "@/lib/utils/cn";

/** What to tell the user when answers can't run yet; null when the local model is ready. */
export function modelProblem(readiness: AIReadiness | null): { title: string; body: string; command: string | null } | null {
  if (!readiness) return null;
  if (readiness.dependencies.ollama === "down") {
    return {
      title: "Ollama isn't reachable",
      body: "Search still matches titles and text. Start Ollama to get answers and index documents.",
      command: "ollama serve",
    };
  }
  const missing = readiness.ai.missing_models[0];
  if (!missing) return null;
  return {
    title: "No local model installed",
    body: "Search still matches titles and text. Answers and document indexing need a model in Ollama.",
    command: `ollama pull ${missing}`,
  };
}

export function AskPane({
  readiness,
  suggestions,
  className,
}: {
  readiness: AIReadiness | null;
  suggestions: string[];
  className?: string;
}) {
  const router = useRouter();
  const [question, setQuestion] = useState("");
  const [isStarting, setIsStarting] = useState(false);
  const problem = modelProblem(readiness);

  const ask = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || isStarting) return;
    setIsStarting(true);
    try {
      const session = await createChatSession({ title: trimmed.slice(0, 80) });
      router.push(`/dashboard/chat/${session.id}?ask=${encodeURIComponent(trimmed)}`);
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "The chat could not be started.");
      setIsStarting(false);
    }
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void ask(question);
  };

  const copyCommand = async (command: string) => {
    try {
      await navigator.clipboard.writeText(command);
      toast.success("Copied");
    } catch {
      toast.error("Copy failed. Select the command and copy it yourself.");
    }
  };

  return (
    <aside aria-label="Ask your workspace" className={cn("flex min-w-0 flex-col bg-raised", className)}>
      <div className="flex h-11 items-center border-b border-border px-5">
        <h2 className="text-[13.5px] font-semibold">Ask your workspace</h2>
      </div>
      <form onSubmit={submit} className="flex flex-col gap-2 px-5 pb-2 pt-4">
        <label htmlFor="dashboard-ask" className="sr-only">
          Question
        </label>
        <Input
          id="dashboard-ask"
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          placeholder="Ask anything about your notes"
          disabled={isStarting}
          enterKeyHint="send"
          className="bg-panel"
        />
        <span className="font-mono text-[11.5px] leading-4 text-mute">
          {isStarting ? "Starting a chat…" : "Answers cite the notes they came from."}
        </span>
      </form>
      <div className="flex flex-col px-2.5 py-1">
        {suggestions.map((suggestion) => (
          <button
            key={suggestion}
            type="button"
            onClick={() => void ask(suggestion)}
            disabled={isStarting}
            className="flex h-[34px] items-center gap-2.5 rounded-md px-2.5 text-left hover:bg-subtle disabled:opacity-50"
          >
            <span aria-hidden="true" className="font-mono text-mute">
              →
            </span>
            <span className="truncate">{suggestion}</span>
          </button>
        ))}
      </div>
      <div className="flex-1" />
      {problem ? (
        <div className="m-5 mt-4 flex flex-col gap-2.5 rounded-lg border border-border bg-panel p-3.5">
          <div className="flex items-center gap-2">
            <span aria-hidden="true" className="size-1.5 rounded-full bg-danger" />
            <strong className="font-semibold">{problem.title}</strong>
          </div>
          <p className="text-mute">{problem.body}</p>
          {problem.command ? (
            <div className="flex h-[34px] items-center gap-2 rounded-md border border-border bg-background pl-2.5 pr-1.5 font-mono text-xs">
              <span aria-hidden="true" className="text-mute">
                $
              </span>
              <code className="flex-1 truncate">{problem.command}</code>
              <Button type="button" variant="outline" size="xs" onClick={() => void copyCommand(problem.command!)}>
                Copy
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </aside>
  );
}
