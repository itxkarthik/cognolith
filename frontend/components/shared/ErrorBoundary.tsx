"use client";

import type { ReactNode } from "react";
import { Component } from "react";
import { toast } from "sonner";

import { ErrorFallback, type ErrorType, getErrorType } from "./ErrorFallback";

/** Sends an error to the app's /api/errors log. Never throws: reporting must not cause a second error. */
export async function reportClientError(error: unknown, componentStack?: string | null): Promise<void> {
	const err = error instanceof Error ? error : new Error(String(error));
	try {
		await fetch("/api/errors", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				message: err.message,
				stack: err.stack,
				componentStack: componentStack ?? undefined,
				timestamp: new Date().toISOString(),
				userAgent: navigator.userAgent,
				url: window.location.href,
			}),
		});
	} catch {
		// Reporting is best-effort
	}
}

interface ErrorBoundaryProps {
	children: ReactNode;
	fallback?: ReactNode;
	onError?: (error: Error, errorInfo: React.ErrorInfo) => void;
	level?: "page" | "section" | "component";
	showDetails?: boolean;
}

interface ErrorBoundaryState {
	hasError: boolean;
	error?: Error;
	errorType?: ErrorType;
}

/**
 * Error Boundary Component
 *
 * Catches rendering errors and displays fallback UI with recovery options.
 * Supports multiple error types and error reporting.
 *
 * @param level - 'page' (full screen), 'section' (major component), 'component' (inline)
 * @param onError - Callback for error reporting/logging
 * @param showDetails - Show error details in development mode
 *
 * @example
 * <ErrorBoundary level="section" onError={reportToSentry}>
 *   <Dashboard />
 * </ErrorBoundary>
 */
export class ErrorBoundary extends Component<
	ErrorBoundaryProps,
	ErrorBoundaryState
> {
	public constructor(props: ErrorBoundaryProps) {
		super(props);
		this.state = { hasError: false };
	}

	public static getDerivedStateFromError(error: Error): ErrorBoundaryState {
		const errorType = getErrorType(error);
		return { hasError: true, error, errorType };
	}

	public componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void {
		// Log to console in development
		console.error("ErrorBoundary captured:", error);
		console.error("Component Stack:", errorInfo.componentStack);

		// Call optional error handler for reporting/analytics
		if (this.props.onError) {
			this.props.onError(error, errorInfo);
		}

		// Log to external service in production
		if (process.env.NODE_ENV === "production") {
			void reportClientError(error, errorInfo.componentStack);
		}
	}

	private readonly reset = (): void => {
		this.setState({ hasError: false, error: undefined, errorType: undefined });
	};

	private readonly handleReport = (): void => {
		if (this.state.error) {
			void reportClientError(this.state.error).then(() => toast.success("Error report sent"));
		}
	};

	private readonly renderMinimalError = (): ReactNode => {
		return (
			<div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-danger/25 bg-raised px-4 py-3">
				<p className="flex-1 text-danger">This part couldn&apos;t load.</p>
				<button type="button" onClick={this.reset} className="font-medium text-sage hover:underline">
					Try again
				</button>
			</div>
		);
	};

	public render(): ReactNode {
		if (this.state.hasError) {
			// Custom fallback if provided
			if (this.props.fallback) {
				return this.props.fallback;
			}

			// Component level - minimal error display
			if (this.props.level === "component") {
				return this.renderMinimalError();
			}

			// Section or page level - full error UI
			if (this.state.error) {
				return (
					<ErrorFallback
						error={this.state.error}
						type={this.state.errorType}
						onReset={this.reset}
						onReport={this.handleReport}
					/>
				);
			}
		}

		return this.props.children;
	}
}
