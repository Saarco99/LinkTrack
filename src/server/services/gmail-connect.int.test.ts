import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createChannelAccount, createWorkspace } from "@tests/integration/fixtures";
import {
  FAKE_GOOGLE_CLIENT_ID,
  FAKE_GOOGLE_CLIENT_SECRET,
  startFakeGoogle,
  type FakeGoogle,
} from "@tests/support/fake-google";
import { googleEndpoints, GMAIL_SEND_SCOPE, type GoogleClient } from "@/server/channels/gmail-api";
import { decrypt, encrypt } from "@/server/crypto/encryption";
import { createKeyring } from "@/server/crypto/keyring";
import { db } from "@/server/db/client";
import { auditLog, channelAccount, user, workspaceMember } from "@/server/db/schema";
import { emailAccountInputSchema } from "@/server/domain/email-account";
import { guidedAccountInput } from "@/server/domain/email-providers";
import {
  getEmailAccount,
  getEmailAccountCredentials,
  saveEmailAccount,
  saveGmailReplyPassword,
} from "@/server/repositories/channel-accounts";
import { rotateEncryptionKey } from "./key-rotation";
import { beginGmailConnect, disconnectGmail, finishGmailConnect } from "./gmail-connect";

// No real Google calls, ever: a fake Google on this machine answers.
// Fictional people and example.com addresses only (CLAUDE.md §9).

const REDIRECT_URI = "http://localhost:3000/api/email/gmail/callback";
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

async function member() {
  const workspaceId = await createWorkspace();
  const [row] = await db()
    .insert(user)
    .values({ name: "Nova Lights", email: `owner-${randomUUID()}@example.com` })
    .returning({ id: user.id });
  if (!row) throw new Error("no user");
  await db().insert(workspaceMember).values({ workspaceId, userId: row.id, role: "owner" });
  return { workspaceId, userId: row.id };
}

/** The whole round trip: the button, Google's consent page, the redirect back. */
async function connect(who: { workspaceId: string; userId: string }, fromName = "Nova Lights") {
  const start = beginGmailConnect(client, { ...who, fromName, redirectUri: REDIRECT_URI });
  const consent = await fetch(start.url, { redirect: "manual" });
  const back = new URL(consent.headers.get("location") ?? "");
  return finishGmailConnect(client, {
    query: back.searchParams,
    cookie: start.cookie,
    member: who,
    redirectUri: REDIRECT_URI,
  });
}

async function rawRow(workspaceId: string) {
  const [row] = await db()
    .select()
    .from(channelAccount)
    .where(eq(channelAccount.workspaceId, workspaceId));
  if (!row) throw new Error("no account");
  return row;
}

describe("Connect Gmail", () => {
  it("stores the grant encrypted and never as plain text", async () => {
    const who = await member();
    expect(await connect(who)).toEqual({ ok: true });
    expect(google.lastConsent?.get("scope")).toBe(`openid email ${GMAIL_SEND_SCOPE}`);
    expect(google.lastConsent?.get("code_challenge_method")).toBe("S256");

    const token = google.refreshTokens.at(-1) ?? "";
    const row = await rawRow(who.workspaceId);
    expect(row.type).toBe("gmail_api");
    expect(row.credentialsEncrypted).not.toContain(token);
    expect(JSON.parse(decrypt("credentials", row.credentialsEncrypted))).toEqual({
      gmailRefreshToken: token,
    });
    expect(await getEmailAccount(who.workspaceId)).toMatchObject({
      method: "gmail",
      fromName: "Nova Lights",
      fromEmail: "nova@example.com",
      smtp: null,
      imap: null,
      status: "active",
    });
    expect(JSON.stringify(await getEmailAccount(who.workspaceId))).not.toContain(token);
    expect(await getEmailAccountCredentials(who.workspaceId, row.id)).toMatchObject({
      method: "gmail",
      gmail: { refreshToken: token },
    });
    const audit = await db()
      .select({ action: auditLog.action })
      .from(auditLog)
      .where(eq(auditLog.workspaceId, who.workspaceId));
    expect(audit).toEqual([{ action: "channel_account.gmail_connected" }]);
  });

  it("refuses an answer meant for another member or with a forged state", async () => {
    const who = await member();
    const other = await member();
    const start = beginGmailConnect(client, {
      ...who,
      fromName: "Nova Lights",
      redirectUri: REDIRECT_URI,
    });
    const consent = await fetch(start.url, { redirect: "manual" });
    const back = new URL(consent.headers.get("location") ?? "");
    const finish = (query: URLSearchParams, as = who) =>
      finishGmailConnect(client, {
        query,
        cookie: start.cookie,
        member: as,
        redirectUri: REDIRECT_URI,
      });
    expect(await finish(back.searchParams, other)).toEqual({ ok: false, error: "mismatch" });
    const forged = new URLSearchParams(back.searchParams);
    forged.set("state", "x".repeat(43));
    expect(await finish(forged)).toEqual({ ok: false, error: "mismatch" });
    expect(
      await finishGmailConnect(client, {
        query: back.searchParams,
        cookie: undefined,
        member: who,
        redirectUri: REDIRECT_URI,
      }),
    ).toEqual({ ok: false, error: "expired" });
    expect(await getEmailAccount(who.workspaceId)).toBeNull();
    expect(await getEmailAccount(other.workspaceId)).toBeNull();
  });

  it("refuses a stale start, a cancelled consent and an unticked send box", async () => {
    const who = await member();
    const start = beginGmailConnect(
      client,
      { ...who, fromName: "Nova Lights", redirectUri: REDIRECT_URI },
      new Date(Date.now() - 11 * 60 * 1000),
    );
    const consent = await fetch(start.url, { redirect: "manual" });
    const back = new URL(consent.headers.get("location") ?? "");
    expect(
      await finishGmailConnect(client, {
        query: back.searchParams,
        cookie: start.cookie,
        member: who,
        redirectUri: REDIRECT_URI,
      }),
    ).toEqual({ ok: false, error: "expired" });

    google.options.consent = "deny";
    try {
      expect(await connect(who)).toEqual({ ok: false, error: "cancelled" });
    } finally {
      google.options.consent = "allow";
    }

    google.options.grantSend = false;
    const revokedBefore = google.revoked.length;
    try {
      expect(await connect(who)).toEqual({ ok: false, error: "scope_missing" });
    } finally {
      google.options.grantSend = true;
    }
    expect(google.revoked.length).toBe(revokedBefore + 1);
    expect(await getEmailAccount(who.workspaceId)).toBeNull();
  });

  it("switches an app-password account over, keeping its id for history", async () => {
    const who = await member();
    const id = await createChannelAccount(
      who.workspaceId,
      encrypt("credentials", JSON.stringify({ smtpPassword: "fixture-password" })),
    );
    expect(await connect(who)).toEqual({ ok: true });
    const row = await rawRow(who.workspaceId);
    expect(row.id).toBe(id);
    expect({ smtpHost: row.smtpHost, smtpUsername: row.smtpUsername }).toEqual({
      smtpHost: null,
      smtpUsername: null,
    });
    expect(decrypt("credentials", row.credentialsEncrypted)).not.toContain("fixture-password");
  });

  it("revokes the old grant on a reconnect and keeps the reply password", async () => {
    const who = await member();
    await connect(who);
    const first = google.refreshTokens.at(-1) ?? "";
    expect(await saveGmailReplyPassword(who.workspaceId, who.userId, "abcdefghijklmnop")).toEqual({
      ok: true,
    });
    await connect(who);
    const second = google.refreshTokens.at(-1) ?? "";
    expect(second).not.toBe(first);
    expect(google.revoked).toContain(first);
    const row = await rawRow(who.workspaceId);
    expect(JSON.parse(decrypt("credentials", row.credentialsEncrypted))).toEqual({
      gmailRefreshToken: second,
      imapPassword: "abcdefghijklmnop",
    });
  });

  it("turns reply spotting on and off with an app password for imap.gmail.com", async () => {
    const who = await member();
    await connect(who);
    const { id } = await rawRow(who.workspaceId);
    await saveGmailReplyPassword(who.workspaceId, who.userId, "abcdefghijklmnop");
    expect(await getEmailAccountCredentials(who.workspaceId, id)).toMatchObject({
      method: "gmail",
      imap: {
        host: "imap.gmail.com",
        port: 993,
        security: "tls",
        username: "nova@example.com",
        password: "abcdefghijklmnop",
      },
    });
    await saveGmailReplyPassword(who.workspaceId, who.userId, null);
    expect((await getEmailAccountCredentials(who.workspaceId, id))?.imap).toBeNull();
    expect(
      JSON.parse(decrypt("credentials", (await rawRow(who.workspaceId)).credentialsEncrypted)),
    ).not.toHaveProperty("imapPassword");
  });

  it("disconnects: deletes the grant here, revokes it at Google and holds sending", async () => {
    const who = await member();
    await connect(who);
    const token = google.refreshTokens.at(-1) ?? "";
    await saveGmailReplyPassword(who.workspaceId, who.userId, "abcdefghijklmnop");
    expect(await disconnectGmail(who.workspaceId, who.userId, client)).toEqual({
      ok: true,
      revokedAtGoogle: true,
    });
    expect(google.revoked).toContain(token);
    const row = await rawRow(who.workspaceId);
    expect(JSON.parse(decrypt("credentials", row.credentialsEncrypted))).toEqual({});
    expect({ status: row.status, lastError: row.lastError, imapHost: row.imapHost }).toEqual({
      status: "paused",
      lastError: "gmail_disconnected",
      imapHost: null,
    });
    expect(await getEmailAccountCredentials(who.workspaceId, row.id)).toMatchObject({
      gmail: { refreshToken: null },
    });
    expect(await disconnectGmail(who.workspaceId, who.userId, client)).toEqual({
      ok: true,
      revokedAtGoogle: true,
    });
    const other = await member();
    expect(await disconnectGmail(other.workspaceId, other.userId, client)).toEqual({
      ok: false,
      error: "no_gmail",
    });
  });

  it("still deletes the grant when Google cannot be reached to revoke it", async () => {
    const who = await member();
    await connect(who);
    const offline: GoogleClient = { ...client, endpoints: googleEndpoints("http://127.0.0.1:9") };
    expect(await disconnectGmail(who.workspaceId, who.userId, offline)).toEqual({
      ok: true,
      revokedAtGoogle: false,
    });
    const row = await rawRow(who.workspaceId);
    expect(JSON.parse(decrypt("credentials", row.credentialsEncrypted))).toEqual({});
  });

  it("hands back the replaced grant when the artist switches to an app password", async () => {
    const who = await member();
    await connect(who);
    const token = google.refreshTokens.at(-1) ?? "";
    const fields = guidedAccountInput("gmail", {
      fromName: "Nova Lights",
      fromEmail: "nova@example.com",
      appPassword: "abcd efgh ijkl mnop",
    });
    const parsed = emailAccountInputSchema({ smtp: false, imap: false }).parse(fields);
    const saved = await saveEmailAccount(who.workspaceId, who.userId, parsed);
    expect(saved).toMatchObject({ ok: true, created: false, replacedGmailToken: token });
    expect(await getEmailAccount(who.workspaceId)).toMatchObject({
      method: "smtp",
      smtp: { host: "smtp.gmail.com" },
    });
  });

  it("is re-encrypted by key rotation like the passwords", async () => {
    const who = await member();
    await connect(who);
    const token = google.refreshTokens.at(-1) ?? "";
    // A rotation visits every row in the database, and the files that ran before
    // left theirs under the suite's key. Under a key of its own, this row is
    // the only one with work to do, however much the suite grows.
    const oldKey = Buffer.alloc(32, 76).toString("base64");
    const newKey = Buffer.alloc(32, 77).toString("base64");
    const stored = await rawRow(who.workspaceId);
    await db()
      .update(channelAccount)
      .set({
        credentialsEncrypted: encrypt(
          "credentials",
          decrypt("credentials", stored.credentialsEncrypted),
          createKeyring(oldKey),
        ),
      })
      .where(eq(channelAccount.id, stored.id));

    const report = await rotateEncryptionKey({ ring: createKeyring(newKey, [oldKey]) });
    expect(report.byWorkspace.get(who.workspaceId)).toEqual({
      reEncrypted: 1,
      merged: 0,
      failed: 0,
    });
    const row = await rawRow(who.workspaceId);
    expect(row).toMatchObject({ id: stored.id, type: "gmail_api" });
    const ring = createKeyring(newKey, []);
    expect(JSON.parse(decrypt("credentials", row.credentialsEncrypted, ring))).toEqual({
      gmailRefreshToken: token,
    });
  });
});
