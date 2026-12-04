"use client";

import { FormEvent, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  cancelEmailChange,
  changeEmail,
  confirmEmailChange,
  getCurrentUser,
  resendEmailChangeCode,
} from "@/lib/api/auth";
import { sanitizeVerificationCode } from "@/lib/verification";
import { useAuthStore } from "@/store/authStore";

import { SettingsGroup, SettingsRow } from "./SettingsRows";

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

/**
 * Two-step email change: request a code for the new address, then confirm it.
 * The current address keeps working until the code is confirmed. The pending
 * address comes from the signed-in user, so a reload returns to the code step.
 */
export function EmailChangeForm() {
  const pendingEmail = useAuthStore((state) => state.user?.pending_email ?? null);
  const email = useAuthStore((state) => state.user?.email ?? null);
  const verified = useAuthStore((state) => state.user?.is_verified ?? false);
  const [open, setOpen] = useState(false);
  const setUser = useAuthStore((state) => state.setUser);
  const [newEmail, setNewEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const onRequestCode = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setIsSubmitting(true);
    try {
      await changeEmail(newEmail, password);
      setUser(await getCurrentUser());
      setPassword("");
      setOpen(false);
    } catch (requestError) {
      setError(errorMessage(requestError, "Email address could not be changed."));
    } finally {
      setIsSubmitting(false);
    }
  };

  const onConfirm = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setIsSubmitting(true);
    try {
      setUser(await confirmEmailChange(code));
      setNewEmail("");
      setCode("");
      setNotice("Email address updated. Other devices have been signed out.");
    } catch (confirmError) {
      setError(errorMessage(confirmError, "The code could not be confirmed."));
    } finally {
      setIsSubmitting(false);
    }
  };

  const onResend = async () => {
    setError(null);
    setNotice(null);
    setIsSubmitting(true);
    try {
      await resendEmailChangeCode();
      setCode("");
      setNotice("A new code is on its way. Earlier codes no longer work.");
    } catch (resendError) {
      setError(errorMessage(resendError, "A new code could not be sent."));
    } finally {
      setIsSubmitting(false);
    }
  };

  const onCancel = async () => {
    setError(null);
    setNotice(null);
    setIsSubmitting(true);
    try {
      setUser(await cancelEmailChange());
      setCode("");
    } catch (cancelError) {
      setError(errorMessage(cancelError, "The email change could not be cancelled."));
    } finally {
      setIsSubmitting(false);
    }
  };

  const message = error ? (
    <p role="alert" className="basis-full text-danger">
      {error}
    </p>
  ) : notice ? (
    <p className="basis-full text-mute">{notice}</p>
  ) : null;

  return (
    <SettingsGroup title="Email">
      <SettingsRow label={email ?? "No email on file"} hint={verified ? "Verified. Codes and password resets go here." : "Not verified yet."}>
        {pendingEmail || open ? null : (
          <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
            Change email
          </Button>
        )}
      </SettingsRow>

      {pendingEmail ? (
        <form onSubmit={onConfirm} className="flex flex-wrap items-center gap-x-6 gap-y-3 rounded-b-lg bg-panel px-4 py-3.5">
          <label htmlFor="email-change-code" className="flex min-w-[12rem] flex-1 flex-col">
            <span className="font-medium">Confirm your new email</span>
            <span className="text-[12.5px] leading-[18px] text-mute">
              We sent a 6-digit code to {pendingEmail}. Your current address works until you confirm. Codes expire after 10 minutes.
            </span>
          </label>
          <div className="flex flex-wrap gap-2">
            <Input
              id="email-change-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              placeholder="000000"
              value={code}
              onChange={(event) => setCode(sanitizeVerificationCode(event.target.value))}
              required
              className="h-[30px] w-[120px] font-mono tracking-[0.2em]"
            />
            <Button type="submit" size="sm" disabled={isSubmitting || code.length !== 6}>
              Confirm
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => void onResend()} disabled={isSubmitting}>
              New code
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => void onCancel()} disabled={isSubmitting}>
              Cancel
            </Button>
          </div>
          {message}
        </form>
      ) : open ? (
        <form onSubmit={onRequestCode} className="flex flex-col gap-3 rounded-b-lg bg-panel px-4 py-3.5">
          <SettingsRow label="New email" hint="We'll send a code there. Other devices are signed out once you confirm." htmlFor="new-email" className="p-0">
            <Input id="new-email" type="email" autoComplete="email" value={newEmail} onChange={(event) => setNewEmail(event.target.value)} required className="h-[30px] w-full sm:w-64" />
          </SettingsRow>
          <SettingsRow label="Current password" htmlFor="email-change-password" className="p-0">
            <Input
              id="email-change-password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
              className="h-[30px] w-full sm:w-64"
            />
          </SettingsRow>
          {message}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={isSubmitting}>
              Send code
            </Button>
          </div>
        </form>
      ) : message ? (
        <div className="px-4 py-3">{message}</div>
      ) : null}
    </SettingsGroup>
  );
}
