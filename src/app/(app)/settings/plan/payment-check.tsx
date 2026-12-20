"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { PixelEqualizer } from "@/components/pixel/equalizer";
import { checkPaymentAction } from "./actions";

const TRIES = 10;
const PAUSE_MS = 3_000;

/**
 * Shown when the artist comes back from paying. The plan counts only once the
 * payment company confirms it, which takes a moment; the address they came
 * back to proves nothing.
 */
export function PaymentCheck() {
  const t = useTranslations("planSettings.payment");
  const router = useRouter();
  const [late, setLate] = useState(false);

  useEffect(() => {
    let stopped = false;
    const pause = () => new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
    async function check() {
      for (let attempt = 0; attempt < TRIES && !stopped; attempt += 1) {
        if (await checkPaymentAction().catch(() => false)) {
          // Without the marker in the address, so a reload does not check again.
          if (!stopped) router.replace("/settings/plan?paid=1");
          return;
        }
        await pause();
      }
      if (!stopped) setLate(true);
    }
    void check();
    return () => {
      stopped = true;
    };
  }, [router]);

  return (
    <p
      role="status"
      className="flex max-w-prose items-center gap-3 pixel-box border bg-card p-4 text-sm"
    >
      {late ? null : <PixelEqualizer className="h-5 shrink-0" />}
      {late ? t("late") : t("checking")}
    </p>
  );
}
