import Link from "next/link";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import type { BounceReason } from "@/server/domain/bounces";

/** Marks an email that came back undelivered. */
export function BounceBadge() {
  const t = useTranslations("bounces");
  return (
    <Badge variant="destructive" title={t("badgeHint")}>
      {t("badge")}
    </Badge>
  );
}

/**
 * Why an email came back, in plain words. An address that does not exist
 * also says that LinkTrack holds it back, and links to the contact to fix it.
 */
export function BounceReasonText({
  reason,
  contactId,
}: {
  reason: BounceReason;
  /** Shown as a "Change the address" link for an address that does not exist. */
  contactId?: string | null;
}) {
  const t = useTranslations("bounces");
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <p className="text-sm text-destructive">
        {t(`reasons.${reason}`)}
        {reason === "address_unknown" ? ` ${t("notEmailedAgain")}` : null}
      </p>
      {reason === "address_unknown" && contactId ? (
        <Link
          href={`/contacts/${contactId}#email`}
          className={buttonVariants({ variant: "outline", size: "sm" })}
        >
          {t("fixAddress")}
        </Link>
      ) : null}
    </div>
  );
}
