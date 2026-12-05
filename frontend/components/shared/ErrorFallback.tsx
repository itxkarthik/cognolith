"use client";

import Link from "next/link";
import { RotateCcw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils/cn";

export type ErrorType = "render" | "api" | "auth" | "network" | "permission" | "unknown";

interface ErrorFallbackProps {
	/** Whatever was thrown: Next passes `unknown`, and a thrown value need not be an Error */
	error: unknown;
	type?: ErrorType;
	onReset: () => void;
	onReport?: () => void;
	/** Defaults to a full-screen layout; pass classes to sit inside a page panel instead */
	className?: string;
}

/** Determines the error type from the error message. */
export function getErrorType(error: unknown): ErrorType {
	const message = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();

	if (message.includes("401") || message.includes("unauthorized")) return "auth";
	if (message.includes("403") || message.includes("forbidden")) return "permission";
	if (/\b[45]\d\d\b/.test(message)) return "api";
	if (message.includes("network") || message.includes("fetch")) return "network";
	if (message.includes("render")) return "render";
	return "unknown";
}

const COPY: Record<ErrorType, { title: string; description: string }> = {
	render: { title: "This page couldn't load", description: "Something broke while showing it. Try again, or go back home." },
	api: { title: "The server ran into a problem", description: "Your notes are safe. Try again in a moment." },
	auth: { title: "You're signed out", description: "Your session expired. Sign in again to carry on." },
	network: { title: "Can't reach the server", description: "Check that Cognolith is running and your connection is up, then try again." },
	permission: { title: "You can't open this", description: "This item belongs to another account or was removed." },
	unknown: { title: "Something went wrong", description: "Try again. If it keeps happening, report it from the Support page." },
};

/** The fallback shown by error boundaries, in the app's own palette for both themes. */
export function ErrorFallback({ error, type, onReset, onReport, className }: ErrorFallbackProps) {
	const copy = COPY[type ?? getErrorType(error)];
	const digest = error instanceof Error && "digest" in error ? String(error.digest) : null;

	return (
		<div role="alert" className={cn("flex min-h-[100dvh] items-center justify-center bg-background px-5", className)}>
			<div className="flex w-full max-w-[360px] flex-col">
				{digest ? <p className="font-mono text-[11.5px] text-mute">Error ref {digest}</p> : null}
				<h1 className="mt-1.5 text-2xl font-semibold tracking-[-0.025em]">{copy.title}</h1>
				<p className="mt-1.5 text-mute">{copy.description}</p>

				{process.env.NODE_ENV === "development" && error instanceof Error ? (
					<details className="mt-4">
						<summary className="cursor-pointer font-mono text-[11.5px] text-mute hover:text-foreground">Error details</summary>
						<pre className="mt-2 max-h-40 overflow-auto rounded-md border border-border bg-raised p-3 font-mono text-xs text-mute">
							{error.message}
							{error.stack ? `\n\n${error.stack}` : null}
						</pre>
					</details>
				) : null}

				<div className="mt-6 flex flex-wrap gap-2">
					<Button onClick={onReset}>
						<RotateCcw aria-hidden="true" />
						Try again
					</Button>
					<Button asChild variant="outline">
						<Link href="/">Go home</Link>
					</Button>
					{onReport ? (
						<Button variant="ghost" onClick={onReport}>
							Send error report
						</Button>
					) : null}
				</div>
			</div>
		</div>
	);
}
