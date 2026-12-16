import { randomUUID } from "node:crypto";
import { createServer, type AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { createWorkspace } from "@tests/integration/fixtures";
import {
  deleteMessages,
  MAILPIT_SMTP_HOST,
  MAILPIT_SMTP_PORT,
  waitForMessage,
} from "@tests/support/mailpit";
import { db } from "@/server/db/client";
import { channelAccount, user, workspace } from "@/server/db/schema";
import { emailAccountInputSchema } from "@/server/domain/email-account";
import { DEFAULT_OPT_OUT_LINE } from "@/server/domain/deliverability-settings";
import { getEmailAccount, saveEmailAccount } from "@/server/repositories/channel-accounts";
import { sendTestEmail, TEST_EMAIL_INTERVAL_MS, testEmailAccountConnection } from "./email-account";

const caught: string[] = [];
afterAll(() => deleteMessages(caught));

async function closedPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** A workspace whose account sends through Mailpit, which accepts any login. */
async function workspaceWithMailpit(imap?: Record<string, string>) {
  const workspaceId = await createWorkspace();
  const email = `robin-${randomUUID()}@example.com`;
  const [member] = await db()
    .insert(user)
    .values({ name: "Robin Example", email })
    .returning({ id: user.id });
  if (!member) throw new Error("no user");
  const input = emailAccountInputSchema(null).parse({
    fromName: "Nova Lights",
    fromEmail: "nova@example.com",
    smtpHost: MAILPIT_SMTP_HOST,
    smtpPort: String(MAILPIT_SMTP_PORT),
    smtpSecurity: "none",
    smtpUsername: "nova@example.com",
    smtpPassword: "mailpit-accepts-anything",
    dailyCap: "50",
    paceMinSeconds: "30",
    paceMaxSeconds: "90",
    ...imap,
  });
  const saved = await saveEmailAccount(workspaceId, member.id, input);
  if (!saved.ok) throw new Error(saved.error);
  return { workspaceId, member: { userId: member.id, email, name: "Robin Example" } };
}

const compose = (account: {
  fromName: string;
  fromEmail: string;
  host: string;
  listUnsubscribeHeader: boolean;
  optOutLine: string;
}) => ({
  subject: "LinkTrack test email",
  body: [
    `Sent as ${account.fromName} <${account.fromEmail}> through ${account.host}.`,
    `Campaign opt-out line: ${account.optOutLine}`,
    `Campaign one-click header: ${account.listUnsubscribeHeader ? "on" : "off"}.`,
  ].join("\n\n"),
});

describe("testEmailAccountConnection", () => {
  it("logs in to the saved server and marks the account verified", async () => {
    const { workspaceId } = await workspaceWithMailpit();
    expect(await testEmailAccountConnection(workspaceId)).toEqual({
      ok: true,
      smtp: "ok",
      imap: null,
    });
    expect((await getEmailAccount(workspaceId))?.lastVerifiedAt).toBeInstanceOf(Date);
  });

  it("reports each server on its own, and verifies nothing when one fails", async () => {
    const { workspaceId } = await workspaceWithMailpit({
      imapHost: "127.0.0.1",
      imapPort: String(await closedPort()),
      imapSecurity: "none",
      imapUsername: "nova@example.com",
      imapPassword: "secret",
    });
    expect(await testEmailAccountConnection(workspaceId)).toEqual({
      ok: true,
      smtp: "ok",
      imap: "unreachable",
    });
    expect((await getEmailAccount(workspaceId))?.lastVerifiedAt).toBeNull();
  });

  it("needs an account with readable credentials", async () => {
    expect(await testEmailAccountConnection(await createWorkspace())).toEqual({
      ok: false,
      error: "no_account",
    });
    const { workspaceId } = await workspaceWithMailpit();
    await db()
      .update(channelAccount)
      .set({ credentialsEncrypted: "v1.unknownk.AAAA.AAAA" })
      .where(eq(channelAccount.workspaceId, workspaceId));
    expect(await testEmailAccountConnection(workspaceId)).toEqual({
      ok: false,
      error: "credentials_unreadable",
    });
  });
});

describe("sendTestEmail", () => {
  it("sends to the member's own address, then waits before the next one", async () => {
    const { workspaceId, member } = await workspaceWithMailpit();
    const now = new Date();
    expect(await sendTestEmail(workspaceId, member, compose, now)).toEqual({ ok: true });

    const message = await waitForMessage(`to:"${member.email}"`);
    await deleteMessages([message.id]);
    const body = message.text.replaceAll("\r\n", "\n");
    expect(message.headers.From).toEqual(["Nova Lights <nova@example.com>"]);
    expect(message.headers.Subject).toEqual(["LinkTrack test email"]);
    expect(body).toContain(`through ${MAILPIT_SMTP_HOST}`);
    expect(body).toContain(`Campaign opt-out line: ${DEFAULT_OPT_OUT_LINE}`);
    expect(body).toContain("Campaign one-click header: off.");
    expect(message.headers["List-Unsubscribe"]).toBeUndefined();

    expect(await sendTestEmail(workspaceId, member, compose, now)).toEqual({
      ok: false,
      error: "too_soon",
    });
    const later = new Date(Date.now() + TEST_EMAIL_INTERVAL_MS + 1_000);
    expect(await sendTestEmail(workspaceId, member, compose, later)).toEqual({ ok: true });
    caught.push((await waitForMessage(`to:"${member.email}"`)).id);
  });

  it("previews the saved footer and header setting without campaign-only headers", async () => {
    const { workspaceId, member } = await workspaceWithMailpit();
    const optOutLine = "If you would rather not hear from me:\n{{unsubscribe_url}}";
    await db().update(workspace).set({ optOutLine }).where(eq(workspace.id, workspaceId));
    await db()
      .update(channelAccount)
      .set({ listUnsubscribeHeader: true })
      .where(eq(channelAccount.workspaceId, workspaceId));

    expect(await sendTestEmail(workspaceId, member, compose)).toEqual({ ok: true });
    const message = await waitForMessage(`to:"${member.email}"`);
    caught.push(message.id);
    const body = message.text.replaceAll("\r\n", "\n");
    expect(body).toContain(`Campaign opt-out line: ${optOutLine}`);
    expect(body).toContain("Campaign one-click header: on.");
    expect(message.headers["List-Unsubscribe"]).toBeUndefined();
  });

  it("returns the failure codes when the server cannot be reached", async () => {
    const { workspaceId, member } = await workspaceWithMailpit();
    await db()
      .update(channelAccount)
      .set({ smtpPort: await closedPort(), smtpHost: "127.0.0.1" })
      .where(eq(channelAccount.workspaceId, workspaceId));
    expect(await sendTestEmail(workspaceId, member, compose)).toEqual({
      ok: false,
      error: "not_sent",
      outcome: { kind: "not_delivered", code: "unreachable" },
    });
  });
});
