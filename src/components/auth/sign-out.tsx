"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { endSession } from "@/components/auth/end-session";
import { tellTabsSignedOut } from "@/components/auth/use-one-account";
import { LeaveQuestion } from "@/components/leave-question";
import { hasChatDraft } from "@/components/pool/chat-drafts";
import { uploads } from "@/components/uploads/uploads";
import { loadPage } from "@/lib/full-page-load";
import {
  askAboutUnsavedWork,
  forgetEverythingUnsaved,
  hasUnsavedWork,
  keepsTypedText,
} from "@/lib/unsaved-work";

/** What signing out would end or lose, which it asks about first, one after the other. */
const LOSSES = ["text", "typed", "chat", "upload"] as const;
type Loss = (typeof LOSSES)[number];

const isLost: Record<Loss, () => boolean> = {
  text: hasUnsavedWork,
  // Back leaves a typed message in this tab without a question; signing out would delete it.
  typed: () => !hasUnsavedWork() && keepsTypedText(),
  chat: hasChatDraft,
  upload: () => uploads.isBusy(),
};

/** The next one to ask about, after this one was answered. */
const nextLoss = (answered: Loss | null): Loss | null =>
  LOSSES.slice(answered === null ? 0 : LOSSES.indexOf(answered) + 1).find((loss) =>
    isLost[loss](),
  ) ?? null;

/** Signing out for a button, and the question that it may have to ask. Show both. */
export function useSignOut() {
  const [pending, setPending] = useState(false);
  const [asking, setAsking] = useState<Loss | null>(null);
  const goOn = async (answered: Loss | null) => {
    const next = nextLoss(answered);
    setAsking(next);
    if (next === "text") askAboutUnsavedWork();
    if (next !== null) return;
    setPending(true);
    if (!(await endSession())) return setPending(false);
    uploads.stopAll();
    forgetEverythingUnsaved();
    tellTabsSignedOut();
    loadPage("/sign-in");
  };
  return {
    signOut: () => void goOn(null),
    pending,
    question: (
      <SignOutQuestion
        about={asking}
        onStay={() => setAsking(null)}
        onLeave={() => void goOn(asking)}
      />
    ),
  };
}

function SignOutQuestion({
  about,
  onStay,
  onLeave,
}: {
  about: Loss | null;
  onStay: () => void;
  onLeave: () => void;
}) {
  const tUpload = useTranslations("uploads.signOut");
  const tText = useTranslations("campaigns.leave");
  const tChat = useTranslations("nav.unsent");
  const words =
    about === "text" || about === "typed"
      ? {
          title: tText("title"),
          text: tText(about === "typed" ? "typedMessage" : "description"),
          stay: tText("stay"),
          leave: tText("leave"),
        }
      : about === "chat"
        ? {
            title: tChat("title"),
            text: tChat("text"),
            stay: tChat("stay"),
            leave: tChat("leave"),
          }
        : {
            title: tUpload("title"),
            text: tUpload("text"),
            stay: tUpload("stay"),
            leave: tUpload("leave"),
          };
  return <LeaveQuestion open={about !== null} words={words} onStay={onStay} onLeave={onLeave} />;
}
