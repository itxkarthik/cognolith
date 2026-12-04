import type { ReactNode } from "react";

import { cn } from "@/lib/utils/cn";

/** A titled card of settings rows (mono heading above, rows separated by hairlines). */
export function SettingsGroup({
  title,
  action,
  danger = false,
  children,
}: {
  title: string;
  action?: ReactNode;
  danger?: boolean;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <div className="flex min-h-[26px] items-center gap-2">
        <h2 className={cn("flex-1 font-mono text-[11px] font-medium tracking-[0.02em] text-mute", danger && "text-danger")}>{title.toUpperCase()}</h2>
        {action}
      </div>
      <div className={cn("rounded-lg border border-border bg-raised [&>*+*]:border-t [&>*+*]:border-border", danger && "border-danger/25")}>{children}</div>
    </section>
  );
}

/** One setting: label and hint on the left, its control on the right (wraps under on phones). */
export function SettingsRow({
  label,
  hint,
  htmlFor,
  leading,
  children,
  className,
}: {
  label: ReactNode;
  hint?: ReactNode;
  htmlFor?: string;
  leading?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  const Label = htmlFor ? "label" : "div";
  return (
    <div className={cn("flex flex-wrap items-center gap-x-6 gap-y-3 px-4 py-3.5", className)}>
      {leading}
      <Label htmlFor={htmlFor} className="flex min-w-[12rem] flex-1 flex-col">
        <span className="font-medium">{label}</span>
        {hint ? <span className="text-[12.5px] leading-[18px] text-mute">{hint}</span> : null}
      </Label>
      {children}
    </div>
  );
}

/** A small rounded status label, e.g. "On" or "This device". */
export function StatusPill({ tone = "sage", dot = false, children }: { tone?: "sage" | "danger" | "mute"; dot?: boolean; children: ReactNode }) {
  return (
    <span
      className={cn(
        "inline-flex h-[22px] shrink-0 items-center gap-1.5 rounded-full px-2 font-mono text-[11.5px]",
        tone === "sage" && "bg-sage-soft text-sage",
        tone === "danger" && "bg-danger/10 text-danger",
        tone === "mute" && "bg-subtle text-mute"
      )}
    >
      {dot ? <span aria-hidden="true" className="size-1.5 rounded-full bg-current" /> : null}
      {children}
    </span>
  );
}
