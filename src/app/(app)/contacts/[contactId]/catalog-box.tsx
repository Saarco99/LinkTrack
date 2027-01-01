"use client";

import { ActionForm } from "@/components/action-form";
import { askServer } from "@/components/press-notice";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { Disclosure } from "@/components/disclosure";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { CopyCatalogLinkResult } from "@/server/services/catalog";

/**
 * One person's catalog: whether it goes to them, turning it off, an end
 * date, and their link to send by hand.
 */
export function CatalogBox({
  planName,
  personalCopy,
  status,
  endedOn,
  endsOnValue,
  turnOff,
  turnOn,
  saveEnd,
  copyLink,
  newLink,
}: {
  /** Null while the plan includes the catalog. */
  planName: string | null;
  /** No plans on this copy: the catalog is on linktrack.app (ADR 0005). */
  personalCopy: boolean;
  status: { inEmails: boolean; open: boolean; closedText: string | null; turnedOff: boolean };
  endedOn: string | null;
  /** The saved last day, as YYYY-MM-DD. */
  endsOnValue: string;
  turnOff: () => Promise<void>;
  turnOn: () => Promise<void>;
  saveEnd: (formData: FormData) => Promise<void>;
  copyLink: () => Promise<CopyCatalogLinkResult>;
  newLink: () => Promise<void>;
}) {
  const t = useTranslations("contacts.catalog");
  const copyNote = useTranslations("personalCopy");
  const [copied, setCopied] = useState<"copied" | "failed" | null>(null);
  const [pending, startTransition] = useTransition();

  if (planName !== null) {
    return (
      <Section>
        <p className="text-sm text-muted-foreground">
          {personalCopy ? copyNote("catalog") : t("noPlan", { plan: planName })}
        </p>
      </Section>
    );
  }

  const copy = () =>
    startTransition(async () => {
      const result = await askServer(copyLink);
      if (!result.reached) return setCopied(null);
      if (!result.answer.ok) return setCopied("failed");
      try {
        await navigator.clipboard.writeText(result.answer.url);
        setCopied("copied");
      } catch {
        setCopied("failed");
      }
    });

  return (
    <Section note={status.open ? t("open") : status.closedText}>
      <div className="flex flex-col gap-1 text-sm">
        {endedOn ? <p className="text-muted-foreground">{endedOn}</p> : null}
        <p className="text-muted-foreground">
          {status.inEmails ? t("inEmails") : t("notInEmails")}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <ActionForm action={status.turnedOff ? turnOn : turnOff}>
          <Button type="submit" variant="outline">
            {status.turnedOff ? t("turnOn") : t("turnOff")}
          </Button>
        </ActionForm>
        {status.open ? (
          <Button type="button" variant="outline" pending={pending} onClick={copy}>
            {t("copy")}
          </Button>
        ) : null}
        <p role="status" className="text-sm text-muted-foreground empty:hidden">
          {copied === "copied" ? t("copied") : copied === "failed" ? t("copyFailed") : null}
        </p>
      </div>
      <ActionForm action={saveEnd} className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="catalog-ends-on">{t("endLabel")}</Label>
          <Input
            id="catalog-ends-on"
            name="endsOn"
            type="date"
            min="2000-01-01"
            max="2999-12-31"
            defaultValue={endsOnValue}
            className="w-auto"
          />
        </div>
        <Button type="submit" variant="secondary">
          {t("saveEnd")}
        </Button>
      </ActionForm>
      <ActionForm action={newLink} className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="ghost">
          {t("newLink")}
        </Button>
        <p className="text-xs text-muted-foreground">{t("newLinkHint")}</p>
      </ActionForm>
      <Link
        href="/tracks/catalog"
        className="tap-room self-start text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
      >
        {t("edit")}
      </Link>
    </Section>
  );
}

function Section({ note, children }: { note?: string | null; children: React.ReactNode }) {
  const t = useTranslations("contacts.catalog");
  return (
    <Disclosure heading={<h2 className="font-pixel text-xl">{t("heading")}</h2>} note={note}>
      <div className="flex flex-col gap-4">{children}</div>
    </Disclosure>
  );
}
