"use client";

import { usePathname } from "next/navigation";
import { type ReactNode, useMemo, useState } from "react";

import { ChatList, ChatPanesContext } from "@/components/features/chat/ChatList";
import { PagePanel } from "@/components/layout/PagePanel";
import { cn } from "@/lib/utils/cn";

/** Chat list beside the open conversation; phones show one or the other. */
export default function ChatLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const inSession = pathname !== "/dashboard/chat";
  const [listOpen, setListOpen] = useState(true);
  const panes = useMemo(() => ({ listOpen, toggleList: () => setListOpen((open) => !open) }), [listOpen]);

  return (
    <ChatPanesContext.Provider value={panes}>
      <PagePanel className="h-[calc(100dvh-6.5rem-env(safe-area-inset-bottom))] min-h-0 md:h-[calc(100dvh-1rem-2px)]">
        <div className={cn("grid min-h-0 flex-1 grid-cols-1", listOpen && "min-[860px]:grid-cols-[260px_minmax(0,1fr)]")}>
          <ChatList className={cn(inSession ? "hidden" : "flex", listOpen ? "min-[860px]:flex" : "min-[860px]:hidden")} />
          <div className={cn("min-h-0 min-w-0 flex-col bg-raised", inSession ? "flex" : "hidden min-[860px]:flex")}>{children}</div>
        </div>
      </PagePanel>
    </ChatPanesContext.Provider>
  );
}
