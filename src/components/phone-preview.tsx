"use client";

import { useTranslations } from "next-intl";
import {
  useEffect,
  useId,
  useRef,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Tailwind's `lg`: from here on a preview stands beside the settings. */
const WIDE = "(min-width: 64rem)";

function watchWidth(onChange: () => void): () => void {
  const wide = window.matchMedia(WIDE);
  wide.addEventListener("change", onChange);
  return () => wide.removeEventListener("change", onChange);
}

export interface PhonePreview {
  id: string;
  dialog: RefObject<HTMLDialogElement | null>;
  /** The preview has its own column. Also said by the server, which cannot know. */
  wide: boolean;
}

/** A preview beside the settings on a wide screen, and one tap away on a phone. */
export function usePhonePreview(): PhonePreview {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const wide = useSyncExternalStore(
    watchWidth,
    () => window.matchMedia(WIDE).matches,
    () => true,
  );
  return { id, dialog, wide };
}

/** Opens the preview. Not there on a wide screen, where the preview is in sight. */
export function ShowPreview({
  preview: { id, dialog },
  sticky = false,
}: {
  preview: PhonePreview;
  /** Stays above the menu while the settings around it scroll. */
  sticky?: boolean;
}) {
  const t = useTranslations("phonePreview");
  return (
    <Button
      type="button"
      variant="secondary"
      size={sticky ? "lg" : "sm"}
      aria-haspopup="dialog"
      aria-controls={id}
      onClick={(event) => {
        // Safari does not focus a button that is tapped, and closing gives the
        // focus back to what had it.
        event.currentTarget.focus({ preventScroll: true });
        dialog.current?.showModal();
        // The browser would pick the first thing in the preview.
        dialog.current?.querySelector<HTMLElement>("[data-hide-preview]")?.focus();
      }}
      className={cn(
        "lg:hidden",
        sticky &&
          "sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom)+var(--dock-space))] z-10 self-end md:bottom-[calc(1rem+var(--dock-space))]",
      )}
    >
      {t("show")}
    </Button>
  );
}

/** The preview itself, rendered once: in its column, or over the page of a phone. */
export function PreviewPane({
  preview: { id, dialog, wide },
  label,
  className,
  children,
}: {
  preview: PhonePreview;
  /** What is previewed, for the window on a phone. */
  label: string;
  /** Its place beside the settings. */
  className?: string;
  children: ReactNode;
}) {
  const t = useTranslations("phonePreview");
  useEffect(() => {
    const element = dialog.current;
    // Next.js keeps a page that was left, and it must not come back covered.
    return () => element?.close();
  }, [dialog, wide]);

  if (wide) return <div className={cn("min-w-0 max-lg:hidden", className)}>{children}</div>;
  return (
    <dialog
      ref={dialog}
      id={id}
      aria-label={label}
      data-phone-preview
      className="m-0 h-dvh max-h-none w-full max-w-none flex-col overflow-hidden overscroll-contain bg-background text-foreground open:flex"
    >
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-5 pt-[calc(1.25rem+env(safe-area-inset-top))] pb-5">
        {children}
      </div>
      {/* Where the button that opened it was, so the thumb stays where it is. */}
      <div className="flex justify-end border-t border-border px-5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
        <Button type="button" size="lg" data-hide-preview onClick={() => dialog.current?.close()}>
          {t("hide")}
        </Button>
      </div>
    </dialog>
  );
}
