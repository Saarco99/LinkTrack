import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { AutoRefresh } from "@/components/auto-refresh";
import { SoundCloudCredit } from "@/components/soundcloud/soundcloud-credit";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { checkAllowedAt } from "@/server/domain/soundcloud-signals";
import { getSoundCloudCheck, getSoundCloudConnection } from "@/server/repositories/soundcloud";
import { soundCloudEnabled } from "@/server/services/soundcloud-connect";
import {
  SoundCloudCheckButton,
  SoundCloudConnectButton,
  SoundCloudDisconnectButton,
} from "./soundcloud-buttons";

const NOTICES = [
  "connected",
  "disconnected",
  "not_ended",
  "off",
  "cancelled",
  "expired",
  "mismatch",
  "failed",
] as const;

/**
 * Connect SoundCloud, in Profile settings next to the artist's own links.
 * Shows only on sites with a SoundCloud app key (docs/DEPLOY.md, section 5b).
 */
export async function SoundCloudSection({
  workspaceId,
  sessionId,
  outcome,
  now,
}: {
  workspaceId: string;
  sessionId: string;
  outcome: string | string[] | undefined;
  now: Date;
}) {
  if (!soundCloudEnabled()) return null;
  const [t, format, connection, check] = await Promise.all([
    getTranslations("soundcloud"),
    getFormatter(),
    getSoundCloudConnection(workspaceId),
    getSoundCloudCheck(workspaceId, sessionId, now),
  ]);
  const notice = NOTICES.find((code) => code === outcome);
  const connected = connection?.status === "connected";
  const waiting = check?.state === "queued" || check?.state === "running";
  const allowedAt = connected ? checkAllowedAt(connection.checkRequestedAt, now) : null;

  return (
    <section
      id="soundcloud"
      aria-labelledby="soundcloud-heading"
      className="pixel-box flex max-w-xl scroll-mt-6 flex-col gap-4 bg-card p-5"
    >
      <h2 id="soundcloud-heading" className="font-pixel text-xl">
        {t("heading")}
      </h2>
      {notice ? (
        <Alert
          role="status"
          variant={notice === "connected" || notice === "disconnected" ? "default" : "destructive"}
        >
          <AlertDescription>{t(`notices.${notice}`)}</AlertDescription>
        </Alert>
      ) : null}
      {connected ? (
        <>
          <p className="text-sm">
            {connection.profileUrl ? (
              <a
                href={connection.profileUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="underline underline-offset-4"
              >
                {t("connectedAs", { name: connection.username ?? "" })}
              </a>
            ) : (
              t("connectedAs", { name: connection.username ?? "" })
            )}
          </p>
          <div role="status" className="flex flex-col gap-1 text-sm">
            <AutoRefresh active={waiting} />
            {check === null ? (
              <p className="text-muted-foreground">{t("status.none")}</p>
            ) : waiting ? (
              <p>{t("status.waiting")}</p>
            ) : check.state === "failed" ? (
              <p className="text-destructive">
                {t("status.failed")} {check.problem ? t(`problems.${check.problem}`) : null}
              </p>
            ) : (
              <>
                <p>
                  {t("status.done", {
                    time: format.dateTime(check.checkedAt ?? now, { timeStyle: "short" }),
                    following: check.contactsFollowing,
                    onTracks: check.contactsOnTracks,
                  })}
                </p>
                {check.problem ? (
                  <p className="text-muted-foreground">
                    {t("partial", { reason: t(`problems.${check.problem}`) })}
                  </p>
                ) : null}
              </>
            )}
          </div>
          <SoundCloudCheckButton allowedAt={allowedAt?.toISOString() ?? null} />
          <p className="text-xs text-muted-foreground">{t("keptFor")}</p>
          <SoundCloudDisconnectButton />
          {connection.profileUrl ? (
            <SoundCloudCredit href={connection.profileUrl} label={t("signal.credit")} />
          ) : null}
        </>
      ) : (
        <>
          {connection?.status === "revoked" ? (
            <Alert variant="destructive">
              <AlertDescription>{t("revoked")}</AlertDescription>
            </Alert>
          ) : null}
          <p className="text-sm">{t("intro")}</p>
          <p className="text-sm text-muted-foreground">{t("reads")}</p>
          <p className="text-sm text-muted-foreground">{t("never")}</p>
          <Link
            href="/privacy"
            className="self-start text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground"
          >
            {t("privacy")}
          </Link>
          <SoundCloudConnectButton />
        </>
      )}
    </section>
  );
}
