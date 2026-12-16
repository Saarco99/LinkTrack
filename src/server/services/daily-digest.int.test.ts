import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";
import { createWorkspace } from "@tests/integration/fixtures";
import {
  deleteMessages,
  MAILPIT_SMTP_HOST,
  MAILPIT_SMTP_PORT,
  waitForMessage,
} from "@tests/support/mailpit";
import { db } from "@/server/db/client";
import { digestDelivery, user, workspace, workspaceMember } from "@/server/db/schema";
import type { sendSystemEmail } from "./system-mail";

type SendSystemEmail = typeof sendSystemEmail;

// The instance mailer points at Mailpit for this file only, set before the
// first env() read. Mailpit accepts any login but asks for one.
Object.assign(process.env, {
  SYSTEM_SMTP_HOST: MAILPIT_SMTP_HOST,
  SYSTEM_SMTP_PORT: String(MAILPIT_SMTP_PORT),
  SYSTEM_SMTP_SECURITY: "none",
  SYSTEM_SMTP_USERNAME: "accounts@example.com",
  SYSTEM_SMTP_PASSWORD: "mailpit-accepts-any-password",
  SYSTEM_MAIL_FROM: "accounts@example.com",
});

const { sendDailyDigests } = await import("./daily-digest");

vi.setConfig({ testTimeout: 30_000 });

const SUBJECT = "Yesterday on LinkTrack";
const caught: string[] = [];
afterAll(() => deleteMessages(caught));

/** A workspace whose owner opted in. Fictional data only (CLAUDE.md §9). */
async function optedInOwner() {
  const workspaceId = await createWorkspace();
  const email = `digest-${randomUUID()}@example.com`;
  const [owner] = await db()
    .insert(user)
    .values({ name: "Nova Lights", email })
    .returning({ id: user.id });
  if (!owner) throw new Error("owner insert returned no row");
  await db().insert(workspaceMember).values({ workspaceId, userId: owner.id, role: "owner" });
  await db()
    .update(workspace)
    .set({ dailyDigestEnabled: true })
    .where(eq(workspace.id, workspaceId));
  return { workspaceId, userId: owner.id, email };
}

async function delivery(workspaceId: string, userId: string) {
  const [row] = await db()
    .select({ status: digestDelivery.status, attempts: digestDelivery.attempts })
    .from(digestDelivery)
    .where(and(eq(digestDelivery.workspaceId, workspaceId), eq(digestDelivery.userId, userId)));
  return row;
}

describe("sendDailyDigests against Mailpit", () => {
  it("sends one email when the job runs twice for the same day", async () => {
    const owner = await optedInOwner();
    const now = new Date("2026-12-16T09:00:00Z");

    await sendDailyDigests(now);
    await sendDailyDigests(now);

    // waitForMessage fails when more than one message matches.
    const message = await waitForMessage(`to:"${owner.email}" subject:"${SUBJECT}"`);
    caught.push(message.id);
    expect(message.text).toContain("Link opens: 0");
    expect(await delivery(owner.workspaceId, owner.userId)).toEqual({
      status: "sent",
      attempts: 1,
    });
  });

  it("sends again after a transient failure, and never after an uncertain one", async () => {
    const owner = await optedInOwner();
    const other = await optedInOwner();
    const now = new Date("2026-11-02T09:00:00Z");
    const failing: SendSystemEmail = async (to) => {
      if (to.address === owner.email) return { kind: "not_sent", code: "timeout", retryable: true };
      if (to.address === other.email) return { kind: "unknown", code: "connection_lost" };
      // Other files' opted-in owners: refused for good, so no stray email.
      return { kind: "not_sent", code: "recipient_refused", retryable: false };
    };

    const first = await sendDailyDigests(now, { send: failing });
    expect(first.retryable).toBeGreaterThanOrEqual(1);
    expect(await delivery(owner.workspaceId, owner.userId)).toEqual({
      status: "failed",
      attempts: 1,
    });
    expect(await delivery(other.workspaceId, other.userId)).toEqual({
      status: "unknown",
      attempts: 1,
    });

    await sendDailyDigests(now);
    const message = await waitForMessage(`to:"${owner.email}" subject:"${SUBJECT}"`);
    caught.push(message.id);
    expect(await delivery(owner.workspaceId, owner.userId)).toEqual({
      status: "sent",
      attempts: 2,
    });
    await expect(waitForMessage(`to:"${other.email}"`, 1_000)).rejects.toThrow(/no message/);
  });
});
