"use client";

import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import type { PageNumbers } from "@/server/domain/artist-page/numbers";

async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Refused, or an insecure page: the address stays on screen to copy by hand.
    return false;
  }
}

/** Whether everybody can open the page, its address, and the button that changes it. */
export function PageStatus({
  isOn,
  takenDownReason,
  url,
  numbers,
  playsSomething,
  mustConfirm,
  pending,
  disabled,
  onTurn,
}: {
  isOn: boolean;
  /** Why an admin took the page down; null for every other page. */
  takenDownReason: string | null;
  url: string;
  numbers: PageNumbers;
  /** There is something to hear on it. */
  playsSomething: boolean;
  /** The artist has to confirm the address of their account first. */
  mustConfirm: boolean;
  pending: boolean;
  disabled: boolean;
  onTurn: (isOn: boolean) => void;
}) {
  const t = useTranslations("artistPage.status");
  const [copied, setCopied] = useState<"copied" | "byHand" | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const shown = useRef(isOn);
  useEffect(() => {
    if (shown.current === isOn) return;
    shown.current = isOn;
    // The button that was pressed is gone. The heading says what it did.
    heading.current?.focus({ preventScroll: true });
  }, [isOn]);
  if (takenDownReason !== null) {
    return (
      <section
        aria-labelledby="page-status"
        className="flex flex-col items-start gap-3 pixel-box border bg-card p-5"
      >
        <h2 id="page-status" className="flex items-center gap-2 font-pixel text-xl">
          <span aria-hidden className="size-3 bg-destructive" />
          {t("takenDown")}
        </h2>
        <p dir="auto" className="max-w-prose wrap-anywhere whitespace-pre-line">
          {t("takenDownWhy", { reason: takenDownReason })}
        </p>
        <p className="max-w-prose text-sm text-muted-foreground">{t("takenDownHint")}</p>
        <Link href="/help/report" className={buttonVariants({ variant: "outline" })}>
          {t("toUs")}
        </Link>
      </section>
    );
  }
  return (
    <section
      aria-labelledby="page-status"
      className="flex flex-col items-start gap-3 pixel-box border bg-card p-5"
    >
      <h2
        ref={heading}
        id="page-status"
        tabIndex={-1}
        className="flex items-center gap-2 font-pixel text-xl outline-none"
      >
        <span aria-hidden className={isOn ? "size-3 bg-success" : "size-3 border"} />
        {t(isOn ? "on" : "off")}
      </h2>
      <p className="max-w-full text-sm break-words" dir="ltr">
        {isOn ? (
          <a
            href={url}
            target="_blank"
            rel="noopener"
            className="tap-room underline underline-offset-4"
          >
            {url.replace(/^https?:\/\//, "")}
          </a>
        ) : (
          url.replace(/^https?:\/\//, "")
        )}
      </p>
      <p className="max-w-prose text-sm text-muted-foreground">{t(isOn ? "onHint" : "offHint")}</p>
      {mustConfirm && !isOn ? (
        <p id="page-confirm" className="max-w-prose text-sm">
          {t("confirmEmail")}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {isOn ? (
          <>
            <a
              href={url}
              target="_blank"
              rel="noopener"
              className={buttonVariants({ variant: "default" })}
            >
              {t("open")}
            </a>
            <Button
              type="button"
              variant="outline"
              onClick={async () => setCopied((await copy(url)) ? "copied" : "byHand")}
            >
              {t("copy")}
            </Button>
            <Button
              type="button"
              variant="ghost"
              pending={pending}
              disabled={disabled}
              onClick={() => onTurn(false)}
            >
              {t("turnOff")}
            </Button>
          </>
        ) : (
          <Button
            type="button"
            size="lg"
            pending={pending}
            disabled={disabled || mustConfirm}
            aria-describedby={mustConfirm ? "page-confirm" : undefined}
            onClick={() => onTurn(true)}
          >
            {t("turnOn")}
          </Button>
        )}
      </div>
      <p role="status" className="text-sm empty:hidden">
        {copied && isOn ? t(copied) : null}
      </p>
      {isOn || numbers.visitors.month > 0 ? (
        <div className="flex w-full flex-col gap-4 border-t pt-4">
          <div className="grid gap-4 min-[22.5rem]:grid-cols-2">
            <Numbers heading={t("visitors")} number={numbers.visitors} />
            {playsSomething || numbers.plays.month > 0 ? (
              <Numbers heading={t("plays")} number={numbers.plays} />
            ) : null}
          </div>
          <p className="max-w-prose text-sm text-muted-foreground">
            {t("visitorsHint")}
            {playsSomething ? ` ${t("playsHint")}` : null}
          </p>
        </div>
      ) : null}
    </section>
  );
}

function Numbers({ heading, number }: { heading: string; number: PageNumbers["visitors"] }) {
  const t = useTranslations("artistPage.status");
  const format = useFormatter();
  return (
    <div className="flex flex-col gap-2">
      <h3 className="font-pixel text-base">{heading}</h3>
      <dl className="flex flex-wrap gap-x-8 gap-y-2">
        {(["today", "month"] as const).map((span) => (
          <div key={span} className="flex flex-col-reverse">
            <dt className="text-sm text-muted-foreground">{t(`numbersIn.${span}`)}</dt>
            <dd className="font-pixel text-2xl tabular-nums">{format.number(number[span])}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
