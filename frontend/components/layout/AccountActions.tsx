"use client";

import { useRouter } from "next/navigation";
import { useState, useSyncExternalStore } from "react";
import { useTheme } from "next-themes";

import { useAuth } from "@/lib/hooks/useAuth";

/** Initials for the account avatar: "E2E Tester" → "ET", an email → its first letter. */
export function initials(name: string | null | undefined, email: string | null | undefined): string {
  const words = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (words.length > 0) {
    return words
      .slice(0, 2)
      .map((word) => word[0]!.toUpperCase())
      .join("");
  }
  return (email ?? "?").trim().charAt(0).toUpperCase() || "?";
}

/** Theme switch and sign-out, shared by the desktop sidebar menu and the phone's More sheet. */
export function useAccountActions() {
  const router = useRouter();
  const { user, logout } = useAuth();
  const { theme, setTheme, resolvedTheme } = useTheme();
  const [isSigningOut, setIsSigningOut] = useState(false);
  // The theme is only known in the browser; the server pass renders no theme label
  const mounted = useSyncExternalStore(
    () => () => undefined,
    () => true,
    () => false
  );
  const isDark = (theme === "system" ? resolvedTheme : theme) !== "light";

  const signOut = async () => {
    if (isSigningOut) return;
    setIsSigningOut(true);
    try {
      await logout();
      router.replace("/auth/login");
    } finally {
      setIsSigningOut(false);
    }
  };

  return {
    user,
    mounted,
    isDark,
    toggleTheme: () => setTheme(isDark ? "light" : "dark"),
    signOut,
    isSigningOut,
  };
}
