"use client";

import { useServerAction } from "@/components/use-server-action";
import { useFormatter, useTranslations } from "next-intl";
import { useDeviceTimeZone } from "@/components/device-time";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import {
  checkSoundCloudNowAction,
  disconnectSoundCloudAction,
  startSoundCloudConnectAction,
  type SoundCloudActionState,
} from "./soundcloud-actions";

const idle: SoundCloudActionState = { status: "idle" };

function ErrorOf({ state }: { state: SoundCloudActionState }) {
  const t = useTranslations("soundcloud.errors");
  return <FormError message={state.status === "error" ? t(state.error) : null} />;
}

export function SoundCloudConnectButton() {
  const t = useTranslations("soundcloud");
  const [state, action, pending] = useServerAction(startSoundCloudConnectAction, idle);
  return (
    <form action={action} className="flex flex-col gap-3">
      <ErrorOf state={state} />
      <Button type="submit" size="lg" pending={pending} className="w-full sm:w-auto sm:self-start">
        {pending ? t("connecting") : t("connect")}
      </Button>
    </form>
  );
}

/** "Check now", which says when it works again during the cool-down. */
export function SoundCloudCheckButton({ allowedAt }: { allowedAt: string | null }) {
  const t = useTranslations("soundcloud");
  const format = useFormatter();
  const timeZone = useDeviceTimeZone() ?? undefined;
  const [state, action, pending] = useServerAction(checkSoundCloudNowAction, idle);
  const waitUntil = state.status === "cooldown" ? state.allowedAt : allowedAt;
  return (
    <form action={action} className="flex flex-col items-start gap-2">
      <Button type="submit" pending={pending} disabled={waitUntil !== null && !pending}>
        {pending ? t("checking") : t("checkNow")}
      </Button>
      <div role="status" className="text-sm text-muted-foreground">
        {waitUntil
          ? t("checkAgainAt", {
              time: format.dateTime(new Date(waitUntil), { timeStyle: "short", timeZone }),
            })
          : null}
      </div>
      <ErrorOf state={state} />
    </form>
  );
}

export function SoundCloudDisconnectButton() {
  const t = useTranslations("soundcloud.disconnect");
  const [state, action, pending] = useServerAction(disconnectSoundCloudAction, idle);
  return (
    <form action={action} className="flex flex-col items-start gap-2">
      <Button type="submit" variant="outline" pending={pending}>
        {pending ? t("working") : t("button")}
      </Button>
      <p className="text-xs text-muted-foreground">{t("hint")}</p>
      <ErrorOf state={state} />
    </form>
  );
}
