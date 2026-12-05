"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useEffect, useState } from "react";

import { Button, Input, Label } from "@/components/ui";
import { completeTwoFactorLogin, getCurrentUser, login, twoFactorChallengeFrom } from "@/lib/api/auth";
import { APIRequestError } from "@/lib/api/client";
import { LoadingSpinner } from "@/components/shared/LoadingSpinner";
import { useAuthStore } from "@/store/authStore";

export default function LoginPage() {
  const router = useRouter();
  const setAuth = useAuthStore((state) => state.setAuth);
  const { isAuthenticated, hasHydrated } = useAuthStore();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Set once the password is right and the account needs a code too
  const [challenge, setChallenge] = useState<string | null>(null);
  const [code, setCode] = useState("");

  useEffect(() => {
    if (hasHydrated && isAuthenticated) {
      router.push("/dashboard");
    }
  }, [hasHydrated, isAuthenticated, router]);

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setIsSubmitting(true);
    try {
      if (challenge) await completeTwoFactorLogin(challenge, code.trim());
      else await login({ email, password });
      const user = await getCurrentUser();
      setAuth({ user });
      router.push("/dashboard");
    } catch (err) {
      if (err instanceof APIRequestError && err.errorCode === "email_not_verified") {
        router.push(`/auth/verify-email?email=${encodeURIComponent(email)}`);
        return;
      }
      const issued = twoFactorChallengeFrom(err);
      if (issued) {
        setChallenge(issued);
        return;
      }
      setError(err instanceof Error ? err.message : "Unable to login.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="flex w-full max-w-[360px] flex-col">
          {challenge ? <p className="font-mono text-[11.5px] text-mute">Step 2 of 2</p> : null}
          <h1 className="mt-1.5 text-2xl font-semibold tracking-[-0.025em]">{challenge ? "Two-step check" : "Sign in"}</h1>
          <p className="mt-1.5 text-mute">
            {challenge ? "Enter the 6-digit code from your authenticator app." : "Your notes stay on your own server."}
          </p>

          <form onSubmit={onSubmit} className="mt-6 flex flex-col gap-5">
            {challenge ? (
              <div className="space-y-2">
                <Label htmlFor="login-code">Code</Label>
                <Input
                  id="login-code"
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                  autoComplete="one-time-code"
                  inputMode="text"
                  autoFocus
                  required
                  maxLength={20}
                  placeholder="123456"
                  className="font-mono tracking-[0.2em]"
                />
                <p className="text-mute">
                  Lost your phone? Enter a recovery code instead.{" "}
                  <button type="button" onClick={() => { setChallenge(null); setCode(""); setError(null); }} className="text-sage hover:underline">
                    Start over
                  </button>
                </p>
              </div>
            ) : null}
            <div className={challenge ? "hidden" : "space-y-2"}>
              <Label htmlFor="login-email">Email</Label>
              <Input
                id="login-email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                type="email"
                autoComplete="email"
                required
                placeholder="you@example.com"
              />
            </div>
            <div className={challenge ? "hidden" : "space-y-2"}>
              <div className="flex items-center justify-between">
                <Label htmlFor="login-password">Password</Label>
                <Link href="/auth/forgot-password" className="text-xs text-sage hover:underline">
                  Forgot password?
                </Link>
              </div>
              <Input
                id="login-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                type="password"
                autoComplete="current-password"
                required
              />
            </div>

            {error ? (
              <div role="alert" className="text-danger">
                {error}
              </div>
            ) : null}

            <Button type="submit" disabled={isSubmitting} className="w-full">
              {isSubmitting ? <LoadingSpinner /> : challenge ? "Verify and sign in" : "Continue"}
            </Button>
          </form>

          <p className="mt-6 text-mute">
            No account yet?{" "}
            <Link href="/auth/register" className="text-sage hover:underline">
              Create one
            </Link>
          </p>
    </div>
  );
}
