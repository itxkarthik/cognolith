"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ChevronRight,
  FileText,
  HelpCircle,
  Home,
  LogOut,
  MessageSquare,
  MoonStar,
  MoreHorizontal,
  PenLine,
  Plus,
  Search,
  Settings,
  Share2,
  SunMedium,
  Trash2,
  type LucideIcon,
} from "lucide-react";

import { Drawer, DrawerClose, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle, DrawerTrigger } from "@/components/ui/drawer";
import { Button } from "@/components/ui";
import { useAccountActions } from "@/components/layout/AccountActions";
import { isActiveRoute } from "@/components/layout/Sidebar";
import { cn } from "@/lib/utils/cn";

const TABS: { href: string; label: string; icon: LucideIcon }[] = [
  { href: "/dashboard", label: "Home", icon: Home },
  { href: "/dashboard/notes", label: "Notes", icon: PenLine },
];
const TABS_AFTER_NEW: { href: string; label: string; icon: LucideIcon }[] = [
  { href: "/dashboard/chat", label: "Chat", icon: MessageSquare },
];
const MORE: { href: string; label: string; icon: LucideIcon }[] = [
  { href: "/dashboard/documents", label: "Documents", icon: FileText },
  { href: "/dashboard/knowledge-graph", label: "Graph", icon: Share2 },
  { href: "/dashboard/search", label: "Search", icon: Search },
  { href: "/dashboard/trash", label: "Trash", icon: Trash2 },
  { href: "/dashboard/settings", label: "Settings", icon: Settings },
  { href: "/dashboard/support", label: "Support", icon: HelpCircle },
];

const tab =
  "flex h-[52px] flex-1 flex-col items-center justify-center gap-0.5 rounded-[10px] text-[10.5px] font-medium leading-[14px] text-mute transition-colors hover:text-foreground";

function TabLink({ href, label, icon: Icon, active }: { href: string; label: string; icon: LucideIcon; active: boolean }) {
  return (
    <Link href={href} aria-current={active ? "page" : undefined} className={cn(tab, active && "bg-sage-soft text-sage")}>
      <Icon className="size-5" strokeWidth={1.75} aria-hidden="true" />
      {label}
    </Link>
  );
}

/** Phone navigation: a floating tab bar, with the rest of the app in a bottom sheet. */
export function MobileNavigation() {
  const pathname = usePathname();
  const { mounted, isDark, toggleTheme, signOut, isSigningOut } = useAccountActions();
  const moreActive = MORE.some((item) => isActiveRoute(pathname, item.href));

  return (
    <nav
      aria-label="Main"
      className="glass-layer fixed inset-x-3 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-40 flex items-center gap-1 rounded-2xl p-1.5 md:hidden"
    >
      {TABS.map((item) => (
        <TabLink key={item.href} {...item} active={isActiveRoute(pathname, item.href)} />
      ))}
      <Link
        href="/dashboard/notes?new=1"
        aria-label="New note"
        className="grid h-[52px] w-[52px] shrink-0 place-items-center rounded-[10px] bg-sage text-on-sage"
      >
        <Plus className="size-5" strokeWidth={2} aria-hidden="true" />
      </Link>
      {TABS_AFTER_NEW.map((item) => (
        <TabLink key={item.href} {...item} active={isActiveRoute(pathname, item.href)} />
      ))}

      <Drawer>
        <DrawerTrigger asChild>
          <button type="button" className={cn(tab, moreActive && "bg-sage-soft text-sage")}>
            <MoreHorizontal className="size-5" strokeWidth={1.75} aria-hidden="true" />
            More
          </button>
        </DrawerTrigger>
        <DrawerContent>
        <DrawerHeader>
          <DrawerTitle className="text-base">More</DrawerTitle>
          <DrawerDescription className="sr-only">The rest of your workspace, theme and sign-out.</DrawerDescription>
        </DrawerHeader>
        <ul className="mx-3 overflow-hidden rounded-xl border border-border">
          {MORE.map(({ href, label, icon: Icon }) => (
            <li key={href} className="border-t border-border first:border-t-0">
              <DrawerClose asChild>
                <Link
                  href={href}
                  aria-current={isActiveRoute(pathname, href) ? "page" : undefined}
                  className="flex min-h-[52px] items-center gap-3 px-3.5 text-[15px] hover:bg-subtle aria-[current=page]:text-sage"
                >
                  <Icon className="size-5 text-mute" strokeWidth={1.75} aria-hidden="true" />
                  <span className="flex-1 font-medium">{label}</span>
                  <ChevronRight className="size-4 text-mute" aria-hidden="true" />
                </Link>
              </DrawerClose>
            </li>
          ))}
        </ul>
        <div className="flex gap-2 px-3 pt-4">
          <Button type="button" variant="outline" className="h-11 flex-1" onClick={toggleTheme}>
            {mounted && isDark ? <SunMedium aria-hidden="true" /> : <MoonStar aria-hidden="true" />}
            {mounted ? (isDark ? "Light theme" : "Dark theme") : "Switch theme"}
          </Button>
          <Button type="button" variant="outline" className="h-11 flex-1 border-danger/40 text-danger" onClick={() => void signOut()}>
            <LogOut aria-hidden="true" />
            {isSigningOut ? "Signing out…" : "Sign out"}
          </Button>
        </div>
        </DrawerContent>
      </Drawer>
    </nav>
  );
}
