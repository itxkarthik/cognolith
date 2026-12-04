"use client";

import { LogOut, ShieldCheck } from "lucide-react";
import { FormEvent, useCallback, useEffect, useState } from "react";

import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Input, Label } from "@/components/ui";
import {
  disableTwoFactor,
  enableTwoFactor,
  getTwoFactorStatus,
  listSignInSessions,
  regenerateRecoveryCodes,
  revokeSignInSession,
  startTwoFactorSetup,
  type SignInSession,
  type TwoFactorStatus,
} from "@/lib/api/auth";
import { deviceName } from "@/lib/utils/deviceName";

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function when(value: string): string {
  return new Date(value).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
}

/** Devices signed in to the account, and optional two-factor sign-in. */
export function SecuritySettings() {
  const [sessions, setSessions] = useState<SignInSession[]>([]);
  const [status, setStatus] = useState<TwoFactorStatus | null>(null);
  const [setup, setSetup] = useState<{ secret: string; otpauth_uri: string; qr_svg: string } | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [listed, current] = await Promise.all([listSignInSessions(), getTwoFactorStatus()]);
      setSessions(listed);
      setStatus(current);
    } catch (caught) {
      setError(errorMessage(caught, "Security settings could not be loaded."));
    }
  }, []);

  useEffect(() => {
    const initialLoadId = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(initialLoadId);
  }, [load]);

  const run = async (action: () => Promise<void>) => {
    setError(null);
    setIsBusy(true);
    try {
      await action();
      setPassword("");
      setCode("");
    } catch (caught) {
      setError(errorMessage(caught, "That didn't work."));
    } finally {
      setIsBusy(false);
    }
  };

  const onSubmit = (event: FormEvent<HTMLFormElement>, action: () => Promise<void>) => {
    event.preventDefault();
    void run(action);
  };

  return (
    <Card className="border-border bg-card">
      <CardHeader className="border-b border-border">
        <CardTitle className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4" />
          Sign-in security
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-6 py-5">
        {error ? <p role="alert" className="rounded-sm border border-[#ff3b30] bg-[#ff3b30]/10 px-3 py-2 text-sm text-[#a50011]">{error}</p> : null}

        <section className="space-y-2">
          <h3 className="text-sm font-bold text-foreground">Signed-in devices</h3>
          <ul className="divide-y divide-border border border-border">
            {sessions.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                <div className="min-w-0">
                  <p className="truncate text-foreground" title={item.user_agent ?? undefined}>
                    {deviceName(item.user_agent)} {item.current ? <Badge>This device</Badge> : null}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {item.ip_address || "Unknown IP"} · signed in {when(item.signed_in_at)} · last active {when(item.last_used_at)}
                  </p>
                </div>
                {item.current ? null : (
                  <Button variant="outline" size="sm" disabled={isBusy} onClick={() => void run(async () => { await revokeSignInSession(item.id); await load(); })}>
                    <LogOut className="h-4 w-4" />
                    Sign out
                  </Button>
                )}
              </li>
            ))}
            {sessions.length === 0 ? <li className="px-3 py-2 text-sm text-muted-foreground">No other sessions.</li> : null}
          </ul>
        </section>

        <section className="space-y-3">
          <h3 className="text-sm font-bold text-foreground">Two-factor sign-in</h3>
          {recoveryCodes ? (
            <div className="space-y-2 border border-border bg-muted p-3">
              <p className="text-sm text-foreground">Save these recovery codes somewhere safe. Each works once if you lose your phone. They won&apos;t be shown again.</p>
              <pre className="grid grid-cols-2 gap-1 font-mono text-sm">{recoveryCodes.join("\n")}</pre>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => void navigator.clipboard?.writeText(recoveryCodes.join("\n"))}>Copy</Button>
                <Button size="sm" onClick={() => setRecoveryCodes(null)}>I saved them</Button>
              </div>
            </div>
          ) : null}

          {status && !status.enabled && !setup ? (
            <form className="space-y-2" onSubmit={(event) => onSubmit(event, async () => setSetup(await startTwoFactorSetup(password)))}>
              <p className="text-sm text-muted-foreground">Ask for a code from an authenticator app when signing in.</p>
              <Label htmlFor="2fa-password">Current password</Label>
              <Input id="2fa-password" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required />
              <Button type="submit" disabled={isBusy}>Set up</Button>
            </form>
          ) : null}

          {status && !status.enabled && setup ? (
            <form
              className="space-y-2"
              onSubmit={(event) => onSubmit(event, async () => {
                setRecoveryCodes(await enableTwoFactor(code));
                setSetup(null);
                await load();
              })}
            >
              <p className="text-sm text-muted-foreground">
                Scan this code with your authenticator app, then enter the code it shows. On this device, you can{" "}
                <a href={setup.otpauth_uri} className="underline underline-offset-4">open it in the app</a> instead.
              </p>
              {/* A data: URI drawn by the server; next/image would only pass it through */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={setup.qr_svg} alt="QR code for your authenticator app" width={200} height={200} className="rounded-sm border border-border bg-white p-2" />
              <p className="text-xs text-muted-foreground">Can&apos;t scan it? Type this key into the app:</p>
              <code className="block break-all border border-border bg-muted px-3 py-2 font-mono text-sm">{setup.secret}</code>
              <Label htmlFor="2fa-enable-code">Code from the app</Label>
              <Input id="2fa-enable-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(event) => setCode(event.target.value)} required />
              <div className="flex gap-2">
                <Button type="submit" disabled={isBusy}>Turn on</Button>
                <Button type="button" variant="outline" onClick={() => setSetup(null)}>Cancel</Button>
              </div>
            </form>
          ) : null}

          {status?.enabled ? (
            <div className="space-y-2">
              <p className="text-sm text-foreground">
                On. {status.recovery_codes_left} recovery {status.recovery_codes_left === 1 ? "code" : "codes"} left.
              </p>
              <form className="space-y-2" onSubmit={(event) => event.preventDefault()}>
                <Label htmlFor="2fa-code">Code from the app (or a recovery code)</Label>
                <Input id="2fa-code" autoComplete="one-time-code" maxLength={20} value={code} onChange={(event) => setCode(event.target.value)} />
                <Label htmlFor="2fa-off-password">Password (to turn off)</Label>
                <Input id="2fa-off-password" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} />
                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="outline" disabled={isBusy || !code} onClick={() => void run(async () => { setRecoveryCodes(await regenerateRecoveryCodes(code)); await load(); })}>
                    New recovery codes
                  </Button>
                  <Button type="button" variant="outline" disabled={isBusy || !code || !password} onClick={() => void run(async () => { await disableTwoFactor(password, code); await load(); })}>
                    Turn off
                  </Button>
                </div>
              </form>
            </div>
          ) : null}
        </section>
      </CardContent>
    </Card>
  );
}
