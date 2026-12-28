"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef } from "react";
import { Button, buttonVariants } from "@/components/ui/button";

/** The campaigns offered in this browser, newest last, or `NEVER` once the artist said so. */
const OFFERED_KEY = "linktrack:preset-offer";
const NEVER = "never";
const KEPT = 50;

function offered(): string[] {
  try {
    return (window.localStorage.getItem(OFFERED_KEY) ?? "").split(" ").filter(Boolean);
  } catch {
    return []; // The browser keeps nothing: offering twice does no harm.
  }
}

function keepOffered(value: string) {
  try {
    window.localStorage.setItem(OFFERED_KEY, value);
  } catch {
    // Only a convenience.
  }
}

/** Whether to offer this campaign as a preset: not yet offered, and not refused for good. */
export function mayOfferPreset(campaignId: string): boolean {
  const before = offered();
  return !before.includes(NEVER) && !before.includes(campaignId);
}

/** Offers to save a campaign as a preset, once: when its last message was just approved. */
export function PresetOffer({
  campaignId,
  list,
  onNever,
  onLeave,
}: {
  campaignId: string;
  /** The list a preset would send to; null when the campaign's people are not one list. */
  list: string | null;
  onNever: () => void;
  /** The artist went to another page. */
  onLeave: () => void;
}) {
  const t = useTranslations("campaigns.review.presetOffer");
  const id = useId();
  const leaving = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    clearTimeout(leaving.current);
    if (mayOfferPreset(campaignId)) {
      keepOffered([...offered(), campaignId].slice(-KEPT).join(" "));
    }
    // Next.js keeps this page: without this the offer is there again on a later
    // visit. After a moment, because React's development check stops and starts
    // every effect once.
    return () => {
      leaving.current = setTimeout(onLeave, 0);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on showing and hiding
  }, [campaignId]);
  return (
    <div role="group" aria-labelledby={id} className="flex flex-col gap-2">
      <p id={id} className="text-sm">
        {list === null ? t("question") : t("questionWithList", { list })}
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
            onNever();
          }}
        >
          {t("never")}
        </Button>
      </div>
    </div>
  );
}
