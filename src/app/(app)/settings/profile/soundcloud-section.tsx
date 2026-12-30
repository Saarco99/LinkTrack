import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { AutoRefresh } from "@/components/auto-refresh";
import { SoundCloudCredit } from "@/components/soundcloud/soundcloud-credit";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { getArtistFormatter } from "@/i18n/artist-formatter";
import { checkAllowedAt } from "@/server/domain/soundcloud-signals";
import {
  getSoundCloudCheck,
  getSoundCloudConnection,
  soundCloudProfileCoverage,
  type SoundCloudProfileCoverage,
} from "@/server/repositories/soundcloud";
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
  const [t, format, connection, check, coverage] = await Promise.all([
    getTranslations("soundcloud"),
    getArtistFormatter(),
    getSoundCloudConnection(workspaceId),
    getSoundCloudCheck(workspaceId, sessionId, now),
    soundCloudProfileCoverage(workspaceId),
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
          <h3 className="font-pixel text-lg">{t("now.heading")}</h3>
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
                <p className="font-medium">
                  {t("status.done", {
                    following: check.contactsFollowing,
                    onTracks: check.contactsOnTracks,
                  })}
                </p>
                <p className="text-muted-foreground">
                  {t("status.checkedAt", {
                    time: format.dateTime(check.checkedAt ?? now, { timeStyle: "short" }),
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
          <ul className="flex list-disc flex-col gap-1 ps-5 text-sm">
            <li>
              {t.rich("now.contacts", {
                link: (chunks) => <InlineLink href="/contacts">{chunks}</InlineLink>,
              })}
            </li>
            <li>
              {t.rich("now.tracks", {
                link: (chunks) => <InlineLink href="/tracks">{chunks}</InlineLink>,
              })}
            </li>
          </ul>
          <Coverage coverage={coverage} />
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
          <p className="font-medium">{t("intro")}</p>
          <h3 className="font-pixel text-lg">{t("benefits.heading")}</h3>
          <ul className="flex list-disc flex-col gap-1 ps-5 text-sm">
            <li>{t("benefits.contacts")}</li>
            <li>{t("benefits.tracks")}</li>
            <li>{t("benefits.nothingSent")}</li>
          </ul>
          <Coverage coverage={coverage} />
          <p className="text-sm text-muted-foreground">{t("reads")}</p>
          <p className="text-sm text-muted-foreground">{t("never")}</p>
          <Link
            href="/privacy"
            className="tap-room self-start text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground"
          >
            {t("privacy")}
          </Link>
          <SoundCloudConnectButton />
        </>
      )}
    </section>
  );
}

function InlineLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="underline underline-offset-4">
      {children}
    </Link>
  );
}

/** Matches need a saved profile link, so say how many contacts have one. */
async function Coverage({ coverage }: { coverage: SoundCloudProfileCoverage }) {
  const t = await getTranslations("soundcloud.coverage");
  return (
    <div className="pixel-box flex flex-col gap-1 border bg-background p-3 text-sm">
      <p>{t("tip")}</p>
      <p className="font-medium">
        {coverage.total === 0
          ? t("none")
          : t("count", { withProfile: coverage.withProfile, total: coverage.total })}
      </p>
      <Link href="/contacts" className="self-start underline underline-offset-4">
        {t("link")}
      </Link>
    </div>
  );
}
