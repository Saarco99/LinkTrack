"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useState, useTransition } from "react";
import { PersonalCopyNote } from "@/components/plans/personal-copy-note";
import { askServer } from "@/components/press-notice";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { sendByHand } from "@/lib/form";
import { cn } from "@/lib/utils";
import { ADDRESS_MAX, readAddress, type AddressProblem } from "@/server/domain/artist-page/address";
import { changeAddressAction } from "./actions";

type Standing = "yours" | "free" | "changed" | "taken" | "tooMany" | "planNeeded" | AddressProblem;
const GOOD: readonly Standing[] = ["yours", "free", "changed"];
/** Long enough that not every letter is a question to the server. */
const TYPING_PAUSE_MS = 350;

async function askServerAbout(name: string, signal: AbortSignal): Promise<Standing | null> {
  try {
    const query = new URLSearchParams({ name });
    const response = await fetch(`/api/artist-page/address?${query.toString()}`, { signal });
    if (!response.ok) return null;
    return ((await response.json()) as { answer: Standing }).answer;
  } catch {
    return null;
  }
}

/** Whether the artist's plan lets them choose the name, or what would. */
export type AddressChoice = "open" | { planName: string } | "personalCopy";

/** The address of the page, with an answer while it is typed. Changing it is a step of its own. */
export function AddressTab({ address, host }: { address: string; host: string }) {
  const t = useTranslations("artistPage.address");
  const [typed, setTyped] = useState(address);
  /** What the server said, and about which words. */
  const [answer, setAnswer] = useState<{ about: string; standing: Standing } | null>(null);
  const [changing, startChanging] = useTransition();

  const read = readAddress(typed);
  const isYours = read.ok && read.address === address;
  useEffect(() => {
    if (!read.ok || isYours) return;
    const stop = new AbortController();
    const timer = setTimeout(() => {
      void askServerAbout(typed, stop.signal).then((standing) => {
        if (standing && !stop.signal.aborted) setAnswer({ about: typed, standing });
      });
    }, TYPING_PAUSE_MS);
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [typed, read.ok, isYours]);

  const said = answer?.about === typed ? answer.standing : null;
  const standing: Standing | null = !read.ok ? read.error : isYours ? (said ?? "yours") : said;

  const change = () => {
    if (!read.ok || isYours) return;
    startChanging(async () => {
      const result = await askServer(() => changeAddressAction(typed));
      if (!result.reached) return;
      const changed = result.answer;
      if (changed.ok) setTyped(changed.address);
      setAnswer(
        changed.ok
          ? { about: changed.address, standing: "changed" }
          : { about: typed, standing: changed.error },
      );
    });
  };
  const isWrong = standing !== null && !GOOD.includes(standing);

  return (
    <form
      action={change}
      onSubmit={(event) => sendByHand(event, change)}
      noValidate
      className="flex max-w-md flex-col gap-4"
    >
      <div className="flex flex-col gap-2">
        <Label htmlFor="address">{t("label")}</Label>
        {/* A web address runs from left to right in every language. */}
        <div dir="ltr" className="flex items-center gap-1">
          <span className="shrink-0 text-sm text-muted-foreground max-[22.5rem]:max-w-28 max-[22.5rem]:truncate">
            {host}/@
          </span>
          <Input
            id="address"
            name="address"
            value={typed}
            onChange={(event) => setTyped(event.currentTarget.value)}
            maxLength={ADDRESS_MAX + host.length + 12}
            autoCapitalize="none"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            aria-describedby="address-standing address-hint"
            aria-invalid={isWrong || undefined}
          />
        </div>
        <p
          id="address-standing"
          role="status"
          className={cn("min-h-5 text-sm", isWrong ? "text-destructive" : "text-success")}
        >
          {standing ? t(`standing.${standing}`) : null}
        </p>
        <p id="address-hint" className="text-sm text-muted-foreground">
          {t("hint")}
        </p>
      </div>
      <Button type="submit" className="self-start" pending={changing} disabled={isYours || isWrong}>
        {t("change")}
      </Button>
    </form>
  );
}

/** The address LinkTrack made, or one that stayed from a plan that ended. */
export function FixedAddress({
  address,
  host,
  choice,
}: {
  address: string;
  host: string;
  choice: Exclude<AddressChoice, "open">;
}) {
  const t = useTranslations("artistPage.address");
  return (
    <div className="flex max-w-prose flex-col items-start gap-4">
      <div className="flex max-w-full flex-col gap-1">
        <h2 className="text-sm font-medium">{t("label")}</h2>
        <p dir="ltr" className="break-words">
          {host}/@{address}
        </p>
      </div>
      {choice === "personalCopy" ? (
        <PersonalCopyNote titleId="address-note" headingClassName="font-pixel text-lg" />
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            {t("plan.line", { plan: choice.planName, example: `${host}/@novalights` })}
          </p>
          <Link href="/settings/plan" className={buttonVariants({ variant: "outline" })}>
            {t("plan.link")}
          </Link>
        </>
      )}
    </div>
  );
}
