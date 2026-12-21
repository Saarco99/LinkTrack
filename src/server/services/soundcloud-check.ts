import "server-only";
import { z } from "zod";
import { logger } from "@/lib/logger";
import {
  commentPageSchema,
  meSchema,
  peoplePageSchema,
  readSoundCloud,
  refreshSoundCloudTokens,
  trackSchema,
  type SoundCloudClient,
} from "@/server/channels/soundcloud-api";
import { decrypt, DecryptionError } from "@/server/crypto/encryption";
import {
  contactsBehind,
  listsToRead,
  pauseAfterRateLimit,
  pauseBeforeNextRequest,
  secretTokenOf,
  sourceOfTrack,
  type SoundCloudCheckProblem,
  type SoundCloudPerson,
  type SoundCloudTrackSignalKind,
} from "@/server/domain/soundcloud-signals";
import {
  claimSoundCloudCheck,
  failSoundCloudCheck,
  getSoundCloudGrant,
  linkedSoundCloudTracks,
  markSoundCloudRevoked,
  replaceSoundCloudTokens,
  saveSoundCloudCheckResults,
  soundCloudMatchCandidates,
  type SoundCloudCheckResults,
  type SoundCloudGrant,
} from "@/server/repositories/soundcloud";
import { findNotContactable } from "./suppression";

const log = logger.child({ component: "soundcloud-check" });

/**
 * What one check may read. The API budget (about 100 requests a minute, 500
 * like lists a day) is shared by every artist on the instance, so a check
 * stops early, says so, and shows what it read.
 */
export const CHECK_LIMITS = {
  tracks: 25,
  followerPages: 10,
  pagesPerList: 5,
  likePages: 20,
  requests: 150,
  rateLimitRetries: 2,
} as const;
const PAGE = "limit=200&linked_partitioning=true";
/** Refresh a little before SoundCloud says the access ends. */
const EXPIRY_MARGIN_MS = 2 * 60 * 1000;

const LIST_PATH: Record<SoundCloudTrackSignalKind, string> = {
  liked: "favoriters",
  reposted: "reposters",
  commented: "comments",
};

/** Ends a check early: a problem to show, or a withdrawn access. */
class Stop extends Error {
  constructor(readonly reason: SoundCloudCheckProblem | "revoked") {
    super(`soundcloud check stopped: ${reason}`);
  }
}

export interface CheckDeps {
  client: SoundCloudClient;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// One check runs at a time per instance (claimSoundCloudCheck), so one clock
// per process keeps the requests a second apart.
let lastRequestAt: Date | null = null;

class Reader {
  private requests = 0;
  private refreshed = false;
  likePages = 0;

  constructor(
    private readonly workspaceId: string,
    private grant: SoundCloudGrant,
    private readonly deps: Required<CheckDeps>,
  ) {}

  async ensureFresh(): Promise<void> {
    if (this.grant.accessExpiresAt.getTime() - this.deps.now().getTime() > EXPIRY_MARGIN_MS) return;
    await this.refresh();
  }

  private async refresh(): Promise<void> {
    this.refreshed = true;
    const result = await refreshSoundCloudTokens(
      this.deps.client,
      this.grant.tokens.refreshToken,
      this.deps.now(),
    );
    if (!result.ok) {
      throw new Stop(
        result.error === "revoked"
          ? "revoked"
          : result.error === "refused"
            ? "refused"
            : "unreachable",
      );
    }
    // When another process stored newer tokens first, theirs are the ones that work.
    await replaceSoundCloudTokens(this.workspaceId, this.grant.tokensEncrypted, result.tokens);
    const next = await getSoundCloudGrant(this.workspaceId);
    if (next === null) throw new Stop("revoked");
    this.grant = next;
  }

  /** One GET, a second after the last, with the waits SoundCloud asks for. */
  async get<T>(path: string, schema: z.ZodType<T>): Promise<T | null> {
    for (let retry = 0; ; retry += 1) {
      this.requests += 1;
      if (this.requests > CHECK_LIMITS.requests) throw new Stop("too_long");
      await this.deps.sleep(pauseBeforeNextRequest(lastRequestAt, this.deps.now()));
      lastRequestAt = this.deps.now();
      const answer = await readSoundCloud(this.deps.client, this.grant.tokens.accessToken, path);
      switch (answer.kind) {
        case "ok": {
          const parsed = schema.safeParse(answer.body);
          if (!parsed.success) throw new Stop("refused");
          return parsed.data;
        }
        case "missing":
          return null;
        case "unauthorized":
          // An access token can end early; a fresh one that is refused too means
          // the artist (or SoundCloud) withdrew the access.
          if (this.refreshed) throw new Stop("revoked");
          await this.refresh();
          break;
        case "rate_limited": {
          const pause = pauseAfterRateLimit(answer.headers, this.deps.now());
          if (pause === null || retry >= CHECK_LIMITS.rateLimitRetries) {
            throw new Stop("rate_limited");
          }
          await this.deps.sleep(pause);
          break;
        }
        case "refused":
          throw new Stop("refused");
        case "unreachable":
          throw new Stop("unreachable");
      }
    }
  }

  /** Everyone on a list, page after page, up to `maxPages`. */
  async people(
    firstPath: string,
    maxPages: number,
    kind: "people" | "comments",
  ): Promise<{ people: SoundCloudPerson[]; complete: boolean } | null> {
    const people: SoundCloudPerson[] = [];
    let next: string | null | undefined = firstPath;
    for (let pages = 0; next; pages += 1) {
      if (pages === maxPages) return { people, complete: false };
      const page: { found: SoundCloudPerson[]; next: string | null | undefined } | null =
        kind === "comments"
          ? await this.get(next, commentPageSchema).then(
              (answer) =>
                answer && {
                  found: answer.collection.flatMap((comment) =>
                    comment.user ? [comment.user] : [],
                  ),
                  next: answer.next_href,
                },
            )
          : await this.get(next, peoplePageSchema).then(
              (answer) => answer && { found: answer.collection, next: answer.next_href },
            );
      if (page === null) return pages === 0 ? null : { people, complete: true };
      people.push(...page.found);
      next = page.next;
    }
    return { people, complete: true };
  }
}

/** The contacts SoundCloud people can be matched to; people who opted out are left out. */
async function matchableContacts(workspaceId: string): Promise<Map<string, string>> {
  const candidates = await soundCloudMatchCandidates(workspaceId);
  const blocked = await findNotContactable(
    workspaceId,
    candidates.map((candidate) => candidate.id),
  );
  return new Map(
    candidates
      .filter((candidate) => blocked.get(candidate.id) !== "opted_out")
      .map((candidate) => [candidate.profileUrl, candidate.id]),
  );
}

function secretOf(urlEncrypted: string): string | null {
  try {
    return secretTokenOf(decrypt("asset-url", urlEncrypted));
  } catch (error) {
    if (error instanceof DecryptionError) return null;
    throw error;
  }
}

export type CheckOutcome = "done" | "partial" | "failed" | "revoked" | "gone";

/**
 * Reads the artist's followers and the likes, reposts and comments of their
 * tracks in LinkTrack, and keeps only what concerns their own contacts.
 * Stopped early, it keeps what it read and says why.
 */
export async function runSoundCloudCheck(
  workspaceId: string,
  checkId: string,
  options: CheckDeps,
): Promise<CheckOutcome> {
  const deps: Required<CheckDeps> = {
    now: () => new Date(),
    sleep: wait,
    ...options,
  };
  let grant: SoundCloudGrant | null;
  try {
    grant = await getSoundCloudGrant(workspaceId);
  } catch (error) {
    if (!(error instanceof DecryptionError) && !(error instanceof SyntaxError)) throw error;
    await failSoundCloudCheck(workspaceId, checkId, "refused");
    return "failed";
  }
  if (grant === null) return "gone";

  const reader = new Reader(workspaceId, grant, deps);
  const results: SoundCloudCheckResults = {
    problem: null,
    followers: null,
    tracks: [],
    signals: [],
  };
  const partly = (problem: SoundCloudCheckProblem) => {
    results.problem ??= problem;
  };
  let readMe = false;
  try {
    await reader.ensureFresh();
    const me = await reader.get("/me", meSchema);
    if (me === null) throw new Stop("revoked");
    readMe = true;
    results.followers = me.followers_count ?? null;
    const contacts = await matchableContacts(workspaceId);

    const followers = await reader.people(
      `/me/followers?${PAGE}`,
      CHECK_LIMITS.followerPages,
      "people",
    );
    if (followers && !followers.complete) partly("too_long");
    for (const contactId of contactsBehind(followers?.people ?? [], contacts)) {
      results.signals.push({ contactId, trackId: null, kind: "follows" });
    }

    const linked = await linkedSoundCloudTracks(workspaceId, CHECK_LIMITS.tracks + 1);
    if (linked.length > CHECK_LIMITS.tracks) partly("too_long");
    for (const link of linked.slice(0, CHECK_LIMITS.tracks)) {
      const secret = link.kind === "soundcloud_secret" ? secretOf(link.urlEncrypted) : null;
      const urn = `soundcloud:tracks:${link.soundcloudTrackId}`;
      const query = secret ? `?secret_token=${encodeURIComponent(secret)}` : "";
      const found = await reader.get(`/tracks/${urn}${query}`, trackSchema);
      if (found === null) {
        results.tracks.push(emptyTrack(link.trackId, "gone"));
        continue;
      }
      if (found.user?.urn && found.user.urn !== me.urn) {
        results.tracks.push(emptyTrack(link.trackId, "not_yours"));
        continue;
      }
      results.tracks.push({
        trackId: link.trackId,
        state: "ok",
        likes: found.favoritings_count ?? null,
        reposts: found.reposts_count ?? null,
        comments: found.comment_count ?? null,
        sourceUrl: sourceOfTrack(found, grant.profileUrl),
      });
      for (const kind of listsToRead(found)) {
        let pages: number = CHECK_LIMITS.pagesPerList;
        if (kind === "liked") {
          pages = Math.min(pages, CHECK_LIMITS.likePages - reader.likePages);
          if (pages <= 0) {
            partly("too_long");
            continue;
          }
        }
        const list = await reader.people(
          `/tracks/${urn}/${LIST_PATH[kind]}?${PAGE}`,
          pages,
          kind === "commented" ? "comments" : "people",
        );
        // Counted as asked for, not as read: the daily budget is the tighter one.
        if (kind === "liked") reader.likePages += pages;
        if (list && !list.complete) partly("too_long");
        for (const contactId of contactsBehind(list?.people ?? [], contacts)) {
          results.signals.push({ contactId, trackId: link.trackId, kind });
        }
      }
    }
  } catch (error) {
    if (!(error instanceof Stop)) throw error;
    if (error.reason === "revoked") {
      await markSoundCloudRevoked(workspaceId);
      log.info("soundcloud access withdrawn");
      return "revoked";
    }
    if (!readMe) {
      await failSoundCloudCheck(workspaceId, checkId, error.reason);
      log.warn("soundcloud check failed", { reason: error.reason });
      return "failed";
    }
    partly(error.reason);
  }
  const saved = await saveSoundCloudCheckResults(workspaceId, checkId, results, deps.now());
  if (!saved) return "gone";
  if (results.problem) log.info("soundcloud check stopped early", { reason: results.problem });
  return results.problem ? "partial" : "done";
}

function emptyTrack(trackId: string, state: "gone" | "not_yours") {
  return { trackId, state, likes: null, reposts: null, comments: null, sourceUrl: null };
}

/**
 * Runs the next waiting check (or the given one) when no other check is
 * running on the instance. The worker calls it every minute; "Check now"
 * calls it right after the answer, so the artist need not wait.
 */
export async function runNextSoundCloudCheck(
  options: CheckDeps & { checkId?: string },
): Promise<CheckOutcome | null> {
  const now = options.now ?? (() => new Date());
  const claimed = await claimSoundCloudCheck(now(), options.checkId);
  if (claimed === null) return null;
  try {
    return await runSoundCloudCheck(claimed.workspaceId, claimed.checkId, options);
  } catch (error) {
    await failSoundCloudCheck(claimed.workspaceId, claimed.checkId, "unreachable");
    throw error;
  }
}
