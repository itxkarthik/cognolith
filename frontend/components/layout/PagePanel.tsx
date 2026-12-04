import type { ReactNode } from "react";

import { cn } from "@/lib/utils/cn";

/**
 * A page's content inside the shell's panel (SidebarInset draws the border and corners).
 * Pages split it into columns themselves (list, editor, details).
 */
export function PagePanel({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("flex min-h-[100dvh] flex-1 flex-col md:min-h-[calc(100dvh-1rem-2px)] md:overflow-hidden", className)}>
      {children}
    </div>
  );
}

/**
 * A panel's 48px header (56px and sticky on phones, where it is the page's top bar).
 * `title` is the page heading; `actions` sit at the right.
 */
export function PageHeader({
  title,
  actions,
  leading,
  crumb = false,
  className,
}: {
  title: ReactNode;
  actions?: ReactNode;
  leading?: ReactNode;
  /** Render the title as a quiet mono breadcrumb when the page has its own heading below */
  crumb?: boolean;
  className?: string;
}) {
  return (
    <header
      className={cn(
        "sticky top-0 z-10 flex h-14 shrink-0 items-center gap-2 border-b border-border bg-background pl-4 pr-1.5 md:static md:h-12 md:bg-transparent md:pl-5 md:pr-3",
        className
      )}
    >
      {leading}
      {crumb ? (
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-mute">{title}</span>
      ) : (
        <h1 className="min-w-0 flex-1 truncate text-[17px] font-semibold tracking-[-0.01em] md:text-[13.5px] md:tracking-normal">{title}</h1>
      )}
      {actions ? <div className="flex shrink-0 items-center gap-1.5">{actions}</div> : null}
    </header>
  );
}
