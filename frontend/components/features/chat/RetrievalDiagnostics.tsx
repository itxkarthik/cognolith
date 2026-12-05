export function RetrievalDiagnostics({ metadata }: { metadata?: Record<string, unknown> | null }) {
  const retrieval = metadata?.retrieval;
  if (!retrieval || typeof retrieval !== "object") return null;
  const details = retrieval as Record<string, unknown>;
  return (
    <details className="font-mono text-[11.5px] text-mute">
      <summary className="-ml-2 w-fit cursor-pointer rounded-md px-2 py-1 hover:bg-subtle hover:text-foreground">Retrieval details</summary>
      <dl className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-md border border-border p-2.5">
        <dt>Mode</dt>
        <dd className="text-foreground">{String(details.mode ?? "unknown")}</dd>
        <dt>Query</dt>
        <dd className="break-words text-foreground">{String(details.retrieval_query ?? "Direct")}</dd>
        <dt>Sources</dt>
        <dd className="text-foreground">{String(details.selected ?? 0)}</dd>
        <dt>Context</dt>
        <dd className="text-foreground">{String(details.context_characters ?? 0)} characters</dd>
      </dl>
    </details>
  );
}
