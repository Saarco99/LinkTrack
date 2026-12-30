import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { getArtistFormatter } from "@/i18n/artist-formatter";
import { othersCount, type SoundCloudSignalKind } from "@/server/domain/soundcloud-signals";
import {
  contactSoundCloudFacts,
  getSoundCloudConnection,
  trackSoundCloudFacts,
} from "@/server/repositories/soundcloud";
import { trackHasSoundCloudLink } from "@/server/repositories/track-assets";
import { soundCloudEnabled } from "@/server/services/soundcloud-connect";
import { SoundCloudCredit } from "./soundcloud-credit";

/*
 * "On SoundCloud": SoundCloud's own facts, kept apart from LinkTrack's
 * listening numbers. They are never added to plays, opens or replies.
 */

interface Scope {
  workspaceId: string;
  sessionId: string;
  now: Date;
}

async function connected(workspaceId: string): Promise<boolean> {
  if (!soundCloudEnabled()) return false;
  return (await getSoundCloudConnection(workspaceId))?.status === "connected";
}

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <section aria-labelledby="soundcloud-signals-heading" className="flex flex-col gap-3">
      <SignalsHeading />
      <div className="pixel-box flex flex-col gap-3 border bg-card p-4">{children}</div>
    </section>
  );
}

async function SignalsHeading() {
  const t = await getTranslations("soundcloud.signal");
  return (
    <h2 id="soundcloud-signals-heading" className="font-pixel text-xl">
      {t("heading")}
    </h2>
  );
}

async function NotChecked() {
  const t = await getTranslations("soundcloud.signal");
  return (
    <p className="text-sm text-muted-foreground">
      {t("notChecked")}{" "}
      <Link href="/settings/profile#soundcloud" className="underline underline-offset-4">
        {t("checkLink")}
      </Link>
    </p>
  );
}

async function Honest({ checkedAt, credit }: { checkedAt: Date; credit: string }) {
  const [t, format] = await Promise.all([
    getTranslations("soundcloud.signal"),
    getArtistFormatter(),
  ]);
  return (
    <>
      <p className="text-xs text-muted-foreground">
        {t("honest", {
          time: format.dateTime(checkedAt, { dateStyle: "medium", timeStyle: "short" }),
        })}
      </p>
      <SoundCloudCredit href={credit} label={t("credit")} />
    </>
  );
}

/** On a contact's page: what SoundCloud says this person did. */
export async function ContactSoundCloudSignals({
  scope,
  contactId,
  profileUrl,
}: {
  scope: Scope;
  contactId: string;
  profileUrl: string | null;
}) {
  if (!(await connected(scope.workspaceId))) return null;
  const t = await getTranslations("soundcloud.signal");
  if (profileUrl === null) {
    // The contact form below the box holds the field (id "soundcloudUrl").
    return (
      <Frame>
        <p className="text-sm text-muted-foreground">{t("noProfile")}</p>
        <a
          href="#soundcloudUrl"
          className="tap-room self-start text-sm underline underline-offset-4"
        >
          {t("addProfile")}
        </a>
      </Frame>
    );
  }
  const found = await contactSoundCloudFacts(
    scope.workspaceId,
    scope.sessionId,
    contactId,
    scope.now,
  );
  if (found === null) {
    return (
      <Frame>
        <NotChecked />
      </Frame>
    );
  }
  const label = (kind: SoundCloudSignalKind, track: string | null) =>
    kind === "follows" ? t("follows") : t(kind, { track: track ?? "" });
  return (
    <Frame>
      {found.facts.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("nothing")}</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {found.facts.map((fact) => (
            <li key={`${fact.kind}-${fact.trackId ?? "artist"}`} className="font-medium">
              {label(fact.kind, fact.trackTitle)}
            </li>
          ))}
        </ul>
      )}
      <Honest checkedAt={found.checkedAt} credit={profileUrl} />
    </Frame>
  );
}

const TRACK_KINDS = [
  ["liked", "likedBy", "likes"],
  ["reposted", "repostedBy", "reposts"],
  ["commented", "commentedBy", "comments"],
] as const;

/** On a track's page: its totals on SoundCloud, and which contacts are among them. */
export async function TrackSoundCloudSignals({
  scope,
  trackId,
}: {
  scope: Scope;
  trackId: string;
}) {
  if (!(await connected(scope.workspaceId))) return null;
  const [t, found, hasLink] = await Promise.all([
    getTranslations("soundcloud.track"),
    trackSoundCloudFacts(scope.workspaceId, scope.sessionId, trackId, scope.now),
    trackHasSoundCloudLink(scope.workspaceId, trackId),
  ]);
  if (found === null) {
    return hasLink ? (
      <Frame>
        <NotChecked />
      </Frame>
    ) : null;
  }
  if (found.state !== "ok") {
    return (
      <Frame>
        <p className="text-sm">{t(found.state)}</p>
      </Frame>
    );
  }
  const anyone = found.people.length > 0;
  return (
    <Frame>
      <p className="font-medium">
        {t("totals", {
          likes: found.likes ?? 0,
          reposts: found.reposts ?? 0,
          comments: found.comments ?? 0,
        })}
      </p>
      {anyone ? (
        <dl className="flex flex-col gap-2 text-sm">
          {TRACK_KINDS.map(([kind, labelKey, total]) => {
            const people = found.people.filter((person) => person.kind === kind);
            if (people.length === 0) return null;
            const others = othersCount(found[total], people.length);
            return (
              <div key={kind} className="flex flex-wrap gap-x-1">
                <dt className="text-muted-foreground">{t(labelKey)}</dt>
                <dd>
                  {people.map((person, index) => (
                    <span key={person.contactId}>
                      {index > 0 ? ", " : null}
                      <Link
                        href={`/contacts/${person.contactId}`}
                        className="underline underline-offset-4"
                      >
                        {person.name}
                      </Link>
                    </span>
                  ))}{" "}
                  {others ? t("others", { count: others }) : null}
                </dd>
              </div>
            );
          })}
        </dl>
      ) : (
        <p className="text-sm text-muted-foreground">{t("noContacts")}</p>
      )}
      {found.sourceUrl ? <Honest checkedAt={found.checkedAt} credit={found.sourceUrl} /> : null}
    </Frame>
  );
}
