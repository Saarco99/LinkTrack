"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useId, useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";

/** The campaign last offered in this browser, or `NEVER` once the artist said so. */
const OFFERED_KEY = "linktrack:preset-offer";
const NEVER = "never";

function lastOffered(): string | null {
  try {
    return window.localStorage.getItem(OFFERED_KEY);
  } catch {
    return null; // The browser keeps nothing: offering twice does no harm.
  }
}

function keepOffered(value: string) {
  try {
    window.localStorage.setItem(OFFERED_KEY, value);
  } catch {
    // Only a convenience.
  }
}

/**
 * Offers to save a campaign as a preset, once: when its last message was just
 * approved. It only ever shows after a press, so never in the server's page.
 */
export function PresetOffer({ campaignId, onClose }: { campaignId: string; onClose: () => void }) {
  const t = useTranslations("campaigns.review.presetOffer");
  const id = useId();
  const [wanted] = useState(() => {
    const last = lastOffered();
    return last !== NEVER && last !== campaignId;
  });
  useEffect(() => {
    if (wanted) keepOffered(campaignId);
  }, [wanted, campaignId]);
  if (!wanted) return null;
  return (
    <div role="group" aria-labelledby={id} className="flex flex-col gap-2">
      <p id={id} className="text-sm">
        {t("question")}
      </p>
      <div className="flex flex-wrap gap-2">
        <Link
          href={`/campaigns/presets/new?${new URLSearchParams({ from: campaignId })}`}
          className={buttonVariants({ variant: "outline" })}
        >
          {t("save")}
        </Link>
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            keepOffered(NEVER);
            onClose();
          }}
        >
          {t("never")}
        </Button>
      </div>
    </div>
  );
}
