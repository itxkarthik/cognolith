"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  ChevronRight,
  FileText,
  Files,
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
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import { initials, useAccountActions } from "@/components/layout/AccountActions";
import { openCommandPalette } from "@/components/layout/CommandCenter";
import { useTextPrompt } from "@/components/ui/text-prompt";
import { useNoteStore } from "@/store/noteStore";
import { listNotes } from "@/lib/api/notes";
import { useOpenFolders } from "@/lib/devicePreferences";
import { cn } from "@/lib/utils";
import type { NoteFolder, NoteResponse } from "@/types";
import { BrandMark } from "@/components/shared/BrandMark";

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

/** Each folder's subfolders by parent id, A to Z. A folder whose parent is missing sits at the top level. */
export function folderChildren(folders: NoteFolder[]): Map<number | null, NoteFolder[]> {
  const ids = new Set(folders.map((folder) => folder.id));
  const children = new Map<number | null, NoteFolder[]>();
  for (const folder of [...folders].sort((a, b) => a.name.localeCompare(b.name))) {
    const parent = folder.parent_folder_id != null && ids.has(folder.parent_folder_id) ? folder.parent_folder_id : null;
    children.set(parent, [...(children.get(parent) ?? []), folder]);
  }
  return children;
}

/** The folder and every folder above it: the branches to open so it shows. */
export function folderPath(folderId: number | null, folders: NoteFolder[]): Set<number> {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const path = new Set<number>();
  for (let id = folderId; id !== null && byId.has(id) && !path.has(id); id = byId.get(id)?.parent_folder_id ?? null) {
    path.add(id);
  }
  return path;
}

/** The sidebar's file tree, like Obsidian's explorer: one open path at a time, notes inside their folders. */
function FolderNav({ pathname }: { pathname: string }) {
  const router = useRouter();
  const folders = useNoteStore((state) => state.folders);
  const storeNotes = useNoteStore((state) => state.notes);
  const selectedNote = useNoteStore((state) => state.selectedNote);
  const vaultRevision = useNoteStore((state) => state.vaultRevision);
  const activeFolderId = useNoteStore((state) => state.filters.folderId);
  const fetchFolders = useNoteStore((state) => state.fetchFolders);
  const createFolder = useNoteStore((state) => state.createFolder);
  const setFolderFilter = useNoteStore((state) => state.setFolderFilter);
  const setSelectedNote = useNoteStore((state) => state.setSelectedNote);
  const { ask, dialog } = useTextPrompt();
  const onNotes = isActiveRoute(pathname, "/dashboard/notes");
  const [allNotes, setAllNotes] = useState<NoteResponse[]>([]);
  const children = useMemo(() => folderChildren(folders), [folders]);
  const notesIn = useMemo(() => {
    const ids = new Set(folders.map((folder) => folder.id));
    const byFolder = new Map<number | null, NoteResponse[]>();
    for (const note of [...allNotes].sort((a, b) => (a.title || "Untitled").localeCompare(b.title || "Untitled"))) {
      const folderId = note.folder_id != null && ids.has(note.folder_id) ? note.folder_id : null;
      byFolder.set(folderId, [...(byFolder.get(folderId) ?? []), note]);
    }
    return byFolder;
  }, [allNotes, folders]);

  const [expanded, setExpanded] = useOpenFolders();

  // Opening a note reveals it: its folder path opens and every other branch closes. The note the page picks
  // on load (no note before it) is skipped, so the folders left open before a refresh stay open.
  const selectedId = selectedNote?.id ?? null;
  const selectedFolderId = selectedNote?.folder_id ?? null;
  const previousSelectedId = useRef<number | null>(null);
  useEffect(() => {
    const previous = previousSelectedId.current;
    previousSelectedId.current = selectedId;
    if (previous === selectedId || previous === null || selectedId === null || folders.length === 0) return;
    const path = folderPath(selectedFolderId, folders);
    if ([...path].some((id) => !expanded.has(id))) setExpanded(path);
  }, [expanded, folders, selectedFolderId, selectedId, setExpanded]);

  useEffect(() => {
    void fetchFolders();
  }, [fetchFolders]);

  // The notes page's list is filtered, so the tree loads every note itself, again whenever a note is added, renamed, moved or restored.
  // shortcut: the first 100 notes (the API's page limit); page through them once vaults grow past that.
  const changeKey = storeNotes.map((note) => `${note.id}:${note.title}:${note.folder_id}`).join("|");
  useEffect(() => {
    let active = true;
    listNotes({ skip: 0, limit: 100 })
      .then((response) => active && setAllNotes(response.data ?? []))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [changeKey, folders.length, vaultRevision]);

  const showFolder = (folderId: number | null) => {
    setFolderFilter(folderId);
    if (!onNotes) router.push("/dashboard/notes");
  };

  const toggleFolder = (folder: NoteFolder) => {
    if (expanded.has(folder.id)) {
      // Closing a folder closes everything inside it; a list showing it goes back to all notes
      setExpanded(new Set([...expanded].filter((id) => !folderPath(id, folders).has(folder.id))));
      if (activeFolderId === folder.id) showFolder(null);
    } else {
      setExpanded(folderPath(folder.id, folders));
      showFolder(folder.id);
    }
  };

  // A note picked in the tree also sets the list to where it sits: its folder, or all notes for a note at the root
  const openNote = (note: NoteResponse) => {
    const folderId = note.folder_id != null && folders.some((folder) => folder.id === note.folder_id) ? note.folder_id : null;
    if (activeFolderId !== folderId) setFolderFilter(folderId);
    if (onNotes) setSelectedNote(note);
    else router.push(`/dashboard/notes?note=${note.id}`);
  };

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

  const folderRow = (folder: NoteFolder) => {
    const open = expanded.has(folder.id);
    return (
      <>
        <ChevronRight aria-hidden="true" className={cn("transition-transform duration-150", open && "rotate-90")} />
        <span className={cn("truncate", onNotes && activeFolderId === folder.id && "font-medium text-sage")}>{folder.name}</span>
      </>
    );
  };

  // A folder's open contents: subfolders first, then its notes, each level drawn with an indent guide
  const contents = (folderId: number) => {
    const subfolders = children.get(folderId) ?? [];
    const notes = notesIn.get(folderId) ?? [];
    if (subfolders.length === 0 && notes.length === 0) return <p className="py-1 pl-2 text-[12.5px] text-mute">Empty</p>;
    return (
      <SidebarMenuSub className="mr-0 pr-0">
        {subfolders.map((folder) => (
          <SidebarMenuSubItem key={`folder:${folder.id}`}>
            <SidebarMenuSubButton asChild size="sm" className="w-full text-[13px]">
              <button type="button" aria-expanded={expanded.has(folder.id)} onClick={() => toggleFolder(folder)}>
                {folderRow(folder)}
              </button>
            </SidebarMenuSubButton>
            {expanded.has(folder.id) ? contents(folder.id) : null}
          </SidebarMenuSubItem>
        ))}
        {notes.map((note) => noteLeaf(note, true))}
      </SidebarMenuSub>
    );
  };

  const noteLeaf = (note: NoteResponse, nested: boolean) => {
    const active = onNotes && selectedNote?.id === note.id;
    const label = (active ? selectedNote?.title : note.title) || "Untitled";
    const body = (
      <button type="button" aria-current={active ? "page" : undefined} onClick={() => openNote(note)}>
        <FileText strokeWidth={1.75} aria-hidden="true" className="text-mute" />
        <span className="truncate">{label}</span>
      </button>
    );
    return nested ? (
      <SidebarMenuSubItem key={`note:${note.id}`}>
        <SidebarMenuSubButton asChild isActive={active} size="sm" className="w-full text-[13px]">
          {body}
        </SidebarMenuSubButton>
      </SidebarMenuSubItem>
    ) : (
      <SidebarMenuItem key={`note:${note.id}`}>
        <SidebarMenuButton asChild isActive={active} size="sm" className="text-[13px]">
          {body}
        </SidebarMenuButton>
      </SidebarMenuItem>
    );
  };

  return (
    <SidebarGroup className="group-data-[collapsible=icon]:hidden">
      {dialog}
      <SidebarGroupLabel className="font-mono text-[11px] font-medium tracking-[0.02em] text-mute">FOLDERS</SidebarGroupLabel>
      <SidebarGroupAction aria-label="New folder" title="New folder" onClick={() => void newFolder()}>
        <Plus aria-hidden="true" />
      </SidebarGroupAction>
      <SidebarMenu aria-label="Folders and notes">
        <SidebarMenuItem>
          <SidebarMenuButton size="sm" className="text-[13px]" isActive={onNotes && activeFolderId === null} onClick={() => showFolder(null)}>
            <Files strokeWidth={1.75} aria-hidden="true" />
            <span>All notes</span>
          </SidebarMenuButton>
        </SidebarMenuItem>
        {(children.get(null) ?? []).map((folder) => (
          <SidebarMenuItem key={`folder:${folder.id}`}>
            <SidebarMenuButton size="sm" className="text-[13px]" aria-expanded={expanded.has(folder.id)} onClick={() => toggleFolder(folder)}>
              {folderRow(folder)}
            </SidebarMenuButton>
            {expanded.has(folder.id) ? contents(folder.id) : null}
          </SidebarMenuItem>
        ))}
        {(notesIn.get(null) ?? []).map((note) => noteLeaf(note, false))}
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
          <Link
            href="/dashboard"
            className="flex flex-1 items-center gap-2.5 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-sage/40 group-data-[collapsible=icon]:flex-none"
          >
            <BrandMark />
            <span className="text-[13.5px] font-semibold group-data-[collapsible=icon]:sr-only">Cognolith</span>
          </Link>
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
