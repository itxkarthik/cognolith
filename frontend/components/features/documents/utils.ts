export function formatDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "Unknown date";
  }

  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function formatBytes(bytes: number) {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return "-";
  }

  if (bytes < 1024) {
    return `${bytes} B`;
  }

  const kb = bytes / 1024;
  if (kb < 1024) {
    return `${kb.toFixed(1)} KB`;
  }

  const mb = kb / 1024;
  if (mb < 1024) {
    return `${mb.toFixed(1)} MB`;
  }

  const gb = mb / 1024;
  return `${gb.toFixed(1)} GB`;
}

export function getStatusClasses(status: string) {
  switch (status.toLowerCase()) {
    case "completed":
      return "border-sage/40 bg-sage/10 text-sage";
    case "processing":
      return "border-warn/40 bg-warn/10 text-warn";
    case "failed":
      return "border-danger/40 bg-danger/10 text-danger";
    case "deleted":
      return "border-[rgba(15,0,0,0.18)] bg-accent text-muted-foreground";
    default:
      return "border-[rgba(15,0,0,0.18)] bg-accent text-muted-foreground";
  }
}

export function formatFileType(fileType: string) {
  if (!fileType) {
    return "Unknown";
  }

  const normalized = fileType.startsWith(".") ? fileType.slice(1) : fileType;
  return normalized.toUpperCase();
}

export const NOT_SEARCHABLE_MESSAGE =
  "Chat and search can't use this document yet: its embeddings could not be generated. They are retried on your next search or chat.";
