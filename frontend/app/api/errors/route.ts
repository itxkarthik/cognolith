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

		console.error("[Client Error Report]", {
			message: payload.message,
			timestamp: payload.timestamp,
			url: payload.url,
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
