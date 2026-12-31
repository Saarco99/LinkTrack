"use client";

import { Dialog } from "@base-ui/react/dialog";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { PixelIcon } from "@/components/pixel/icons";

/** A small window over the feed: from below on a phone, in the middle on a computer. The music goes on. */
export function FeedSheet({
  open,
  onClose,
  title,
  onBack,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  /** Set in a place one step further in: the way back to the first one. */
  onBack?: (() => void) | undefined;
  children: ReactNode;
}) {
  const t = useTranslations("pool.feed");
  return (
    <Dialog.Root open={open} onOpenChange={(now) => (now ? null : onClose())}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-black/70 motion-safe:animate-in motion-safe:fade-in" />
        <Dialog.Popup className="animate-rise fixed inset-x-0 bottom-0 z-50 mx-auto flex max-h-[88dvh] w-full max-w-xl flex-col gap-4 overflow-y-auto border-t bg-card p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] text-card-foreground outline-none md:top-1/2 md:bottom-auto md:-translate-y-1/2 md:border">
          <div className="flex items-start gap-2 pe-11">
            {onBack ? (
              <button
                type="button"
                aria-label={t("back")}
                onClick={onBack}
                className="-ms-3 -mt-2 grid size-11 shrink-0 place-items-center text-muted-foreground hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
              >
                <PixelIcon name="back" className="rtl:-scale-x-100" />
              </button>
            ) : null}
            <Dialog.Title className="font-pixel text-xl wrap-anywhere">{title}</Dialog.Title>
          </div>
          {children}
          <Dialog.Close
            aria-label={t("close")}
            className="absolute end-2 top-2 grid size-11 place-items-center text-muted-foreground hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            <PixelIcon name="close" />
          </Dialog.Close>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
