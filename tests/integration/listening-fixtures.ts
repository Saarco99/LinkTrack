import { randomUUID } from "node:crypto";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { testUtils } from "better-auth/plugins";
import { AUTH_COOKIE_PREFIX } from "@/server/auth/constants";
import { encrypt } from "@/server/crypto/encryption";
import { generateListenToken } from "@/server/crypto/tokens";
import { db } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import {
  artistProfile,
  campaign,
  campaignRecipient,
  contact,
  listenLink,
  listenLinkToken,
  track,
  trackAsset,
  user,
  workspaceMember,
} from "@/server/db/schema";
import { createRelease, createWorkspace } from "./fixtures";
import { integrationEnv } from "./config";

// Fictional data only: example.com addresses and made-up names (CLAUDE.md §9).

const DAY_MS = 24 * 60 * 60 * 1000;

export const DROPBOX_STREAM_URL =
  "https://www.dropbox.com/scl/fi/abc123/night-drive.mp3?rlkey=stream-secret-rlkey&raw=1";
export const DROPBOX_DOWNLOAD_URL =
  "https://www.dropbox.com/scl/fi/def456/Night%20Drive%20(Extended).wav?rlkey=download-secret-rlkey&raw=1";
export const SOUNDCLOUD_SECRET_URL = "https://soundcloud.com/nova-lights/night-drive/s-SeCrEt42";

export type LinkState = "open" | "expired" | "revoked" | "not_issued";

export interface ListenFixtureOptions {
  workspaceId?: string;
  state?: LinkState;
  stream?:
    | { kind: "dropbox"; url?: string }
    | { kind: "soundcloud_secret" | "soundcloud_public"; url: string; soundcloudTrackId: string }
    | null;
  downloadUrl?: string | null;
  allowDownload?: boolean;
  feedbackBeforeDownload?: boolean;
  playLimit?: number | null;
  durationSeconds?: number | null;
  artworkUrl?: string | null;
  contactName?: string;
  linkExpiryDays?: number;
  /** Another recipient of an existing track (and campaign), instead of new ones. */
  reuse?: { trackId: string; campaignId?: string; contactId?: string };
  /** The campaign sends this release instead of the track. */
  releaseId?: string;
}

export interface ListenFixture {
  workspaceId: string;
  trackId: string;
  campaignId: string;
  contactId: string;
  recipientId: string;
  linkId: string;
  /** The plaintext token, known only to the test (the database keeps its hash). */
  token: string;
}

function one<T>(rows: T[]): T {
  const [row] = rows;
  if (!row) throw new Error("insert returned no row");
  return row;
}

/** A track with the stream and download files the options ask for. */
async function insertTrack(
  workspaceId: string,
  options: ListenFixtureOptions,
  title = "Night Drive",
): Promise<string> {
  const database = db();
  const trackId = one(
    await database
      .insert(track)
      .values({
        workspaceId,
        title,
        version: "Extended Mix",
        bpm: 124,
        musicalKey: "8A",
        durationSeconds: options.durationSeconds === undefined ? 300 : options.durationSeconds,
        highlightSeconds: 135,
        artworkUrl: options.artworkUrl ?? null,
      })
      .returning({ id: track.id }),
  ).id;
  const stream = options.stream === undefined ? { kind: "dropbox" as const } : options.stream;
  if (stream) {
    const url = stream.url ?? DROPBOX_STREAM_URL;
    await database.insert(trackAsset).values({
      workspaceId,
      trackId,
      kind: stream.kind,
      purpose: "stream",
      urlEncrypted: encrypt("asset-url", url),
      urlDisplay: "redacted",
      soundcloudTrackId: "soundcloudTrackId" in stream ? stream.soundcloudTrackId : null,
      isPrimary: true,
    });
  }
  if (options.downloadUrl !== null) {
    await database.insert(trackAsset).values({
      workspaceId,
      trackId,
      kind: "dropbox",
      purpose: "download",
      urlEncrypted: encrypt("asset-url", options.downloadUrl ?? DROPBOX_DOWNLOAD_URL),
      urlDisplay: "redacted",
    });
  }
  return trackId;
}

export interface ReleaseFixture extends ListenFixture {
  releaseId: string;
  /** In the order they play. `trackId` is the first. */
  trackIds: string[];
}

/** A recipient of a release with one link, like `createListenFixture` for a track. */
export async function createReleaseFixture({
  titles = ["Night Drive", "Slow Tide", "Glass Harbour"],
  ...options
}: Omit<ListenFixtureOptions, "reuse"> & { titles?: string[] } = {}): Promise<ReleaseFixture> {
  const workspaceId = options.workspaceId ?? (await createWorkspace("Release fixture"));
  const trackIds: string[] = [];
  for (const title of titles) trackIds.push(await insertTrack(workspaceId, options, title));
  const releaseId = await createRelease(workspaceId, trackIds);
  const [trackId = ""] = trackIds;
  const fixture = await createListenFixture({
    ...options,
    workspaceId,
    releaseId,
    reuse: { trackId },
  });
  return { ...fixture, releaseId, trackIds };
}

/** A campaign recipient with a listening link, inserted the way the send job will leave it. */
export async function createListenFixture(
  options: ListenFixtureOptions = {},
): Promise<ListenFixture> {
  const database = db();
  const workspaceId = options.workspaceId ?? (await createWorkspace("Listening fixture"));
  await database
    .insert(artistProfile)
    .values({ workspaceId, displayName: "Nova Lights", bio: "Melodic techno from nowhere." })
    .onConflictDoNothing();
  const reuse = options.reuse;
  const trackId = reuse?.trackId ?? (await insertTrack(workspaceId, options));

  const email = `avery-${randomUUID()}@example.com`;
  const contactId =
    reuse?.contactId ??
    one(
      await database
        .insert(contact)
        .values({
          workspaceId,
          name: options.contactName ?? "Avery Quinn",
          email,
          emailNormalized: email,
        })
        .returning({ id: contact.id }),
    ).id;
  const campaignId =
    reuse?.campaignId ??
    one(
      await database
        .insert(campaign)
        .values({
          workspaceId,
          ...(options.releaseId ? { releaseId: options.releaseId } : { trackId }),
          name: "Night Drive promo",
          linkExpiryDays: options.linkExpiryDays ?? 30,
          feedbackBeforeDownload: options.feedbackBeforeDownload ?? false,
        })
        .returning({ id: campaign.id }),
    ).id;
  const recipientId = one(
    await database
      .insert(campaignRecipient)
      .values({
        workspaceId,
        campaignId,
        contactId,
        channel: "email",
        displayNameSnapshot: "Avery Quinn",
      })
      .returning({ id: campaignRecipient.id }),
  ).id;

  const { token, hash } = generateListenToken();
  const state = options.state ?? "open";
  const now = Date.now();
  const linkId = one(
    await database
      .insert(listenLink)
      .values({
        workspaceId,
        campaignRecipientId: recipientId,
        allowDownload: options.allowDownload ?? false,
        playLimit: options.playLimit ?? null,
        ...(state === "not_issued"
          ? {}
          : {
              tokenIssuedAt: new Date(now - DAY_MS),
              expiresAt: new Date(state === "expired" ? now - 1000 : now + 29 * DAY_MS),
              revokedAt: state === "revoked" ? new Date(now - 1000) : null,
            }),
      })
      .returning({ id: listenLink.id }),
  ).id;
  if (state !== "not_issued") {
    await database.insert(listenLinkToken).values({
      workspaceId,
      listenLinkId: linkId,
      tokenHash: hash,
      issuedAt: new Date(now - DAY_MS),
    });
  }
  return { workspaceId, trackId, campaignId, contactId, recipientId, linkId, token };
}

/**
 * Request headers of a signed-in workspace member. Better Auth's test-utils
 * plugin signs the cookie; it lives only in this test instance.
 */
export async function memberHeaders(workspaceId: string): Promise<Headers> {
  const userId = one(
    await db()
      .insert(user)
      .values({ name: "Nova Lights", email: `artist-${randomUUID()}@example.com` })
      .returning({ id: user.id }),
  ).id;
  await db().insert(workspaceMember).values({ workspaceId, userId, role: "owner" });
  return accountHeaders(userId);
}

/** Request headers of somebody who is signed in. */
export async function accountHeaders(userId: string): Promise<Headers> {
  const auth = betterAuth({
    baseURL: integrationEnv.APP_URL,
    secret: integrationEnv.AUTH_SECRET,
    database: drizzleAdapter(db(), { provider: "pg", schema }),
    advanced: { cookiePrefix: AUTH_COOKIE_PREFIX, database: { generateId: "uuid" } },
    telemetry: { enabled: false },
    plugins: [testUtils()],
  });
  const { test } = await auth.$context;
  const cookies = await test.getCookies({ userId });
  return new Headers({
    ...BROWSER_HEADERS,
    cookie: cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join("; "),
  });
}

export const BROWSER_HEADERS = {
  "user-agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
  "x-forwarded-for": "203.0.113.9",
} as const;

export function browserHeaders(extra: Record<string, string> = {}): Headers {
  return new Headers({ ...BROWSER_HEADERS, ...extra });
}
