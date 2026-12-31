"use client";

import { Dialog } from "@base-ui/react/dialog";
import { useId, useRef } from "react";
import { ChatPanel, type WhichChat } from "./chat-panel";

/**
 * A chat over the page: from below on a phone, at the side on a computer. The
 * page behind it stays as it is, and what plays there goes on.
 */
export function ChatSheet({
  open,
  onOpenChange,
  ...which
}: WhichChat & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const id = useId();
  const popup = useRef<HTMLDivElement>(null);
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-black/70 motion-safe:animate-in motion-safe:fade-in" />
        <Dialog.Popup
          ref={popup}
          aria-labelledby={id}
          // Its name is read first. The field takes the focus once the chat is there.
          initialFocus={popup}
          className="animate-rise fixed inset-x-0 bottom-0 z-50 flex h-[min(88dvh,44rem)] flex-col border-t bg-card pb-[env(safe-area-inset-bottom)] text-card-foreground outline-none sm:inset-y-0 sm:start-auto sm:end-0 sm:h-auto sm:w-104 sm:border-s sm:border-t-0"
        >
          <ChatPanel
            {...which}
            headingId={id}
            onClose={() => onOpenChange(false)}
            autoFocus
            className="flex-1"
          />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
