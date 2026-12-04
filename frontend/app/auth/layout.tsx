"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

/** Sign-in, sign-up, email check and password reset: a narrow column between a quiet header and footer. */
export default function AuthLayout({ children }: { children: ReactNode }) {
  const onLogin = usePathname() === "/auth/login";
  return (
    <div className="flex min-h-[100dvh] flex-col bg-background px-5 py-5 md:px-8 md:py-6">
      <header className="flex items-center gap-2.5">
        <span aria-hidden="true" className="grid size-[22px] place-items-center rounded-md bg-sage font-mono text-xs font-semibold text-on-sage">
          C
        </span>
        <span className="flex-1 text-[13.5px] font-semibold">Cognolith</span>
        <Link href={onLogin ? "/auth/register" : "/auth/login"} className="text-mute hover:text-foreground">
          {onLogin ? "Create an account" : "Sign in"}
        </Link>
      </header>
      {/* Fields and buttons are 38px tall here, a step up from the app's 32px */}
      <main className="flex flex-1 items-center justify-center py-12 [&_[data-slot=button]]:h-[38px] [&_[data-slot=input]]:h-[38px]">{children}</main>
      <footer className="font-mono text-[11.5px] text-mute">Self-hosted</footer>
    </div>
  );
}
