"use client";

import { useTranslations } from "next-intl";
import { useId, useOptimistic, useRef, useState, useTransition } from "react";
import {
  sendTestAction,
  setNewsSwitchAction,
  setShowNamesAction,
  turnOffNotificationsAction,
  turnOnNotificationsAction,
} from "@/app/notifications/actions";
import { AddButton, isOffered } from "@/components/add-to-home/add-to-home";
import { useHomeScreenWay } from "@/components/add-to-home/home-screen-store";
import { CheckboxField } from "@/components/form-field";
import { PixelIcon } from "@/components/pixel/icons";
import { Button } from "@/components/ui/button";
import { isIos } from "@/lib/home-screen";
import { stopNotifications, turnOnNotifications } from "@/lib/phone-notifications";
import { canNameSomebody, type PhoneNewsKind } from "@/server/domain/phone-news";
import type { NotificationSettings } from "@/server/services/phone-devices";
import { useIsOnHere, useNotificationsHere } from "./use-notifications-here";

type Answer =
  | "saved"
  | "nowOn"
  | "nowOff"
  | "nowOffAll"
  | "notAllowed"
  | "failed"
  | "testSent"
  | "testGone"
  | "testWait";

const TEST_ANSWERS = {
  sent: "testSent",
  gone: "testGone",
  tooMany: "testWait",
  failed: "failed",
  signedOut: "failed",
} as const;

/** It looks locked and does nothing, and the keyboard stays where it is. */
const LOCKED = "aria-disabled:pointer-events-none aria-disabled:opacity-50";

export function NotificationsCard({
  place,
  publicKey,
  settings,
  kinds,
}: {
  place: "account" | "pool";
  publicKey: string;
  settings: NotificationSettings;
  kinds: PhoneNewsKind[];
}) {
  const t = useTranslations("notifications");
  const id = useId();
  const here = useNotificationsHere();
  const way = useHomeScreenWay();
  const { isOnHere, checkAgain } = useIsOnHere(settings.isOn, here);
  const [switches, flip] = useOptimistic(
    settings.switches,
    (now, [kind, on]: [PhoneNewsKind, boolean]) => ({ ...now, [kind]: on }),
  );
  const [showNames, flipNames] = useOptimistic(
    settings.showNames,
    (_now: boolean, on: boolean) => on,
  );
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [, startTransition] = useTransition();
  const [pending, startWork] = useTransition();

  /** For the buttons: one thing at a time, and always an answer. */
  const run = (work: () => Promise<Answer>) => {
    if (pending) return;
    startWork(async () => {
      // The first line of `work` still runs in the press, which the browser's question needs.
      setAnswer(await work().catch(() => "failed" as const));
      checkAgain();
    });
  };

  const turnOn = () =>
    run(async () => {
      const outcome = await turnOnNotifications(publicKey, turnOnNotificationsAction);
      return outcome === "on" ? "nowOn" : outcome;
    });
  const turnOff = (where: "here" | "everywhere") =>
    run(async () => {
      // The server first: after it, nothing more is sent, whatever the browser does.
      if (!(await turnOffNotificationsAction(where))) return "failed";
      await stopNotifications();
      return where === "here" ? "nowOff" : "nowOffAll";
    });
  const sendTest = () => run(async () => TEST_ANSWERS[await sendTestAction(place)]);
  const saving = useRef({ count: 0, failed: false });
  /** Side by side, however fast somebody presses. The last one that ends answers for all. */
  const save = (show: () => void, write: () => Promise<boolean>) =>
    startTransition(async () => {
      show();
      const all = saving.current;
      if (all.count === 0) all.failed = false;
      all.count += 1;
      const isSaved = await write().catch(() => false);
      all.count -= 1;
      all.failed ||= !isSaved;
      if (all.count === 0) setAnswer(all.failed ? "failed" : "saved");
    });

  const setSwitch = (kind: PhoneNewsKind, on: boolean) =>
    save(
      () => flip([kind, on]),
      () => setNewsSwitchAction(kind, on),
    );
  const setNames = (on: boolean) =>
    save(
      () => flipNames(on),
      () => setShowNamesAction(on),
    );

  // No pool names anybody, so who only listens has nothing to choose.
  const hasNames = canNameSomebody(kinds);
  const isReady = here === "ready";
  const isOn = isReady && isOnHere;
  return (
    <section
      id="notifications"
      aria-labelledby={`${id}-title`}
      data-testid="notifications"
      className="flex max-w-xl flex-col gap-4 pixel-box border bg-card p-4"
    >
      <div className="flex items-start gap-3">
        <PixelIcon name="bell" className="mt-1 size-5 text-primary" />
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id={`${id}-title`} className="font-pixel text-lg">
            {t("title")}
          </h2>
          <p className="text-sm text-muted-foreground">
            {t(isOn && showNames ? "bodyNamed" : "body")}
          </p>
        </div>
      </div>

      {here === "needsIcon" ? (
        <>
          <p className="text-sm">{t("needsIcon")}</p>
          {/* The Account page has the button in the card above this one. */}
          {place === "pool" && isOffered(way) ? (
            <AddButton way={way} className="self-start" />
          ) : null}
        </>
      ) : null}
      {here === "needsUpdate" || here === "notHere" ? <p className="text-sm">{t(here)}</p> : null}
      {here === "blocked" ? (
        <div className="flex flex-col gap-1 text-sm">
          <p>{t("blocked.title")}</p>
          <p className="text-muted-foreground">
            {t(isIos(navigator) ? "blocked.ios" : "blocked.other")}
          </p>
        </div>
      ) : null}

      {isReady ? (
        <div className="flex flex-col gap-3">
          <p className="text-sm">{t(isOn ? "isOn" : "isOff")}</p>
          <div className="flex flex-wrap gap-3">
            {/* One button for both, so that the keyboard stays where it is. */}
            <Button
              type="button"
              variant={isOn ? "outline" : "default"}
              aria-busy={pending || undefined}
              disabled={pending}
              focusableWhenDisabled
              className={LOCKED}
              onClick={() => (isOn ? turnOff("here") : turnOn())}
            >
              {t(isOn ? "turnOff" : "turnOn")}
            </Button>
            {isOn ? (
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                focusableWhenDisabled
                className={LOCKED}
                onClick={sendTest}
              >
                {t("test")}
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
      <p role="status" className="text-sm text-signal empty:hidden">
        {answer ? t(`answer.${answer}`) : null}
      </p>
      {isOn && hasNames ? (
        <CheckboxField
          id={`${id}-names`}
          label={t("showNames")}
          hint={
            kinds.includes("pool") || kinds.includes("privatePools")
              ? `${t("showNamesHint")} ${t("showNamesPool")}`
              : t("showNamesHint")
          }
          checked={showNames}
          onChange={(event) => setNames(event.target.checked)}
        />
      ) : null}
      {isOn ? <p className="text-sm text-muted-foreground">{t("until")}</p> : null}

      {isOn || settings.others > 0 ? (
        <fieldset className="flex flex-col gap-3 border-t pt-4">
          <legend className="sr-only">{t("about")}</legend>
          <p aria-hidden className="font-pixel">
            {t("about")}
          </p>
          {kinds.map((kind) => (
            <CheckboxField
              key={kind}
              id={`${id}-${kind}`}
              label={t(`kinds.${kind}`)}
              hint={t(`kinds.${kind}Hint`)}
              checked={switches[kind]}
              onChange={(event) => setSwitch(kind, event.target.checked)}
            />
          ))}
          <p className="text-sm text-muted-foreground">{t("forAll")}</p>
          {hasNames ? <p className="text-sm text-muted-foreground">{t("bells")}</p> : null}
        </fieldset>
      ) : null}
      {settings.others > 0 ? (
        <div className="flex flex-wrap items-center gap-3 border-t pt-4">
          <p className="text-sm">{t("others", { count: settings.others })}</p>
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            focusableWhenDisabled
            className={LOCKED}
            onClick={() => turnOff("everywhere")}
          >
            {t("turnOffAll")}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
