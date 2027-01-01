"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useId, useState, useTransition } from "react";
import { setContactBellAction } from "@/app/(app)/contacts/actions";
import { PixelIcon } from "@/components/pixel/icons";
import { askServer } from "@/components/press-notice";
import { Button } from "@/components/ui/button";

/** Filled when it is on, so that the colour alone does not say it. */
const PRESSED =
  "aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground dark:aria-pressed:bg-primary";

/**
 * The last press stays on show until `saved` says the same: where people are
 * picked, the row can have its old value for a moment while they load again.
 */
function useBell(contactId: string, saved: boolean) {
  const [pressed, setPressed] = useState<boolean | null>(null);
  const [isSaving, startTransition] = useTransition();
  if (!isSaving && pressed === saved) setPressed(null);
  const isOn = pressed ?? saved;
  const press = () => {
    const on = !isOn;
    setPressed(on);
    startTransition(async () => {
      const result = await askServer(() => setContactBellAction(contactId, on));
      // Not saved, or nobody knows. A later press stays as it is.
      if (!result.reached || !result.answer) setPressed((now) => (now === on ? null : now));
    });
  };
  return { isOn, press };
}

/** A bell does nothing while no device of the artist has notifications. */
export function BellNeedsDevice() {
  const t = useTranslations("contacts.bell");
  return (
    <>
      {t("noDevice")}{" "}
      <Link
        href="/settings/profile#notifications"
        className="tap-room text-foreground underline underline-offset-4"
      >
        {t("turnOn")}
      </Link>
    </>
  );
}

/** "Tell me when they listen", on the page of a contact. */
export function ContactBell({
  contactId,
  hasBell,
  hasDevice,
}: {
  contactId: string;
  hasBell: boolean;
  hasDevice: boolean;
}) {
  const t = useTranslations("contacts.bell");
  const id = useId();
  const { isOn, press } = useBell(contactId, hasBell);
  return (
    <div className="flex max-w-xl flex-col items-start gap-2">
      <Button
        type="button"
        variant="outline"
        aria-pressed={isOn}
        aria-describedby={id}
        className={PRESSED}
        onClick={press}
      >
        <PixelIcon name="bell" className="size-4" />
        {t("label")}
      </Button>
      <p id={id} className="text-sm text-muted-foreground">
        {t("hint")} {isOn && !hasDevice ? <BellNeedsDevice /> : null}
      </p>
    </div>
  );
}

/** The same beside a name, where people are picked for a campaign. */
export function RowBell({
  contactId,
  name,
  hasBell,
  onTurnOn,
}: {
  contactId: string;
  name: string;
  hasBell: boolean;
  onTurnOn: () => void;
}) {
  const t = useTranslations("contacts.bell");
  const { isOn, press } = useBell(contactId, hasBell);
  const label = t("labelNamed", { name });
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-lg"
      aria-pressed={isOn}
      aria-label={label}
      title={label}
      className={PRESSED}
      onClick={() => {
        if (!isOn) onTurnOn();
        press();
      }}
    >
      <PixelIcon name="bell" className="size-4" />
    </Button>
  );
}
