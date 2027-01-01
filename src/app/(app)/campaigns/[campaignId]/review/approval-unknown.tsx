"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { startTransition, useCallback, useState } from "react";
import { useBackOnline } from "@/components/use-back-online";

/** "asked": an approval got no answer. "shown": since then, the page was read again. */
type Unknown = "no" | "asked" | "shown";

/**
 * After an approval that got no answer nobody here knows whether it counted:
 * the request may have arrived. The page is read again as soon as LinkTrack
 * answers, and says so. It never approves again by itself (CLAUDE.md §2.1).
 */
export function useApprovalUnknown(): {
  unknown: Unknown;
  setUnknown: (isUnknown: boolean) => void;
} {
  const router = useRouter();
  const [unknown, setState] = useState<Unknown>("no");
  useBackOnline(unknown === "asked", () =>
    // One transition: the words change together with the page they are about.
    startTransition(() => {
      router.refresh();
      setState("shown");
    }),
  );
  const setUnknown = useCallback((isUnknown: boolean) => setState(isUnknown ? "asked" : "no"), []);
  return { unknown, setUnknown };
}

export function ApprovalUnknown({ unknown }: { unknown: Exclude<Unknown, "no"> }) {
  const t = useTranslations("campaigns.review.approvalUnknown");
  return t(unknown);
}
