"use client";

import type { CSSProperties, ReactNode } from "react";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";

import { CommandCenter } from "@/components/layout/CommandCenter";
import { MobileNavigation } from "@/components/layout/MobileNavigation";
import { AppSidebar } from "@/components/layout/Sidebar";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ErrorBoundary } from "@/components/shared/ErrorBoundary";
import { usePreference } from "@/lib/devicePreferences";
import { useAuthStore } from "@/store/authStore";

interface DashboardLayoutProps {
  children: ReactNode;
}

const SIDEBAR_EVENT = "cognolith-sidebar-change";
const SIDEBAR_STORAGE_KEY = "cognolith-sidebar-expanded";
const LEGACY_SIDEBAR_STORAGE_KEY = "pka-sidebar-expanded";

function subscribeToSidebar(callback: () => void) {
  window.addEventListener("storage", callback);
  window.addEventListener(SIDEBAR_EVENT, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(SIDEBAR_EVENT, callback);
  };
}

function getSidebarSnapshot() {
  const storedValue =
    window.localStorage.getItem(SIDEBAR_STORAGE_KEY) ??
    window.localStorage.getItem(LEGACY_SIDEBAR_STORAGE_KEY);
  return storedValue !== "false";
}

export function DashboardLayout({ children }: DashboardLayoutProps) {
  const router = useRouter();
  const { isAuthenticated, hasHydrated } = useAuthStore();
  const isSidebarExpanded = useSyncExternalStore(subscribeToSidebar, getSidebarSnapshot, () => true);
  const [editorSize] = usePreference("editorSize");
  const [density] = usePreference("density");

  // globals.css turns these into the editor's text size and list row height
  useEffect(() => {
    document.documentElement.dataset.editorSize = editorSize;
    document.documentElement.dataset.density = density;
  }, [editorSize, density]);

  const setSidebarExpanded = useCallback((expanded: boolean) => {
    window.localStorage.setItem(SIDEBAR_STORAGE_KEY, String(expanded));
    window.localStorage.removeItem(LEGACY_SIDEBAR_STORAGE_KEY);
    window.dispatchEvent(new Event(SIDEBAR_EVENT));
  }, []);

  useEffect(() => {
    if (hasHydrated && !isAuthenticated) {
      router.push("/auth/login");
    }
  }, [hasHydrated, isAuthenticated, router]);

  if (!hasHydrated) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-background text-mute" role="status">
        <p className="font-mono text-xs">Opening your workspace…</p>
      </div>
    );
  }

  if (!isAuthenticated) {
    return null;
  }

  return (
    <ErrorBoundary>
      <TooltipProvider delayDuration={300}>
      <SidebarProvider
        open={isSidebarExpanded}
        onOpenChange={setSidebarExpanded}
        style={{ "--sidebar-width": "14.5rem", "--sidebar-width-icon": "3.5rem" } as CSSProperties}
      >
        <AppSidebar />
        <MobileNavigation />
        <CommandCenter onToggleSidebar={() => setSidebarExpanded(!isSidebarExpanded)} />
        {/* The page's panel: flat, a 1px border, inset from the window (no shadow) */}
        <SidebarInset className="min-w-0 bg-panel pb-[calc(6.5rem+env(safe-area-inset-bottom))] md:border md:border-border md:pb-0 md:peer-data-[variant=inset]:rounded-xl md:peer-data-[variant=inset]:shadow-none">
          {children}
        </SidebarInset>
      </SidebarProvider>
      </TooltipProvider>
    </ErrorBoundary>
  );
}
