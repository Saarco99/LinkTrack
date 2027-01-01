"use client";

import { AlertDialog } from "@base-ui/react/alert-dialog";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Button } from "@/components/ui/button";
import {
  askAboutUnsavedWork,
  discardUnsavedWork,
  hasUnsavedWork,
  holdUnsavedWork,
  type UnsavedWork,
} from "@/lib/unsaved-work";
import type { OpenStep } from "@/server/domain/campaign-steps";

/**
 * What a page does when the artist picks another step in the step bar:
 * `go` when nothing is unsaved, `saving` when the page saves and opens the
 * step itself, `ask` when it has changes it cannot save.
 */
export type LeaveAnswer = "go" | "saving" | "ask";
type Guard = (to: OpenStep) => LeaveAnswer;
interface StepWork extends UnsavedWork {
  guard: Guard;
}

const StepGuardContext = createContext<{
  register: (guard: Guard) => () => void;
  /** True when the link may simply open. */
  mayLeave: (to: OpenStep, href: string) => boolean;
} | null>(null);

/**
 * The address a press on a link opens in this tab, when that is another page
 * of the app; null for anything the artist keeps this page open with.
 */
function pageOpenedBy(event: MouseEvent): string | null {
  if (event.defaultPrevented || event.button !== 0) return null;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
  const link = event.target instanceof Element ? event.target.closest("a") : null;
  if (!link?.href || link.hasAttribute("download")) return null;
  if (link.target !== "" && link.target !== "_self") return null;
  // The step bar asks the page itself, which may save first.
  if (link.closest("[data-step-nav]")) return null;
  const url = new URL(link.href);
  if (url.origin !== window.location.origin) return null;
  // Filters and jumps on the same page keep what was typed.
  if (url.pathname === window.location.pathname) return null;
  return url.pathname + url.search + url.hash;
}

/** Keeps every way out of a step from throwing away what was picked or typed there. */
export function StepGuardProvider({ children }: { children: ReactNode }) {
  const t = useTranslations("campaigns.leave");
  const router = useRouter();
  const guard = useRef<Guard | null>(null);
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState("");

  const register = useCallback((next: Guard) => {
    guard.current = next;
    return () => {
      if (guard.current === next) guard.current = null;
      // The page is gone, for example because a save on its way opened the
      // next one: a question about it has nothing left to ask.
      setOpen(false);
    };
  }, []);
  const mayLeave = useCallback((to: OpenStep, href: string) => {
    const answer = guard.current?.(to) ?? "go";
    if (answer === "ask") {
      setTarget(href);
      setOpen(true);
    }
    return answer === "go";
  }, []);
  const value = useMemo(() => ({ register, mayLeave }), [register, mayLeave]);

  useEffect(() => {
    // On the window, so it runs before the link opens its page.
    const onClick = (event: MouseEvent) => {
      if (!hasUnsavedWork()) return;
      const href = pageOpenedBy(event);
      if (href === null) return;
      // Next.js opens nothing then. The press still goes on: a menu that the
      // link is in has to close, or it stays open under the question.
      event.preventDefault();
      askAboutUnsavedWork();
      setTarget(href);
      setOpen(true);
    };
    // Closing the tab or typing another address: the browser asks in its own words.
    const onUnload = (event: BeforeUnloadEvent) => {
      if (hasUnsavedWork()) event.preventDefault();
    };
    window.addEventListener("click", onClick, { capture: true });
    window.addEventListener("beforeunload", onUnload);
    return () => {
      window.removeEventListener("click", onClick, { capture: true });
      window.removeEventListener("beforeunload", onUnload);
    };
  }, []);

  return (
    <StepGuardContext value={value}>
      {children}
      <AlertDialog.Root open={open} onOpenChange={setOpen}>
        <AlertDialog.Portal>
          <AlertDialog.Backdrop className="fixed inset-0 z-40 bg-black/70" />
          <AlertDialog.Popup className={dialogClass}>
            <AlertDialog.Title className="font-pixel text-xl">{t("title")}</AlertDialog.Title>
            <AlertDialog.Description className="text-sm text-muted-foreground">
              {t("description")}
            </AlertDialog.Description>
            <div className="flex flex-wrap justify-end gap-2">
              <AlertDialog.Close render={<Button variant="outline" />}>
                {t("stay")}
              </AlertDialog.Close>
              <AlertDialog.Close
                render={<Button />}
                onClick={() => {
                  discardUnsavedWork();
                  router.push(target);
                }}
              >
                {t("leave")}
              </AlertDialog.Close>
            </div>
          </AlertDialog.Popup>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </StepGuardContext>
  );
}

export const dialogClass =
  "fixed inset-x-4 top-1/2 z-50 mx-auto flex max-h-[calc(100dvh-2rem)] max-w-lg -translate-y-1/2 flex-col gap-4 overflow-y-auto pixel-box border bg-card p-5 text-card-foreground";

/**
 * Asks `guard` before the step bar opens another step. While `unsaved`, any
 * other way out asks the artist first.
 */
export function useStepGuard({ guard, unsaved, onAsk, discard }: StepWork): void {
  const context = use(StepGuardContext);
  // The page as it is at the press, without registering again on every key.
  const onLeave = useEffectEvent(guard);
  const onQuestion = useEffectEvent(() => onAsk?.());
  const onDiscard = useEffectEvent(() => discard?.());
  useEffect(() => context?.register((to) => onLeave(to)), [context]);
  useEffect(
    () => holdUnsavedWork({ unsaved, onAsk: () => onQuestion(), discard: () => onDiscard() }),
    [unsaved],
  );
}

/** Outside a campaign there is nothing to guard. */
export function useMayLeave(): (to: OpenStep, href: string) => boolean {
  return use(StepGuardContext)?.mayLeave ?? (() => true);
}
