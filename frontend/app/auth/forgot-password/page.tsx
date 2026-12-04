"use client";

import { FormEvent, useState } from "react";
import Link from "next/link";

import { LoadingSpinner } from "@/components/shared/LoadingSpinner";
import { Button, Input, Label } from "@/components/ui";
import { confirmPasswordReset, requestPasswordReset } from "@/lib/api/auth";
import { sanitizeVerificationCode } from "@/lib/verification";

type Step = "email" | "code" | "done";

export default function ForgotPasswordPage() {
  const [step, setStep] = useState<Step>("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const run = async (action: () => Promise<void>, fallback: string) => {
    setError(null);
    setIsSubmitting(true);
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : fallback);
    } finally {
      setIsSubmitting(false);
    }
  };

  const onRequest = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void run(async () => {
      const response = await requestPasswordReset(email.trim());
      setNotice(response.message);
      setStep("code");
    }, "A reset code could not be requested.");
  };

  const onConfirm = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (password !== confirmation) {
      setError("The two passwords don't match.");
      return;
    }
    void run(async () => {
      await confirmPasswordReset(email.trim(), code, password);
      setStep("done");
    }, "The password could not be reset.");
  };

  return (
    <div className="flex w-full max-w-[360px] flex-col">
                    <h1 className="mt-1.5 text-2xl font-semibold tracking-[-0.025em]">Reset your password</h1>

          {step === "done" ? (
            <div className="mt-6 flex flex-col gap-5">
              <p className="text-mute">
                Your password was changed and every device was signed out.
              </p>
              <Button asChild className="w-full">
                <Link href="/auth/login">Sign in</Link>
              </Button>
            </div>
          ) : step === "email" ? (
            <form onSubmit={onRequest} className="mt-6 flex flex-col gap-5">
              <p className="text-mute">We&apos;ll email you a six-digit code to choose a new password.</p>
              <div className="space-y-2">
                <Label htmlFor="reset-email">Email</Label>
                <Input
                  id="reset-email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="you@example.com"
                />
              </div>
              {error ? <div role="alert" className="text-danger">{error}</div> : null}
              <Button type="submit" disabled={isSubmitting} className="w-full">
                {isSubmitting ? <LoadingSpinner /> : "Send reset code"}
              </Button>
            </form>
          ) : (
            <form onSubmit={onConfirm} className="mt-6 flex flex-col gap-5">
              {notice ? <div role="status" className="text-mute">{notice}</div> : null}
              <div className="space-y-2">
                <Label htmlFor="reset-code">Code</Label>
                <Input
                  id="reset-code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  required
                  pattern="\d{6}"
                  value={code}
                  onChange={(event) => setCode(sanitizeVerificationCode(event.target.value))}
                  placeholder="123456"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="reset-password">New password</Label>
                <Input
                  id="reset-password"
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={8}
                  maxLength={128}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="reset-confirmation">Confirm new password</Label>
                <Input
                  id="reset-confirmation"
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={8}
                  maxLength={128}
                  value={confirmation}
                  onChange={(event) => setConfirmation(event.target.value)}
                />
              </div>
              {error ? <div role="alert" className="text-danger">{error}</div> : null}
              <Button type="submit" disabled={isSubmitting || code.length !== 6} className="w-full">
                {isSubmitting ? <LoadingSpinner /> : "Set new password"}
              </Button>
              <Button type="button" variant="ghost" className="w-full" onClick={() => { setStep("email"); setCode(""); setError(null); }}>
                Use a different email or send a new code
              </Button>
            </form>
          )}

          <p className="mt-6 text-mute">
            Remembered it? <Link href="/auth/login" className="text-sage hover:underline">Sign in</Link>
          </p>
    </div>
  );
}
