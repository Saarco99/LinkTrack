"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";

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
  url,
  mustConfirm,
  pending,
  disabled,
  onTurn,
}: {
  isOn: boolean;
  url: string;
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
    </section>
  );
}
