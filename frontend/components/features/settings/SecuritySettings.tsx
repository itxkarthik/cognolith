"use client";

import { Monitor, Smartphone } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  changePassword,
  disableTwoFactor,
  enableTwoFactor,
  getTwoFactorStatus,
  listSignInSessions,
  regenerateRecoveryCodes,
  revokeSignInSession,
  startTwoFactorSetup,
  type SignInSession,
  type TwoFactorSetup,
  type TwoFactorStatus,
} from "@/lib/api/auth";
import { relativeTime } from "@/lib/utils/dates";
import { deviceName } from "@/lib/utils/deviceName";

import { SettingsGroup, SettingsRow, StatusPill } from "./SettingsRows";

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

const field = "h-[30px] w-full sm:w-64";

/** Password and two-factor sign-in. */
export function SecuritySettings() {
  const [status, setStatus] = useState<TwoFactorStatus | null>(null);
  const [setup, setSetup] = useState<TwoFactorSetup | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [form, setForm] = useState<"password" | "2fa-on" | "2fa-manage" | null>(null);
  const [password, setPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setStatus(await getTwoFactorStatus());
    } catch (caught) {
      setError(errorMessage(caught, "Security settings could not be loaded."));
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => void load());
  }, [load]);

  const close = () => {
    setForm(null);
    setSetup(null);
    setPassword("");
    setNewPassword("");
    setCode("");
    setError(null);
  };

  const run = async (event: FormEvent<HTMLFormElement> | null, action: () => Promise<void>) => {
    event?.preventDefault();
    setError(null);
    setIsBusy(true);
    try {
      await action();
    } catch (caught) {
      setError(errorMessage(caught, "That didn't work."));
    } finally {
      setIsBusy(false);
    }
  };

  const errorRow = error ? (
    <p role="alert" className="px-4 py-2.5 text-danger">
      {error}
    </p>
  ) : null;

  return (
    <>
      <SettingsGroup title="Password">
        <SettingsRow label="Password" hint="Changing it signs out your other devices.">
          {form === "password" ? null : (
            <Button variant="outline" size="sm" onClick={() => setForm("password")}>
              Change password
            </Button>
          )}
        </SettingsRow>
        {form === "password" ? (
          <form
            className="flex flex-col gap-3 bg-panel px-4 py-3.5"
            onSubmit={(event) =>
              void run(event, async () => {
                await changePassword(password, newPassword);
                close();
                toast.success("Password changed. Your other devices were signed out.");
              })
            }
          >
            <SettingsRow label="Current password" htmlFor="current-password" className="p-0">
              <Input id="current-password" type="password" autoComplete="current-password" required minLength={8} maxLength={128} value={password} onChange={(event) => setPassword(event.target.value)} className={field} />
            </SettingsRow>
            <SettingsRow label="New password" hint="At least 8 characters." htmlFor="new-password" className="p-0">
              <Input id="new-password" type="password" autoComplete="new-password" required minLength={8} maxLength={128} value={newPassword} onChange={(event) => setNewPassword(event.target.value)} className={field} />
            </SettingsRow>
            {error ? <p role="alert" className="text-danger">{error}</p> : null}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={close}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={isBusy}>
                Change password
              </Button>
            </div>
          </form>
        ) : null}
      </SettingsGroup>

      <SettingsGroup title="Two-factor sign-in">
        <SettingsRow label="Code from the app" hint="Ask for a 6-digit code from your authenticator app at sign-in.">
          {status?.enabled ? <StatusPill>On</StatusPill> : <StatusPill tone="mute">Off</StatusPill>}
          {status && form !== "2fa-on" && form !== "2fa-manage" ? (
            <Button variant="outline" size="sm" onClick={() => setForm(status.enabled ? "2fa-manage" : "2fa-on")}>
              {status.enabled ? "Manage" : "Turn on"}
            </Button>
          ) : null}
        </SettingsRow>
        {status?.enabled ? (
          <SettingsRow
            label="Recovery codes"
            hint={`${status.recovery_codes_left} ${status.recovery_codes_left === 1 ? "code" : "codes"} left. Each works once if you lose your phone.`}
          />
        ) : null}

        {recoveryCodes ? (
          <div className="flex flex-col gap-3 bg-panel px-4 py-3.5">
            <p>Save these recovery codes somewhere safe. Each works once, and they won&apos;t be shown again.</p>
            <pre className="grid grid-cols-2 gap-1 font-mono text-[13px]">{recoveryCodes.join("\n")}</pre>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => void navigator.clipboard?.writeText(recoveryCodes.join("\n")).then(() => toast.success("Copied"))}>
                Copy
              </Button>
              <Button size="sm" onClick={() => setRecoveryCodes(null)}>
                I saved them
              </Button>
            </div>
          </div>
        ) : null}

        {form === "2fa-on" && !setup ? (
          <form className="flex flex-col gap-3 bg-panel px-4 py-3.5" onSubmit={(event) => void run(event, async () => setSetup(await startTwoFactorSetup(password)))}>
            <SettingsRow label="Current password" hint="Confirms it's you before showing the setup code." htmlFor="2fa-password" className="p-0">
              <Input id="2fa-password" type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} className={field} />
            </SettingsRow>
            {error ? <p role="alert" className="text-danger">{error}</p> : null}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={close}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={isBusy}>
                Continue
              </Button>
            </div>
          </form>
        ) : null}

        {form === "2fa-on" && setup ? (
          <form
            className="flex flex-col gap-3 bg-panel px-4 py-3.5"
            onSubmit={(event) =>
              void run(event, async () => {
                setRecoveryCodes(await enableTwoFactor(code));
                close();
                await load();
              })
            }
          >
            <p>
              Scan this with your authenticator app, then enter the code it shows. On this device you can{" "}
              <a href={setup.otpauth_uri} className="text-sage underline underline-offset-4">
                open it in the app
              </a>{" "}
              instead.
            </p>
            {/* A data: URI drawn by the server; next/image would only pass it through */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={setup.qr_svg} alt="QR code for your authenticator app" width={180} height={180} className="rounded-md bg-white p-2" />
            <p className="text-mute">Can&apos;t scan it? Type this key into the app:</p>
            <code className="block break-all rounded-md border border-border bg-raised px-3 py-2 font-mono text-[13px]">{setup.secret}</code>
            <SettingsRow label="Code from the app" htmlFor="2fa-enable-code" className="p-0">
              <Input id="2fa-enable-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} required value={code} onChange={(event) => setCode(event.target.value)} className="h-[30px] w-32 font-mono tracking-[0.2em]" />
            </SettingsRow>
            {error ? <p role="alert" className="text-danger">{error}</p> : null}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={close}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={isBusy}>
                Turn on
              </Button>
            </div>
          </form>
        ) : null}

        {form === "2fa-manage" ? (
          <form className="flex flex-col gap-3 bg-panel px-4 py-3.5" onSubmit={(event) => event.preventDefault()}>
            <SettingsRow label="Code from the app" hint="Or one of your recovery codes." htmlFor="2fa-code" className="p-0">
              <Input id="2fa-code" autoComplete="one-time-code" maxLength={20} value={code} onChange={(event) => setCode(event.target.value)} className="h-[30px] w-40 font-mono" />
            </SettingsRow>
            <SettingsRow label="Password" hint="Only needed to turn it off." htmlFor="2fa-off-password" className="p-0">
              <Input id="2fa-off-password" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} className={field} />
            </SettingsRow>
            {error ? <p role="alert" className="text-danger">{error}</p> : null}
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={close}>
                Cancel
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isBusy || !code}
                onClick={() =>
                  void run(null, async () => {
                    const codes = await regenerateRecoveryCodes(code);
                    close();
                    setRecoveryCodes(codes);
                    await load();
                  })
                }
              >
                New recovery codes
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={isBusy || !code || !password}
                onClick={() =>
                  void run(null, async () => {
                    await disableTwoFactor(password, code);
                    close();
                    await load();
                    toast.success("Two-factor sign-in is off.");
                  })
                }
              >
                Turn off
              </Button>
            </div>
          </form>
        ) : null}
        {form === null ? errorRow : null}
      </SettingsGroup>
    </>
  );
}

/** Devices signed in to the account. */
export function DevicesSettings() {
  const [sessions, setSessions] = useState<SignInSession[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setSessions(await listSignInSessions());
      setError(null);
    } catch (caught) {
      setError(errorMessage(caught, "Signed-in devices could not be loaded."));
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => void load());
  }, [load]);

  const signOut = async (targets: SignInSession[]) => {
    setIsBusy(true);
    try {
      for (const session of targets) await revokeSignInSession(session.id);
      toast.success(targets.length === 1 ? "Signed out that device." : "Signed out your other devices.");
    } catch (caught) {
      toast.error(errorMessage(caught, "That device could not be signed out."));
    } finally {
      await load();
      setIsBusy(false);
    }
  };

  const others = sessions?.filter((session) => !session.current) ?? [];

  return (
    <SettingsGroup
      title={`Signed-in devices${sessions ? ` · ${sessions.length}` : ""}`}
      action={
        others.length > 0 ? (
          <Button variant="ghost" size="sm" className="h-[26px] text-danger hover:bg-danger/10 hover:text-danger" disabled={isBusy} onClick={() => void signOut(others)}>
            Sign out all others
          </Button>
        ) : null
      }
    >
      {error ? (
        <p role="alert" className="px-4 py-3.5 text-danger">
          {error}
        </p>
      ) : sessions === null ? (
        <p className="px-4 py-3.5 text-mute">Loading…</p>
      ) : (
        sessions.map((session) => {
          const name = deviceName(session.user_agent);
          const Icon = /iPhone|Android|iPad/.test(name) ? Smartphone : Monitor;
          return (
            <SettingsRow
              key={session.id}
              leading={<Icon aria-hidden="true" className="size-[18px] shrink-0 text-mute" strokeWidth={1.75} />}
              label={<span title={session.user_agent ?? undefined}>{name}</span>}
              hint={`${session.ip_address || "Unknown address"} · ${session.current ? "active now" : `active ${relativeTime(session.last_used_at)}`}`}
            >
              {session.current ? (
                <StatusPill>This device</StatusPill>
              ) : (
                <Button variant="outline" size="sm" disabled={isBusy} onClick={() => void signOut([session])}>
                  Sign out
                </Button>
              )}
            </SettingsRow>
          );
        })
      )}
    </SettingsGroup>
  );
}
