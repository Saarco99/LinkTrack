"use client";

import { AlertDialog } from "@base-ui/react/alert-dialog";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Button } from "@/components/ui/button";
import type { OpenStep } from "@/server/domain/campaign-steps";

/**
 * What a page does when the artist picks another step in the step bar:
 * `go` when nothing is unsaved, `saving` when the page saves and opens the
 * step itself, `ask` when it has changes it cannot save.
 */
export type LeaveAnswer = "go" | "saving" | "ask";
type Guard = (to: OpenStep) => LeaveAnswer;

const StepGuardContext = createContext<{
  register: (guard: Guard) => () => void;
  /** True when the link may simply open. */
  mayLeave: (to: OpenStep, href: string) => boolean;
} | null>(null);

/** Keeps the step bar from throwing away what was picked or typed on a step. */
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
              <AlertDialog.Close render={<Button />} onClick={() => router.push(target)}>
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

/** Asks `guard` before the step bar opens another step. */
export function useStepGuard(guard: Guard): void {
  const context = use(StepGuardContext);
  useEffect(() => context?.register(guard), [context, guard]);
}

/** Outside a campaign there is nothing to guard. */
export function useMayLeave(): (to: OpenStep, href: string) => boolean {
  return use(StepGuardContext)?.mayLeave ?? (() => true);
}
