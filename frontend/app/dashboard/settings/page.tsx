"use client";

import { ArrowUpRight, PanelLeft } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTheme } from "next-themes";
import { Suspense, useEffect, useState } from "react";
import { toast } from "sonner";

import { AIModelSettings } from "@/components/features/settings/AIModelSettings";
import { EmailChangeForm } from "@/components/features/settings/EmailChangeForm";
import { GoogleDriveBackupSettings } from "@/components/features/settings/GoogleDriveBackupSettings";
import { DevicesSettings, SecuritySettings } from "@/components/features/settings/SecuritySettings";
import { SettingsGroup, SettingsRow, StatusPill } from "@/components/features/settings/SettingsRows";
import { initials } from "@/components/layout/AccountActions";
import { PagePanel } from "@/components/layout/PagePanel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { updateMe } from "@/lib/api/auth";
import { PREFERENCES, usePreference } from "@/lib/devicePreferences";
import { useAuth } from "@/lib/hooks/useAuth";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/store/authStore";

const SECTIONS = [
  { id: "profile", label: "Profile", group: "ACCOUNT" },
  { id: "security", label: "Sign-in and security", group: "ACCOUNT" },
  { id: "devices", label: "Devices", group: "ACCOUNT" },
  { id: "appearance", label: "Appearance", group: "WORKSPACE" },
  { id: "ai", label: "Local AI", group: "WORKSPACE" },
  { id: "backup", label: "Backup and restore", group: "WORKSPACE" },
] as const;
type SectionId = (typeof SECTIONS)[number]["id"];

const SHORTCUTS: [string, string][] = [
  ["Command palette", "Ctrl K"],
  ["Quick capture", "Ctrl Shift N  or  Q"],
  ["New note", "N"],
  ["New chat", "C"],
  ["Search", "/"],
  ["Toggle sidebar", "Ctrl B  or  ["],
  ["All shortcuts", "?"],
];

function ProfileSection() {
  const { user } = useAuth();
  const setUser = useAuthStore((state) => state.setUser);
  const [name, setName] = useState(user?.full_name ?? "");
  const [saving, setSaving] = useState(false);

  const saveName = async () => {
    const next = name.trim();
    if (!next || next === (user?.full_name ?? "") || saving) return;
    setSaving(true);
    try {
      setUser(await updateMe({ full_name: next }));
      toast.success("Name saved");
    } catch (caught) {
      setName(user?.full_name ?? "");
      toast.error(caught instanceof Error ? caught.message : "The name could not be saved.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div className="flex items-center gap-4">
        <span aria-hidden="true" className="grid size-14 shrink-0 place-items-center rounded-full bg-sage-soft font-mono text-lg font-medium text-sage">
          {initials(user?.full_name, user?.email)}
        </span>
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-lg font-semibold tracking-[-0.01em]">{user?.full_name || user?.email}</span>
          {user?.created_at ? (
            <span className="font-mono text-xs text-mute">
              Member since {new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" }).format(new Date(user.created_at))}
            </span>
          ) : null}
        </div>
        <StatusPill tone={user?.is_verified ? "sage" : "danger"} dot>
          {user?.is_verified ? "Active" : "Unverified"}
        </StatusPill>
      </div>
      <SettingsGroup title="Profile">
        <SettingsRow label="Display name" hint="Shown in the sidebar and on chat messages." htmlFor="display-name">
          <Input
            id="display-name"
            value={name}
            maxLength={255}
            autoComplete="name"
            disabled={saving}
            onChange={(event) => setName(event.target.value)}
            onBlur={() => void saveName()}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
            }}
            className="h-[30px] w-full sm:w-64"
          />
        </SettingsRow>
      </SettingsGroup>
      <EmailChangeForm />
    </>
  );
}

/** A row of mutually exclusive buttons, like the board's segmented controls. */
function Segmented<T extends string>({ label, options, value, onChange }: { label: string; options: readonly { value: T; label: string }[]; value: T | undefined; onChange: (value: T) => void }) {
  return (
    <div role="group" aria-label={label} className="inline-flex rounded-[7px] border border-border bg-panel p-0.5">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
          className={cn(
            "h-[26px] rounded-[5px] px-2.5 text-[12.5px] font-medium text-mute hover:text-foreground",
            value === option.value && "bg-raised text-foreground shadow-[0_0_0_1px_var(--hairline)]"
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

const THEMES = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
] as const;
const EDITOR_SIZES = PREFERENCES.editorSize.values.map((value) => ({ value, label: value }));
const DENSITIES = [
  { value: "comfortable", label: "Comfortable" },
  { value: "compact", label: "Compact" },
] as const;

function AppearanceSection() {
  const { theme, setTheme } = useTheme();
  const [editorSize, setEditorSize] = usePreference("editorSize");
  const [density, setDensity] = usePreference("density");
  const [keepDetails, setKeepDetails] = usePreference("keepDetails");
  const [openToday, setOpenToday] = usePreference("openToday");
  return (
    <>
      <SettingsGroup title="Appearance">
        <SettingsRow label="Theme" hint="System follows your computer's setting.">
          <Segmented label="Theme" options={THEMES} value={theme as (typeof THEMES)[number]["value"] | undefined} onChange={setTheme} />
        </SettingsRow>
        <SettingsRow label="Editor text size" hint="Body text in notes. The interface stays the same.">
          <Segmented label="Editor text size" options={EDITOR_SIZES} value={editorSize} onChange={setEditorSize} />
        </SettingsRow>
        <SettingsRow label="Density" hint="Row height in lists.">
          <Segmented label="Density" options={DENSITIES} value={density} onChange={setDensity} />
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup title="Workspace behavior">
        <SettingsRow label="Keep context visible" hint="Open the details panel with every note. Hide it any time from the note's header.">
          <Switch aria-label="Keep context visible" checked={keepDetails === "on"} onCheckedChange={(on) => setKeepDetails(on ? "on" : "off")} />
        </SettingsRow>
        <SettingsRow label="Open today's note on start" hint="Once per browser session, when Home first loads.">
          <Switch aria-label="Open today's note on start" checked={openToday === "on"} onCheckedChange={(on) => setOpenToday(on ? "on" : "off")} />
        </SettingsRow>
      </SettingsGroup>
      <p className="-mt-4 font-mono text-xs text-mute">These choices are kept on this device only.</p>
      <SettingsGroup title="Shortcuts">
        <dl className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-2.5 px-4 py-3.5">
          {SHORTCUTS.map(([label, keys]) => (
            <div key={label} className="contents">
              <dt>{label}</dt>
              <dd className="whitespace-pre text-right font-mono text-xs text-mute">{keys}</dd>
            </div>
          ))}
        </dl>
      </SettingsGroup>
    </>
  );
}

function SettingsContent() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  // Google Drive sends the reader back with ?drive=<result>, which only the backup section shows
  const requested = params.get("section") ?? (params.get("drive") ? "backup" : null);
  const section: SectionId = SECTIONS.some((item) => item.id === requested) ? (requested as SectionId) : "profile";
  const [sectionsOpen, setSectionsOpen] = useState(true);
  const title = SECTIONS.find((item) => item.id === section)!.label;
  const go = (id: SectionId) => router.replace(`${pathname}?section=${id}`, { scroll: false });

  // Section changes start at the top of the scroll area
  useEffect(() => {
    document.getElementById("settings-body")?.scrollTo({ top: 0 });
  }, [section]);

  return (
    <PagePanel className="h-[calc(100dvh-6.5rem-env(safe-area-inset-bottom))] min-h-0 md:h-[calc(100dvh-1rem-2px)]">
      <div className={cn("grid min-h-0 flex-1 grid-cols-1", sectionsOpen && "min-[900px]:grid-cols-[220px_minmax(0,1fr)]")}>
        <nav aria-label="Settings sections" className={cn("hidden min-h-0 flex-col gap-0.5 border-r border-border px-2.5 pb-4", sectionsOpen && "min-[900px]:flex")}>
          <div className="-mx-2.5 mb-2.5 flex h-12 shrink-0 items-center border-b border-border px-4">
            <span className="text-[13.5px] font-semibold">Settings</span>
          </div>
          {SECTIONS.map((item, index) => (
            <div key={item.id} className="contents">
              {index === 0 || SECTIONS[index - 1].group !== item.group ? (
                <span className={cn("px-2.5 pb-1 font-mono text-[11px] font-medium tracking-[0.02em] text-mute", index === 0 ? "pt-1" : "pt-3.5")}>{item.group}</span>
              ) : null}
              <button
                type="button"
                aria-current={section === item.id ? "page" : undefined}
                onClick={() => go(item.id)}
                className={cn("flex h-[30px] items-center rounded-md px-2.5 text-left font-medium text-mute hover:bg-subtle hover:text-foreground", section === item.id && "bg-subtle text-foreground")}
              >
                {item.label}
              </button>
            </div>
          ))}
          <div className="flex-1" />
          <Link href="/dashboard/support" className="flex h-[30px] items-center gap-2 rounded-md px-2.5 font-medium text-mute hover:bg-subtle hover:text-foreground">
            Support
            <ArrowUpRight aria-hidden="true" className="size-3" strokeWidth={2} />
          </Link>
          <span className="px-2.5 py-1 font-mono text-xs text-mute">Self-hosted</span>
        </nav>

        <section aria-label={title} className="flex min-h-0 min-w-0 flex-col">
          <header className="sticky top-0 z-10 flex h-14 shrink-0 items-center gap-2 border-b border-border bg-background pl-4 pr-4 md:static md:h-12 md:bg-transparent md:pl-3 md:pr-5">
            <Button
              variant="ghost"
              size="icon"
              className="hidden min-[900px]:inline-flex"
              aria-label={sectionsOpen ? "Hide settings sections" : "Show settings sections"}
              aria-expanded={sectionsOpen}
              onClick={() => setSectionsOpen((open) => !open)}
            >
              <PanelLeft aria-hidden="true" strokeWidth={1.75} />
            </Button>
            <h1 className="flex-1 truncate text-[17px] font-semibold md:text-[13.5px]">
              <span className="min-[900px]:hidden">Settings</span>
              <span className="max-[899px]:hidden">{title}</span>
            </h1>
            <span className="font-mono text-xs text-mute max-sm:hidden">Changes save as you go</span>
          </header>
          {/* Phones: sections as a scrolling tab row */}
          <nav aria-label="Settings sections" className="flex shrink-0 gap-1 overflow-x-auto border-b border-border px-3 py-2 min-[900px]:hidden">
            {SECTIONS.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-current={section === item.id ? "page" : undefined}
                onClick={() => go(item.id)}
                className={cn("h-8 shrink-0 rounded-md px-3 font-medium text-mute", section === item.id && "bg-subtle text-foreground")}
              >
                {item.label}
              </button>
            ))}
          </nav>
          <div id="settings-body" className="min-h-0 flex-1 overflow-y-auto">
            <div className="mx-auto flex w-full max-w-[720px] flex-col gap-7 px-4 pb-10 pt-6 md:px-8 md:pt-7">
              {section === "profile" ? <ProfileSection /> : null}
              {section === "security" ? <SecuritySettings /> : null}
              {section === "devices" ? <DevicesSettings /> : null}
              {section === "appearance" ? <AppearanceSection /> : null}
              {section === "ai" ? <AIModelSettings /> : null}
              {section === "backup" ? <GoogleDriveBackupSettings /> : null}
            </div>
          </div>
        </section>
      </div>
    </PagePanel>
  );
}

export default function SettingsPage() {
  return (
    <Suspense fallback={null}>
      <SettingsContent />
    </Suspense>
  );
}
