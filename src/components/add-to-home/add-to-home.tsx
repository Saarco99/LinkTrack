"use client";

import { Dialog } from "@base-ui/react/dialog";
import { useTranslations } from "next-intl";
import { useId, type ReactNode } from "react";
import { PixelIcon } from "@/components/pixel/icons";
import { Button } from "@/components/ui/button";
import type { HomeScreenWay } from "@/lib/home-screen";
import { cn } from "@/lib/utils";
import {
  dismissHomeScreenCard,
  runInstallPrompt,
  useHomeScreenDismissed,
  useHomeScreenWay,
} from "./home-screen-store";

type OfferedWay = Exclude<HomeScreenWay, "installed" | "none">;

export function isOffered(way: HomeScreenWay): way is OfferedWay {
  return way !== "installed" && way !== "none";
}

/** Safari's Share symbol: a box with an arrow pointing up out of it. */
function ShareSymbol() {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="size-6"
    >
      <path d="M12 3v12" />
      <path d="M8 7l4-4 4 4" />
      <path d="M8.5 10H7a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1v-9a1 1 0 0 0-1-1h-1.5" />
    </svg>
  );
}

/** The "Add to Home Screen" symbol in the Share menu: a plus in a rounded square. */
function AddSymbol() {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      className="size-6"
    >
      <rect x="4" y="4" width="16" height="16" rx="4" />
      <path d="M12 8.5v7M8.5 12h7" />
    </svg>
  );
}

function Step({
  number,
  symbol,
  children,
}: {
  number: number;
  symbol: ReactNode;
  children: ReactNode;
}) {
  return (
    <li className="flex items-start gap-3">
      <span
        aria-hidden
        className="grid size-7 shrink-0 place-items-center rounded-md bg-primary font-pixel text-primary-foreground"
      >
        {number}
      </span>
      <span className="grid size-11 shrink-0 place-items-center pixel-box border bg-background text-signal">
        {symbol}
      </span>
      <span className="min-w-0 flex-1 text-sm leading-relaxed">{children}</span>
    </li>
  );
}

/** Apple allows no install from a page, so this shows the two Share menu steps. */
function IosSteps({ way, trigger }: { way: "iosSafari" | "iosOther"; trigger: ReactNode }) {
  const t = useTranslations("addToHome.ios");
  return (
    <Dialog.Root>
      {trigger}
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-black/70 motion-safe:animate-in motion-safe:fade-in" />
        <Dialog.Popup className="animate-rise fixed inset-x-4 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-50 mx-auto flex max-h-[calc(100dvh-2rem)] max-w-md flex-col gap-4 overflow-y-auto pixel-box border bg-card p-5 text-card-foreground">
          <Dialog.Title className="font-pixel text-xl">{t("title")}</Dialog.Title>
          <Dialog.Description className="text-sm text-muted-foreground">
            {t("intro")}
          </Dialog.Description>
          <ol className="flex flex-col gap-4">
            <Step number={1} symbol={<ShareSymbol />}>
              {t(way === "iosSafari" ? "share" : "shareOther")}
            </Step>
            <Step number={2} symbol={<AddSymbol />}>
              {t("add")}
            </Step>
          </ol>
          <p className="text-xs text-muted-foreground">{t("missing")}</p>
          <Dialog.Close render={<Button type="button" className="self-end" />}>
            {t("close")}
          </Dialog.Close>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** One tap installs where the browser gives a prompt; on iOS it opens the steps. */
export function AddButton({ way, className }: { way: OfferedWay; className?: string }) {
  const t = useTranslations("addToHome");
  const content = (
    <>
      <PixelIcon name="phone" />
      {t("button")}
    </>
  );
  if (way === "prompt") {
    return (
      <Button type="button" className={className} onClick={() => void runInstallPrompt()}>
        {content}
      </Button>
    );
  }
  return (
    <IosSteps
      way={way}
      trigger={
        <Dialog.Trigger render={<Button type="button" className={className} />}>
          {content}
        </Dialog.Trigger>
      }
    />
  );
}

/**
 * Home: a card on touch screens until the artist adds the app or chooses
 * "Not now". The Account page keeps the button for later.
 */
export function AddToHomeCard() {
  const t = useTranslations("addToHome.card");
  const way = useHomeScreenWay();
  const dismissed = useHomeScreenDismissed();
  const headingId = useId();
  if (!isOffered(way) || dismissed) return null;
  return (
    <section
      aria-labelledby={headingId}
      data-testid="add-to-home-card"
      className="hidden flex-col gap-3 pixel-box border border-primary bg-card p-4 pointer-coarse:flex"
    >
      <div className="flex items-start gap-3">
        <PixelIcon name="phone" className="mt-1 size-5 text-primary" />
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id={headingId} className="font-pixel text-lg">
            {t("title")}
          </h2>
          <p className="text-sm text-muted-foreground">{t("body")}</p>
        </div>
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="ghost" onClick={dismissHomeScreenCard}>
          {t("notNow")}
        </Button>
        <AddButton way={way} />
      </div>
    </section>
  );
}

/** Account: always offers the button where this browser can add the app. */
export function AddToHomeSection({ className }: { className?: string }) {
  const t = useTranslations("addToHome.section");
  const way = useHomeScreenWay();
  const headingId = useId();
  if (!isOffered(way)) return null;
  return (
    <section
      aria-labelledby={headingId}
      className={cn(
        "flex flex-wrap items-center justify-between gap-3 pixel-box border bg-card p-4",
        className,
      )}
    >
      <div className="flex min-w-0 flex-col gap-1">
        <h2 id={headingId} className="font-pixel text-lg">
          {t("title")}
        </h2>
        <p className="text-sm text-muted-foreground">{t("body")}</p>
      </div>
      <AddButton way={way} />
    </section>
  );
}
