import { NextRequest, NextResponse } from "next/server";

interface ErrorPayload {
	message: string;
	stack?: string;
	componentStack?: string;
	timestamp: string;
	userAgent: string;
	url: string;
}

/** Client errors from ErrorBoundary go to this server's log only: nothing leaves the machine. */
export async function POST(request: NextRequest) {
	try {
		const payload: ErrorPayload = await request.json();

		// Anyone can post here, so each field is cut short to keep a flood out of the log
		const clip = (value: unknown) => String(value ?? "").slice(0, 500);
		console.error("[Client Error Report]", {
			message: clip(payload.message),
			timestamp: clip(payload.timestamp).slice(0, 40),
			url: clip(payload.url),
		});

		return NextResponse.json(
			{ success: true, id: Date.now() },
			{ status: 200 }
		);
	} catch (error) {
		console.error("[Error Reporting Failed]", error);
		return NextResponse.json(
			{ error: "Failed to report error" },
			{ status: 500 }
		);
	}
}
