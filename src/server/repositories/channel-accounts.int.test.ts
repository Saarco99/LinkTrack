import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createWorkspace } from "@tests/integration/fixtures";
import { decrypt, DecryptionError, encrypt } from "@/server/crypto/encryption";
import { createKeyring } from "@/server/crypto/keyring";
import { db } from "@/server/db/client";
import { auditLog, channelAccount, user } from "@/server/db/schema";
import { emailAccountInputSchema } from "@/server/domain/email-account";
import {
  getEmailAccount,
  getEmailAccountCredentials,
  lastTestEmailAt,
  listEmailAccounts,
  markEmailAccountVerified,
  recordTestEmail,
  saveEmailAccount,
  type EmailAccountCredentials,
} from "./channel-accounts";

// Fictional values only (CLAUDE.md §9).
const SMTP_PASSWORD = "smtp-app-password-4821";
const IMAP_PASSWORD = "imap-app-password-9907";

const form = {
  fromName: "Nova Lights",
  fromEmail: "nova@example.com",
  smtpHost: "smtp.example.com",
  smtpPort: "587",
  smtpSecurity: "starttls",
  smtpUsername: "nova@example.com",
  smtpPassword: SMTP_PASSWORD,
  imapHost: "imap.example.com",
  imapPort: "993",
  imapSecurity: "tls",
  imapUsername: "nova@example.com",
  imapPassword: IMAP_PASSWORD,
  dailyCap: "50",
  paceMinSeconds: "30",
  paceMaxSeconds: "90",
};

function input(
  values: Record<string, string>,
  stored: { smtp: boolean; imap: boolean } | null = null,
) {
  return emailAccountInputSchema(stored).parse(values);
}

function smtpPasswordOf(account: EmailAccountCredentials | null): string | undefined {
  return account?.method === "smtp" ? account.smtp.password : undefined;
}

function without(values: Record<string, string>, ...names: string[]) {
  return Object.fromEntries(Object.entries(values).filter(([name]) => !names.includes(name)));
}

async function createUser(): Promise<string> {
  const [row] = await db()
    .insert(user)
    .values({ name: "Robin Example", email: `robin-${randomUUID()}@example.com` })
    .returning({ id: user.id });
  if (!row) throw new Error("no user");
  return row.id;
}

async function storedRow(id: string) {
  const [row] = await db().select().from(channelAccount).where(eq(channelAccount.id, id));
  if (!row) throw new Error("no account");
  return row;
}

async function saved(workspaceId: string, actor: string, values: Record<string, string>) {
  const existing = await getEmailAccount(workspaceId);
  const result = await saveEmailAccount(
    workspaceId,
    actor,
    input(values, existing && { smtp: true, imap: existing.imap !== null }),
  );
  if (!result.ok) throw new Error(result.error);
  return result;
}

describe("email account repository", () => {
  it("encrypts the passwords at rest and never returns them in the view", async () => {
    const workspaceId = await createWorkspace();
    const actor = await createUser();
    const { id, created } = await saved(workspaceId, actor, form);
    expect(created).toBe(true);

    const row = await storedRow(id);
    expect(row.credentialsEncrypted).not.toContain(SMTP_PASSWORD);
    expect(row.credentialsEncrypted).not.toContain(IMAP_PASSWORD);
    expect(JSON.parse(decrypt("credentials", row.credentialsEncrypted))).toEqual({
      smtpPassword: SMTP_PASSWORD,
      imapPassword: IMAP_PASSWORD,
    });

    const view = await getEmailAccount(workspaceId);
    expect(view).toMatchObject({
      id,
      label: "nova@example.com",
      fromName: "Nova Lights",
      smtp: { host: "smtp.example.com", port: 587, security: "starttls" },
      imap: { host: "imap.example.com", port: 993, security: "tls" },
      dailyCap: 50,
      paceMinSeconds: 30,
      paceMaxSeconds: 90,
      listUnsubscribeHeader: false,
      status: "active",
      lastVerifiedAt: null,
    });
    const everythingTheUiGets = JSON.stringify([view, await listEmailAccounts(workspaceId)]);
    expect(everythingTheUiGets).not.toContain(SMTP_PASSWORD);
    expect(everythingTheUiGets).not.toContain(IMAP_PASSWORD);
    expect(everythingTheUiGets).not.toContain(row.credentialsEncrypted);
  });

  it("decrypts the passwords for the sender", async () => {
    const workspaceId = await createWorkspace();
    const { id } = await saved(workspaceId, await createUser(), form);
    expect(await getEmailAccountCredentials(workspaceId, id)).toEqual({
      id,
      method: "smtp",
      fromName: "Nova Lights",
      fromEmail: "nova@example.com",
      listUnsubscribeHeader: false,
      smtp: {
        host: "smtp.example.com",
        port: 587,
        security: "starttls",
        username: "nova@example.com",
        password: SMTP_PASSWORD,
      },
      imap: {
        host: "imap.example.com",
        port: 993,
        security: "tls",
        username: "nova@example.com",
        password: IMAP_PASSWORD,
        mailbox: null,
      },
    });
  });

  it("lists the accounts for a picker", async () => {
    const workspaceId = await createWorkspace();
    const { id } = await saved(workspaceId, await createUser(), form);
    expect(await listEmailAccounts(workspaceId)).toEqual([
      {
        id,
        label: "nova@example.com",
        fromName: "Nova Lights",
        fromEmail: "nova@example.com",
        status: "active",
      },
    ]);
  });

  it("edits the one account, keeping stored passwords when the fields are blank", async () => {
    const workspaceId = await createWorkspace();
    const actor = await createUser();
    const { id } = await saved(workspaceId, actor, form);
    await markEmailAccountVerified(workspaceId, id);

    const edit = await saved(workspaceId, actor, {
      ...without(form, "smtpPassword", "imapPassword"),
      fromName: "Nova Lights (Promo)",
      dailyCap: "20",
    });
    expect(edit).toEqual({ ok: true, id, created: false });
    expect(await getEmailAccountCredentials(workspaceId, id)).toMatchObject({
      fromName: "Nova Lights (Promo)",
      smtp: { password: SMTP_PASSWORD },
      imap: { password: IMAP_PASSWORD },
    });
    // The new settings have not been tested yet.
    expect((await getEmailAccount(workspaceId))?.lastVerifiedAt).toBeNull();
    expect(await listEmailAccounts(workspaceId)).toHaveLength(1);

    await saved(workspaceId, actor, { ...without(form, "imapPassword"), smtpPassword: "new-one" });
    expect(smtpPasswordOf(await getEmailAccountCredentials(workspaceId, id))).toBe("new-one");

    const audit = await db()
      .select({ action: auditLog.action, meta: auditLog.meta })
      .from(auditLog)
      .where(and(eq(auditLog.workspaceId, workspaceId), eq(auditLog.entityId, id)));
    expect(audit.map((entry) => entry.action).sort()).toEqual([
      "channel_account.created",
      "channel_account.updated",
      "channel_account.updated",
    ]);
    expect(JSON.stringify(audit)).not.toContain("password");
  });

  it("turns reply detection off and drops the IMAP password", async () => {
    const workspaceId = await createWorkspace();
    const actor = await createUser();
    const { id } = await saved(workspaceId, actor, form);
    await saved(
      workspaceId,
      actor,
      without(form, "smtpPassword", "imapHost", "imapPort", "imapUsername", "imapPassword"),
    );
    expect((await getEmailAccount(workspaceId))?.imap).toBeNull();
    const row = await storedRow(id);
    expect(JSON.parse(decrypt("credentials", row.credentialsEncrypted))).toEqual({
      smtpPassword: SMTP_PASSWORD,
    });
  });

  it("restarts the reply sync only when the IMAP mailbox changes", async () => {
    const workspaceId = await createWorkspace();
    const actor = await createUser();
    const { id } = await saved(workspaceId, actor, form);
    const syncState = { imapUidValidity: 7, imapLastUid: 42, imapMailbox: "INBOX" };
    await db().update(channelAccount).set(syncState).where(eq(channelAccount.id, id));

    await saved(workspaceId, actor, { ...without(form, "smtpPassword", "imapPassword") });
    expect(await storedRow(id)).toMatchObject(syncState);

    await saved(workspaceId, actor, {
      ...without(form, "smtpPassword"),
      imapHost: "mail.example.org",
    });
    expect(await storedRow(id)).toMatchObject({
      imapUidValidity: null,
      imapLastUid: null,
      imapMailbox: null,
    });
  });

  it("asks for the passwords again when the stored ones cannot be decrypted", async () => {
    const workspaceId = await createWorkspace();
    const actor = await createUser();
    const { id } = await saved(workspaceId, actor, form);
    const lostKey = createKeyring(Buffer.alloc(32, 99).toString("base64"));
    await db()
      .update(channelAccount)
      .set({ credentialsEncrypted: encrypt("credentials", "{}", lostKey) })
      .where(eq(channelAccount.id, id));

    await expect(getEmailAccountCredentials(workspaceId, id)).rejects.toBeInstanceOf(
      DecryptionError,
    );
    const blank = input(without(form, "smtpPassword", "imapPassword"), { smtp: true, imap: true });
    expect(await saveEmailAccount(workspaceId, actor, blank)).toEqual({
      ok: false,
      error: "credentials_unreadable",
    });
    expect(await saveEmailAccount(workspaceId, actor, input(form))).toMatchObject({ ok: true, id });
    expect(smtpPasswordOf(await getEmailAccountCredentials(workspaceId, id))).toBe(SMTP_PASSWORD);
  });

  it("creates one account even when two first saves race", async () => {
    const workspaceId = await createWorkspace();
    const actor = await createUser();
    const results = await Promise.all([
      saveEmailAccount(workspaceId, actor, input(form)),
      saveEmailAccount(workspaceId, actor, input(form)),
    ]);
    expect(results.filter((result) => result.ok && result.created)).toHaveLength(1);
    expect(await listEmailAccounts(workspaceId)).toHaveLength(1);
  });

  it("never reads, decrypts or changes another workspace's account", async () => {
    const workspaceA = await createWorkspace("A");
    const workspaceB = await createWorkspace("B");
    const actor = await createUser();
    const { id } = await saved(workspaceA, actor, form);
    await recordTestEmail(workspaceA, actor, id);

    expect(await getEmailAccount(workspaceB)).toBeNull();
    expect(await listEmailAccounts(workspaceB)).toEqual([]);
    expect(await getEmailAccountCredentials(workspaceB, id)).toBeNull();
    expect(await markEmailAccountVerified(workspaceB, id)).toBe(false);
    expect(await lastTestEmailAt(workspaceB, id)).toBeNull();

    // Saving in B creates B's own account and leaves A's alone.
    const inB = await saved(workspaceB, actor, { ...form, fromName: "Someone Else" });
    expect(inB.id).not.toBe(id);
    expect((await getEmailAccount(workspaceA))?.fromName).toBe("Nova Lights");
  });

  it("remembers when the last test email went out", async () => {
    const workspaceId = await createWorkspace();
    const actor = await createUser();
    const { id } = await saved(workspaceId, actor, form);
    expect(await lastTestEmailAt(workspaceId, id)).toBeNull();
    await recordTestEmail(workspaceId, actor, id);
    expect(await lastTestEmailAt(workspaceId, id)).toBeInstanceOf(Date);
  });
});
