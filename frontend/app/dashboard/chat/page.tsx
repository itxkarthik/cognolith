"use client";

import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { ChatInput } from "@/components/features/chat/ChatInput";
import { createChatSession } from "@/lib/api/chat";

// Wide screens: a place to start a chat. Phones show the chat list here instead (see layout.tsx).
export default function ChatPage() {
  const router = useRouter();

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-5 px-8 py-10">
      <div className="flex flex-col items-center gap-1 text-center">
        <h2 className="text-[17px] font-semibold">Ask your notes and documents</h2>
        <p className="max-w-md text-mute">Answers cite the notes and files they use. Everything runs on this server.</p>
      </div>
      <div className="w-full max-w-[700px]">
        <ChatInput
          placeholder="What did I plan for Lisbon?"
          onSend={async (question) => {
            try {
              const session = await createChatSession({ title: question.slice(0, 80) });
              router.push(`/dashboard/chat/${session.id}?ask=${encodeURIComponent(question)}`);
            } catch (caught) {
              toast.error(caught instanceof Error ? caught.message : "The chat could not be started.");
              throw caught; // keeps the question in the box
            }
          }}
        />
      </div>
    </div>
  );
}
