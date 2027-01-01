"use client";

import { AlertDialog } from "@base-ui/react/alert-dialog";
import { Button } from "@/components/ui/button";

/** Asks before something that somebody typed or started goes away. */
export function LeaveQuestion({
  open,
  words,
  onStay,
  onLeave,
}: {
  open: boolean;
  words: { title: string; text: string; stay: string; leave: string };
  onStay: () => void;
  onLeave: () => void;
}) {
  return (
    <AlertDialog.Root open={open} onOpenChange={(isOpen) => (isOpen ? null : onStay())}>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className="fixed inset-0 z-40 bg-black/70 motion-safe:animate-in motion-safe:fade-in" />
        <AlertDialog.Popup className="animate-rise fixed inset-x-4 top-1/2 z-50 mx-auto flex max-h-[calc(100dvh-2rem)] max-w-lg -translate-y-1/2 flex-col gap-4 overflow-y-auto pixel-box border bg-card p-5 text-card-foreground">
          <AlertDialog.Title className="font-pixel text-xl">{words.title}</AlertDialog.Title>
          <AlertDialog.Description className="text-sm text-muted-foreground">
            {words.text}
          </AlertDialog.Description>
          <div className="flex flex-wrap justify-end gap-2">
            <AlertDialog.Close render={<Button variant="outline" />}>
              {words.stay}
            </AlertDialog.Close>
            <Button variant="destructive" onClick={onLeave}>
              {words.leave}
            </Button>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
