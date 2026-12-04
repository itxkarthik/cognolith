"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo } from "react";
import { toast } from "sonner";
import {
  FileText,
  Home,
  LogOut,
  MessageSquare,
  MoonStar,
  Plus,
  PenLine,
  Search,
  Settings,
  Share2,
  SunMedium,
  Trash2,
  User,
  type LucideIcon,
} from "lucide-react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui";
import { Kbd } from "@/components/ui/kbd";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import { initials, useAccountActions } from "@/components/layout/AccountActions";
import { openCommandPalette } from "@/components/layout/CommandCenter";
import { useTextPrompt } from "@/components/ui/text-prompt";
import { useNoteStore } from "@/store/noteStore";
import type { NoteFolder } from "@/types";

type NavItem = { href: string; label: string; icon: LucideIcon };

const MAIN_NAV: NavItem[] = [
  { href: "/dashboard", label: "Home", icon: Home },
  { href: "/dashboard/notes", label: "Notes", icon: PenLine },
  { href: "/dashboard/documents", label: "Documents", icon: FileText },
  { href: "/dashboard/chat", label: "Chat", icon: MessageSquare },
  { href: "/dashboard/knowledge-graph", label: "Graph", icon: Share2 },
];

const WORKSPACE_NAV: NavItem[] = [
  { href: "/dashboard/trash", label: "Trash", icon: Trash2 },
  { href: "/dashboard/settings", label: "Settings", icon: Settings },
];

export function isActiveRoute(pathname: string, href: string): boolean {
  return href === "/dashboard" ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
}

function NavMenu({ items, pathname, label }: { items: NavItem[]; pathname: string; label: string }) {
  return (
    <SidebarMenu aria-label={label}>
      {items.map(({ href, label: itemLabel, icon: Icon }) => {
        const active = isActiveRoute(pathname, href);
        return (
          <SidebarMenuItem key={href}>
            <SidebarMenuButton asChild isActive={active} tooltip={itemLabel}>
              <Link href={href} aria-current={active ? "page" : undefined}>
                <Icon strokeWidth={1.75} aria-hidden="true" />
                <span>{itemLabel}</span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        );
      })}
    </SidebarMenu>
  );
}

/** Folders in tree order, each with its depth, so nesting reads as indentation. */
export function flattenFolders(folders: NoteFolder[]): { folder: NoteFolder; depth: number }[] {
  const children = new Map<number | null, NoteFolder[]>();
  for (const folder of folders) {
    const parent = folders.some((other) => other.id === folder.parent_folder_id) ? (folder.parent_folder_id ?? null) : null;
    children.set(parent, [...(children.get(parent) ?? []), folder]);
  }
  const out: { folder: NoteFolder; depth: number }[] = [];
  const walk = (parent: number | null, depth: number) => {
    for (const folder of [...(children.get(parent) ?? [])].sort((a, b) => a.name.localeCompare(b.name))) {
      out.push({ folder, depth });
      walk(folder.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

function FolderNav({ pathname }: { pathname: string }) {
  const router = useRouter();
  const folders = useNoteStore((state) => state.folders);
  const activeFolderId = useNoteStore((state) => state.filters.folderId);
  const fetchFolders = useNoteStore((state) => state.fetchFolders);
  const createFolder = useNoteStore((state) => state.createFolder);
  const { ask, dialog } = useTextPrompt();
  const rows = useMemo(() => flattenFolders(folders), [folders]);
  const onNotes = isActiveRoute(pathname, "/dashboard/notes");

  useEffect(() => {
    void fetchFolders();
  }, [fetchFolders]);

  const newFolder = async () => {
    const name = await ask({ title: "New folder", label: "Folder name", confirmLabel: "Create" });
    if (!name) return;
    try {
      const folder = await createFolder({ name });
      router.push(`/dashboard/notes?folder=${folder.id}`);
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "The folder could not be created.");
    }
  };

  return (
    <SidebarGroup className="group-data-[collapsible=icon]:hidden">
      {dialog}
      <SidebarGroupLabel className="font-mono text-[11px] font-medium tracking-[0.02em] text-mute">FOLDERS</SidebarGroupLabel>
      <SidebarGroupAction aria-label="New folder" title="New folder" onClick={() => void newFolder()}>
        <Plus aria-hidden="true" />
      </SidebarGroupAction>
      <SidebarMenu>
        {rows.length === 0 ? (
          <p className="px-2 py-1 text-mute">No folders yet</p>
        ) : (
          rows.map(({ folder, depth }) => {
            const active = onNotes && activeFolderId === folder.id;
            return (
              <SidebarMenuItem key={folder.id}>
                <SidebarMenuButton asChild isActive={active}>
                  <Link
                    href={`/dashboard/notes?folder=${folder.id}`}
                    aria-current={active ? "page" : undefined}
                    style={{ paddingLeft: `${depth * 12 + 8}px` }}
                  >
                    <span aria-hidden="true" className={`size-2 shrink-0 rounded-[2px] ${active ? "bg-sage" : "bg-mute"}`} />
                    <span className="truncate">{folder.name}</span>
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
            );
          })
        )}
      </SidebarMenu>
    </SidebarGroup>
  );
}

function AccountMenu() {
  const { user, mounted, isDark, toggleTheme, signOut, isSigningOut } = useAccountActions();

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton size="lg" tooltip="Account" aria-label="Account menu" className="h-11">
              <span className="grid size-[26px] shrink-0 place-items-center rounded-full bg-subtle font-mono text-[10.5px] font-medium text-foreground">
                {initials(user?.full_name, user?.email)}
              </span>
              <span className="flex min-w-0 flex-col leading-tight">
                <span className="truncate font-medium text-foreground">{user?.full_name || user?.email || "Account"}</span>
                <span className="truncate font-mono text-[11px] text-mute">{user?.email}</span>
              </span>
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="start" className="w-56">
            <DropdownMenuItem asChild>
              <Link href="/dashboard/settings">
                <User aria-hidden="true" />
                Profile and settings
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={toggleTheme}>
              {mounted && isDark ? <SunMedium aria-hidden="true" /> : <MoonStar aria-hidden="true" />}
              {mounted ? (isDark ? "Light theme" : "Dark theme") : "Switch theme"}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={() => void signOut()}>
              <LogOut aria-hidden="true" />
              {isSigningOut ? "Signing out…" : "Sign out"}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

/** Desktop navigation (shadcn Sidebar, "icon" collapse: a strip of icons when closed). */
export function AppSidebar() {
  const pathname = usePathname();

  return (
    <Sidebar collapsible="icon" variant="inset" className="border-r-0">
      <SidebarHeader className="gap-4 pt-3.5">
        <div className="flex items-center gap-2.5 px-1.5 group-data-[collapsible=icon]:flex-col group-data-[collapsible=icon]:px-0">
          <span
            aria-hidden="true"
            className="grid size-[22px] shrink-0 place-items-center rounded-md bg-sage font-mono text-xs font-semibold text-on-sage"
          >
            C
          </span>
          <span className="flex-1 text-[13.5px] font-semibold group-data-[collapsible=icon]:sr-only">Cognolith</span>
          <SidebarTrigger className="text-mute" aria-label="Toggle sidebar" />
        </div>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              onClick={openCommandPalette}
              tooltip="Search (Ctrl K)"
              aria-label="Search, Control K"
              className="border border-border bg-panel text-mute"
            >
              <Search strokeWidth={1.75} aria-hidden="true" />
              <span className="flex-1">Search</span>
              <Kbd className="group-data-[collapsible=icon]:hidden">Ctrl K</Kbd>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      <SidebarContent>
        <SidebarGroup>
          <NavMenu items={MAIN_NAV} pathname={pathname} label="Main" />
        </SidebarGroup>
        <FolderNav pathname={pathname} />
        <SidebarGroup className="mt-auto">
          <NavMenu items={WORKSPACE_NAV} pathname={pathname} label="Workspace" />
        </SidebarGroup>
      </SidebarContent>

      <SidebarFooter className="border-t border-border">
        <AccountMenu />
      </SidebarFooter>
    </Sidebar>
  );
}
