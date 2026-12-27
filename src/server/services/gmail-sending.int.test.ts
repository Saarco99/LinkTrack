import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createWorkspace } from "@tests/integration/fixtures";
import {
  FAKE_GOOGLE_CLIENT_ID,
  FAKE_GOOGLE_CLIENT_SECRET,
  startFakeGoogle,
  type FakeGoogle,
} from "@tests/support/fake-google";
import { googleEndpoints, type GoogleClient } from "@/server/channels/gmail-api";
import { db } from "@/server/db/client";
import { channelAccount, message, track, user, workspaceMember } from "@/server/db/schema";
import { parseContactInput } from "@/server/domain/contacts/contact-input";
import { saveArtistProfile } from "@/server/repositories/artist-profile";
import {
  addRecipients,
  approveMessages,
  createCampaign,
  listCampaignRecipients,
  saveCampaignTemplate,
} from "@/server/repositories/campaigns";
import { getEmailAccount } from "@/server/repositories/channel-accounts";
import { createContact } from "@/server/repositories/contacts";
import { emailAdapterFor } from "./email-adapters";
import { beginGmailConnect, finishGmailConnect } from "./gmail-connect";
import { sendNextEmail, type SendingDeps } from "./sending";

// The send job against a fake Gmail on this machine: no real Google calls,
// ever. Fictional people and example.com addresses only (CLAUDE.md §9).

const APP_URL = "https://linktrack.example.com";
const REDIRECT_URI = `${APP_URL}/api/email/gmail/callback`;
let google: FakeGoogle;
let client: GoogleClient;

beforeAll(async () => {
  google = await startFakeGoogle();
  client = {
    clientId: FAKE_GOOGLE_CLIENT_ID,
    clientSecret: FAKE_GOOGLE_CLIENT_SECRET,
    endpoints: googleEndpoints(google.url),
    fetch: (input, init) => fetch(input, init),
  };
});
afterAll(() => google.close());

async function setup(options: { dailyCap?: number; people?: number } = {}) {
  const workspaceId = await createWorkspace();
  const [owner] = await db()
    .insert(user)
    .values({ name: "Nova Lights", email: `owner-${randomUUID()}@example.com` })
    .returning({ id: user.id });
  if (!owner) throw new Error("no user");
  await db().insert(workspaceMember).values({ workspaceId, userId: owner.id, role: "owner" });
  await saveArtistProfile(workspaceId, {
    displayName: "Nova Lights",
    bio: undefined,
    signature: undefined,
    links: {},
  });
  const [trackRow] = await db()
    .insert(track)
    .values({ workspaceId, title: "Night Drive" })
    .returning({ id: track.id });
  if (!trackRow) throw new Error("no track");

  const who = { workspaceId, userId: owner.id };
  const start = beginGmailConnect(client, {
    ...who,
    fromName: "Nova Lights",
    redirectUri: REDIRECT_URI,
  });
  const consent = await fetch(start.url, { redirect: "manual" });
  const connected = await finishGmailConnect(client, {
    query: new URL(consent.headers.get("location") ?? "").searchParams,
    cookie: start.cookie,
    member: who,
    redirectUri: REDIRECT_URI,
  });
  if (!connected.ok) throw new Error(connected.error);
  const account = await getEmailAccount(workspaceId);
  if (!account) throw new Error("no account");
  if (options.dailyCap !== undefined) {
    await db()
      .update(channelAccount)
      .set({ dailyCap: options.dailyCap })
      .where(eq(channelAccount.id, account.id));
  }

  const created = await createCampaign(
    workspaceId,
    {
      name: "Night Drive promo",
      trackId: trackRow.id,
      channelAccountId: account.id,
      linkExpiryDays: 30,
      allowDownload: false,
    },
    owner.id,
  );
  if (!created.ok) throw new Error(created.field);
  const contactIds: string[] = [];
  for (const name of ["Mara Example", "Ines Example"].slice(0, options.people ?? 1)) {
    const first = name.split(" ")[0]?.toLowerCase() ?? "x";
    const parsed = parseContactInput({ name, email: `${first}-${randomUUID()}@example.com` });
    if (!parsed.ok) throw new Error("bad contact");
    const saved = await createContact(workspaceId, parsed.contact);
    if (!saved.ok) throw new Error(saved.error);
    contactIds.push(saved.id);
  }
  await addRecipients(workspaceId, created.id, contactIds, owner.id);
  await saveCampaignTemplate(workspaceId, created.id, {
    subject: "New track for {{first_name}}: {{track}}",
    body: "Hi {{first_name}},\n\n{{track}}\n{{listen_link}}\n\n{{artist}}",
  });
  await approveMessages(workspaceId, created.id, null, owner.id);
  return {
    workspaceId,
    accountId: account.id,
    campaignId: created.id,
    refreshToken: google.refreshTokens.at(-1) ?? "",
  };
}

function deps(start: Date) {
  let clock = start.getTime();
  const value: SendingDeps = {
    now: () => new Date(clock),
    random: () => 0,
    appUrl: APP_URL,
    adapterFor: (account) => emailAdapterFor(account, client),
  };
  return { deps: value, advance: (ms: number) => (clock += ms) };
}

async function accountRow(accountId: string) {
  const [row] = await db()
    .select({
      status: channelAccount.status,
      lastError: channelAccount.lastError,
      nextSendAt: channelAccount.nextSendAt,
    })
    .from(channelAccount)
    .where(eq(channelAccount.id, accountId));
  return row;
}

async function messageRow(messageId: string) {
  const [row] = await db().select().from(message).where(eq(message.id, messageId));
  return row;
}

describe("sending through a connected Gmail", () => {
  it("delivers the same message as SMTP would, with its link and opt-out line", async () => {
    const { workspaceId, accountId, campaignId } = await setup();
    const [recipient] = await listCampaignRecipients(workspaceId, campaignId);
    const before = google.sent.length;
    const { deps: send } = deps(new Date("2026-12-20T09:00:00Z"));
    expect(await sendNextEmail(workspaceId, accountId, send)).toMatchObject({ kind: "sent" });

    expect(google.sent).toHaveLength(before + 1);
    const raw = google.sent.at(-1)?.raw.replaceAll("=\r\n", "") ?? "";
    expect(raw).toContain(`To: Mara Example <${recipient?.toAddress}>`);
    expect(raw).toContain("From: Nova Lights <nova@example.com>");
    expect(raw).toContain("Subject: New track for Mara: Night Drive");
    expect(raw).toContain(`Message-ID: <${recipient?.messageId}@example.com>`);
    expect(raw).toMatch(/https:\/\/linktrack\.example\.com\/l\/[A-Za-z0-9_-]{22}\/opt-out/);
    expect(raw).toContain("Content-Type: text/plain");

    const row = await messageRow(recipient?.messageId ?? "");
    expect(row).toMatchObject({ state: "sent", attempts: 1, errorCode: null });
    expect(row?.smtpMessageId).toBe(`<${recipient?.messageId}@example.com>`);
    expect(await sendNextEmail(workspaceId, accountId, send)).toEqual({ kind: "idle" });
  });

  it("keeps the pace gap and the daily cap", async () => {
    const { workspaceId, accountId } = await setup({ dailyCap: 1, people: 2 });
    const start = new Date("2026-12-20T09:00:00Z");
    const { deps: send, advance } = deps(start);
    expect(await sendNextEmail(workspaceId, accountId, send)).toMatchObject({ kind: "sent" });
    expect(await sendNextEmail(workspaceId, accountId, send)).toMatchObject({ kind: "wait" });
    advance(60 * 60 * 1000);
    expect(await sendNextEmail(workspaceId, accountId, send)).toEqual({
      kind: "wait",
      at: new Date(start.getTime() + 24 * 60 * 60 * 1000),
    });
  });

  it("pauses the account with 'connect again' when Google withdrew the permission", async () => {
    const { workspaceId, accountId, campaignId, refreshToken } = await setup();
    google.revoke(refreshToken);
    const [recipient] = await listCampaignRecipients(workspaceId, campaignId);
    const { deps: send } = deps(new Date("2026-12-20T09:00:00Z"));
    expect(await sendNextEmail(workspaceId, accountId, send)).toEqual({ kind: "paused" });
    expect(await accountRow(accountId)).toMatchObject({
      status: "error",
      lastError: "access_revoked",
    });
    // Nothing reached Gmail: the email waits for the artist, it does not fail.
    expect(await messageRow(recipient?.messageId ?? "")).toMatchObject({
      state: "queued",
      errorCode: "access_revoked",
      bouncedAt: null,
    });
    expect(await sendNextEmail(workspaceId, accountId, send)).toEqual({ kind: "paused" });
  });

  it("waits an hour on Gmail's sending limit, without a bounce or a pause", async () => {
    const { workspaceId, accountId, campaignId } = await setup();
    google.options.sendFailures.push({
      status: 429,
      body: { error: { code: 429, message: "Too many requests: User-rate limit exceeded" } },
    });
    const [recipient] = await listCampaignRecipients(workspaceId, campaignId);
    const start = new Date("2026-12-20T09:00:00Z");
    const { deps: send } = deps(start);
    expect(await sendNextEmail(workspaceId, accountId, send)).toEqual({
      kind: "retry",
      at: new Date(start.getTime() + 60 * 60 * 1000),
    });
    expect(await accountRow(accountId)).toMatchObject({
      status: "active",
      lastError: "rate_limited",
      nextSendAt: new Date(start.getTime() + 60 * 60 * 1000),
    });
    expect(await messageRow(recipient?.messageId ?? "")).toMatchObject({
      state: "queued",
      errorCode: "rate_limited",
      bouncedAt: null,
    });
  });
});
