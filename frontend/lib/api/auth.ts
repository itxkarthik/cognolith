import { apiConfig } from "@/config/api";
import { apiClient } from "@/lib/api/client";
import type {
	LoginRequest,
	MessageResponse,
	RegisterRequest,
	TokenResponse,
	User,
	VerificationChallenge,
	ResendVerificationResponse,
} from "@/types";
import { APIRequestError } from "@/lib/api/client";
import { clearConflictDrafts } from "@/lib/utils/conflictDrafts";
import { requestQueue } from "@/lib/utils/requestQueue";

export async function login(payload: LoginRequest): Promise<TokenResponse> {
	const body = new URLSearchParams();
	body.set("username", payload.email);
	body.set("password", payload.password);

	try {
		const response = await apiClient.post<TokenResponse>(
			apiConfig.endpoints.login,
			body,
			{
				headers: {
					"Content-Type": "application/x-www-form-urlencoded",
				},
			}
		);
		return response.data;
	} catch (error) {
		if (error instanceof APIRequestError) {
			throw error;
		}
		throw new APIRequestError("Failed to login", {
			errorCode: "LOGIN_FAILED",
		});
	}
}

// The challenge from a sign-in whose password was right but needs a code too, else null
export function twoFactorChallengeFrom(error: unknown): string | null {
	if (!(error instanceof APIRequestError) || error.errorCode !== "two_factor_required") return null;
	const challenge = error.details?.find((item) => item.code === "two_factor_challenge")?.value;
	return typeof challenge === "string" ? challenge : null;
}

// Finishes a sign-in that answered "two_factor_required"; the code may be a recovery code
export async function completeTwoFactorLogin(challenge: string, code: string): Promise<TokenResponse> {
	const response = await apiClient.post<TokenResponse>("/login/2fa", { challenge, code });
	return response.data;
}

export interface SignInSession {
	id: string;
	user_agent: string | null;
	ip_address: string | null;
	signed_in_at: string;
	last_used_at: string;
	expires_at: string;
	current: boolean;
}

export async function listSignInSessions(): Promise<SignInSession[]> {
	const response = await apiClient.get<SignInSession[]>("/auth/sessions");
	return response.data;
}

export async function revokeSignInSession(id: string): Promise<void> {
	await apiClient.delete(`/auth/sessions/${encodeURIComponent(id)}`);
}

export interface TwoFactorStatus {
	enabled: boolean;
	recovery_codes_left: number;
}

export async function getTwoFactorStatus(): Promise<TwoFactorStatus> {
	const response = await apiClient.get<TwoFactorStatus>("/auth/2fa");
	return response.data;
}

export interface TwoFactorSetup {
	secret: string;
	otpauth_uri: string;
	/** The otpauth link as a QR code, an SVG data URI drawn by the server */
	qr_svg: string;
}

export async function startTwoFactorSetup(password: string): Promise<TwoFactorSetup> {
	const response = await apiClient.post<TwoFactorSetup>("/auth/2fa/setup", { password });
	return response.data;
}

export async function enableTwoFactor(code: string): Promise<string[]> {
	const response = await apiClient.post<{ recovery_codes: string[] }>("/auth/2fa/enable", { code });
	return response.data.recovery_codes;
}

export async function disableTwoFactor(password: string, code: string): Promise<void> {
	await apiClient.post("/auth/2fa/disable", { password, code });
}

export async function regenerateRecoveryCodes(code: string): Promise<string[]> {
	const response = await apiClient.post<{ recovery_codes: string[] }>("/auth/2fa/recovery-codes", { code });
	return response.data.recovery_codes;
}

export async function register(payload: RegisterRequest): Promise<VerificationChallenge> {
	try {
		const response = await apiClient.post<VerificationChallenge>(apiConfig.endpoints.register, payload);
		return response.data;
	} catch (error) {
		if (error instanceof APIRequestError) {
			throw error;
		}
		throw new APIRequestError("Failed to register", {
			errorCode: "REGISTER_FAILED",
		});
	}
}

export async function verifyEmail(email: string, code: string): Promise<TokenResponse> {
	const response = await apiClient.post<TokenResponse>(apiConfig.endpoints.verifyEmail, {
		email,
		code,
	});
	return response.data;
}

export async function resendVerification(email: string): Promise<ResendVerificationResponse> {
	const response = await apiClient.post<ResendVerificationResponse>(
		apiConfig.endpoints.resendVerification,
		{ email }
	);
	return response.data;
}

export async function requestPasswordReset(email: string): Promise<MessageResponse> {
	const response = await apiClient.post<MessageResponse>(apiConfig.endpoints.requestPasswordReset, { email });
	return response.data;
}

export async function confirmPasswordReset(
	email: string,
	code: string,
	newPassword: string,
): Promise<MessageResponse> {
	const response = await apiClient.post<MessageResponse>(apiConfig.endpoints.confirmPasswordReset, {
		email,
		code,
		new_password: newPassword,
	});
	return response.data;
}

export async function changeEmail(
	newEmail: string,
	password: string
): Promise<VerificationChallenge> {
	const response = await apiClient.post<VerificationChallenge>(apiConfig.endpoints.changeEmail, {
		new_email: newEmail,
		password,
	});
	return response.data;
}

/** Sends a fresh code to the pending address; the previous code stops working. */
export async function resendEmailChangeCode(): Promise<VerificationChallenge> {
	const response = await apiClient.post<VerificationChallenge>(apiConfig.endpoints.resendEmailChangeCode);
	return response.data;
}

/** Drops an unconfirmed email change; the current address is unaffected. */
export async function cancelEmailChange(): Promise<User> {
	const response = await apiClient.delete<User>(apiConfig.endpoints.changeEmail);
	return response.data;
}

/** Switches the account to the pending address once its emailed code is confirmed. */
export async function confirmEmailChange(code: string): Promise<User> {
	const response = await apiClient.post<User>(apiConfig.endpoints.confirmEmailChange, { code });
	return response.data;
}

export async function getCurrentUser(): Promise<User> {
	try {
		const response = await apiClient.get<User>(apiConfig.endpoints.me);
		return response.data;
	} catch (error) {
		if (error instanceof APIRequestError) {
			throw error;
		}
		throw new APIRequestError("Failed to get current user", {
			errorCode: "GET_USER_FAILED",
		});
	}
}

export async function logout(): Promise<MessageResponse> {
	// Queued offline edits hold this account's content; they must not outlive the session
	// or replay under the next account to sign in on this device
	await requestQueue.clear();
	clearConflictDrafts();
	try {
		const response = await apiClient.post<MessageResponse>(apiConfig.endpoints.logout);
		return response.data;
	} catch (error) {
		if (error instanceof APIRequestError) {
			throw error;
		}
		throw new APIRequestError("Failed to logout", {
			errorCode: "LOGOUT_FAILED",
		});
	}
}

/** Renames the signed-in user. */
export async function updateMe(payload: { full_name: string }): Promise<User> {
	const response = await apiClient.patch<User>("/users/me", payload);
	return response.data;
}

/** Changes the password; the server signs out every other device. */
export async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
	await apiClient.patch("/users/me/password", { current_password: currentPassword, new_password: newPassword });
}
