import "server-only";
import { and, asc, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { decrypt, DecryptionError, encrypt } from "@/server/crypto/encryption";
import { db } from "@/server/db/client";
import { auditLog, channelAccount, channelAccountStatus, workspace } from "@/server/db/schema";
import type {
  EmailAccountInput,
  MailServerInput,
  MailServerSettings,
} from "@/server/domain/email-account";

export type ChannelAccountStatus = (typeof channelAccountStatus.enumValues)[number];

/** A mail server as the UI may see it: never the password. */
export type MailServerView = Omit<MailServerSettings, "password">;

/** What the settings page shows. Secrets never leave the server. */
export interface EmailAccountView {
  id: string;
  label: string;
  fromName: string;
  fromEmail: string;
  smtp: MailServerView;
  /** Null when reply detection is off. */
  imap: MailServerView | null;
  dailyCap: number;
  paceMinSeconds: number;
  paceMaxSeconds: number;
  listUnsubscribeHeader: boolean;
  createdAt: Date;
  status: ChannelAccountStatus;
  /** The last successful connection test since the settings last changed. */
  lastVerifiedAt: Date | null;
}

/** One entry of an account picker, such as the campaign wizard's. */
export interface EmailAccountOption {
  id: string;
  label: string;
  fromName: string;
  fromEmail: string;
  status: ChannelAccountStatus;
}

/** Everything the sender needs, passwords decrypted. Server-side only. */
export interface EmailAccountCredentials {
  id: string;
  fromName: string;
  fromEmail: string;
  listUnsubscribeHeader: boolean;
  smtp: MailServerSettings;
  imap: (MailServerSettings & { mailbox: string | null }) | null;
}

export type SaveEmailAccountResult =
  | { ok: true; id: string; created: boolean }
  /** A blank password field needs the stored one, and it cannot be decrypted (lost key). */
  | { ok: false; error: "credentials_unreadable" }
  /** A blank password field, and no password stored to keep. */
  | { ok: false; error: "password_required" };

// The JSON inside `credentials_encrypted`.
const storedCredentialsSchema = z.object({
  smtpPassword: z.string(),
  imapPassword: z.string().optional(),
});
type StoredCredentials = z.infer<typeof storedCredentialsSchema>;

/** Throws DecryptionError when the value cannot be read with any configured key. */
function readCredentials(value: string): StoredCredentials {
  let json: unknown;
  try {
    json = JSON.parse(decrypt("credentials", value));
  } catch (error) {
    if (error instanceof DecryptionError) throw error;
    throw new DecryptionError("malformed");
  }
  const parsed = storedCredentialsSchema.safeParse(json);
  if (!parsed.success) throw new DecryptionError("malformed");
  return parsed.data;
}

const viewColumns = {
  id: channelAccount.id,
  label: channelAccount.label,
  fromName: channelAccount.fromName,
  fromEmail: channelAccount.fromEmail,
  smtpHost: channelAccount.smtpHost,
  smtpPort: channelAccount.smtpPort,
  smtpSecurity: channelAccount.smtpSecurity,
  smtpUsername: channelAccount.smtpUsername,
  imapHost: channelAccount.imapHost,
  imapPort: channelAccount.imapPort,
  imapSecurity: channelAccount.imapSecurity,
  imapUsername: channelAccount.imapUsername,
  dailyCap: channelAccount.dailyCap,
  paceMinSeconds: channelAccount.paceMinSeconds,
  paceMaxSeconds: channelAccount.paceMaxSeconds,
  listUnsubscribeHeader: channelAccount.listUnsubscribeHeader,
  createdAt: channelAccount.createdAt,
  status: channelAccount.status,
  lastVerifiedAt: channelAccount.lastVerifiedAt,
};

type ViewRow = Pick<typeof channelAccount.$inferSelect, keyof typeof viewColumns>;

// The database keeps the four IMAP settings all present or all absent.
function imapOf(row: Pick<ViewRow, "imapHost" | "imapPort" | "imapSecurity" | "imapUsername">) {
  if (
    row.imapHost === null ||
    row.imapPort === null ||
    row.imapSecurity === null ||
    row.imapUsername === null
  ) {
    return null;
  }
  return {
    host: row.imapHost,
    port: row.imapPort,
    security: row.imapSecurity,
    username: row.imapUsername,
  };
}

function toView(row: ViewRow): EmailAccountView {
  return {
    id: row.id,
    label: row.label,
    fromName: row.fromName,
    fromEmail: row.fromEmail,
    smtp: {
      host: row.smtpHost,
      port: row.smtpPort,
      security: row.smtpSecurity,
      username: row.smtpUsername,
    },
    imap: imapOf(row),
    dailyCap: row.dailyCap,
    paceMinSeconds: row.paceMinSeconds,
    paceMaxSeconds: row.paceMaxSeconds,
    listUnsubscribeHeader: row.listUnsubscribeHeader,
    createdAt: row.createdAt,
    status: row.status,
    lastVerifiedAt: row.lastVerifiedAt,
  };
}

const isEmailAccount = (workspaceId: string) =>
  and(eq(channelAccount.workspaceId, workspaceId), eq(channelAccount.type, "smtp_imap"));

/**
 * The workspace's email account: the settings page edits one account per
 * workspace for now, the oldest if there are several.
 */
export async function getEmailAccount(workspaceId: string): Promise<EmailAccountView | null> {
  const [row] = await db()
    .select(viewColumns)
    .from(channelAccount)
    .where(isEmailAccount(workspaceId))
    .orderBy(asc(channelAccount.createdAt), asc(channelAccount.id))
    .limit(1);
  return row ? toView(row) : null;
}

/** The workspace's email accounts, oldest first, for a picker. */
export async function listEmailAccounts(workspaceId: string): Promise<EmailAccountOption[]> {
  return db()
    .select({
      id: channelAccount.id,
      label: channelAccount.label,
      fromName: channelAccount.fromName,
      fromEmail: channelAccount.fromEmail,
      status: channelAccount.status,
    })
    .from(channelAccount)
    .where(isEmailAccount(workspaceId))
    .orderBy(asc(channelAccount.createdAt), asc(channelAccount.id));
}

/**
 * The account with its passwords decrypted, for the sender and the
 * connection test. Never pass the result to a client component or a log.
 * Null when the account is not in the workspace. Throws DecryptionError when
 * the stored passwords cannot be decrypted with the configured keys.
 */
export async function getEmailAccountCredentials(
  workspaceId: string,
  accountId: string,
): Promise<EmailAccountCredentials | null> {
  const [row] = await db()
    .select({
      ...viewColumns,
      imapMailbox: channelAccount.imapMailbox,
      credentialsEncrypted: channelAccount.credentialsEncrypted,
    })
    .from(channelAccount)
    .where(and(isEmailAccount(workspaceId), eq(channelAccount.id, accountId)));
  if (!row) return null;
  const credentials = readCredentials(row.credentialsEncrypted);
  const imap = imapOf(row);
  if (imap !== null && credentials.imapPassword === undefined) {
    throw new DecryptionError("malformed");
  }
  return {
    id: row.id,
    fromName: row.fromName,
    fromEmail: row.fromEmail,
    listUnsubscribeHeader: row.listUnsubscribeHeader,
    smtp: {
      host: row.smtpHost,
      port: row.smtpPort,
      security: row.smtpSecurity,
      username: row.smtpUsername,
      password: credentials.smtpPassword,
    },
    imap:
      imap === null
        ? null
        : { ...imap, password: credentials.imapPassword ?? "", mailbox: row.imapMailbox },
  };
}

const sameImapServer = (a: MailServerView | null, b: MailServerInput | null) =>
  a !== null &&
  b !== null &&
  a.host.toLowerCase() === b.host.toLowerCase() &&
  a.port === b.port &&
  a.username === b.username;

/**
 * Creates the workspace's email account, or updates the one it has.
 * Passwords are encrypted before they reach the database; a missing password
 * keeps the stored one. Saving clears `last_verified_at`, because the new
 * settings have not been tested yet.
 */
export async function saveEmailAccount(
  workspaceId: string,
  actorUserId: string,
  input: EmailAccountInput,
): Promise<SaveEmailAccountResult> {
  return db().transaction(async (tx) => {
    // Serializes saves per workspace, so two first saves cannot create two
    // accounts. NO KEY UPDATE leaves inserts that reference the workspace alone.
    await tx
      .select({ id: workspace.id })
      .from(workspace)
      .where(eq(workspace.id, workspaceId))
      .for("no key update");
    const [existing] = await tx
      .select({ ...viewColumns, credentialsEncrypted: channelAccount.credentialsEncrypted })
      .from(channelAccount)
      .where(isEmailAccount(workspaceId))
      .orderBy(asc(channelAccount.createdAt), asc(channelAccount.id))
      .limit(1);

    let stored: StoredCredentials | null = null;
    const needsStored =
      input.smtp.password === undefined ||
      (input.imap !== null && input.imap.password === undefined);
    if (needsStored) {
      if (!existing) return { ok: false, error: "password_required" };
      try {
        stored = readCredentials(existing.credentialsEncrypted);
      } catch (error) {
        if (error instanceof DecryptionError) return { ok: false, error: "credentials_unreadable" };
        throw error;
      }
    }
    const smtpPassword = input.smtp.password ?? stored?.smtpPassword;
    const imapPassword = input.imap ? (input.imap.password ?? stored?.imapPassword) : undefined;
    if (smtpPassword === undefined || (input.imap !== null && imapPassword === undefined)) {
      return { ok: false, error: "password_required" };
    }

    const credentials: StoredCredentials = { smtpPassword };
    if (imapPassword !== undefined) credentials.imapPassword = imapPassword;
    const values = {
      // Named after its address until accounts get names of their own.
      label: input.fromEmail,
      fromName: input.fromName,
      fromEmail: input.fromEmail,
      smtpHost: input.smtp.host,
      smtpPort: input.smtp.port,
      smtpSecurity: input.smtp.security,
      smtpUsername: input.smtp.username,
      imapHost: input.imap?.host ?? null,
      imapPort: input.imap?.port ?? null,
      imapSecurity: input.imap?.security ?? null,
      imapUsername: input.imap?.username ?? null,
      credentialsEncrypted: encrypt("credentials", JSON.stringify(credentials)),
      dailyCap: input.dailyCap,
      paceMinSeconds: input.paceMinSeconds,
      paceMaxSeconds: input.paceMaxSeconds,
      lastVerifiedAt: null,
      // New settings get a fresh chance: sending resumes if it was paused.
      status: "active" as const,
      lastError: null,
    };

    let id: string;
    if (existing) {
      id = existing.id;
      // Reply detection's sync position belongs to one mailbox; another
      // server or login starts over.
      const keepSync = sameImapServer(imapOf(existing), input.imap);
      await tx
        .update(channelAccount)
        .set({
          ...values,
          ...(keepSync
            ? {}
            : {
                imapUidValidity: null,
                imapLastUid: null,
                imapLastSyncedAt: null,
                imapMailbox: null,
              }),
        })
        .where(and(eq(channelAccount.workspaceId, workspaceId), eq(channelAccount.id, id)));
    } else {
      const [created] = await tx
        .insert(channelAccount)
        .values({ workspaceId, ...values })
        .returning({ id: channelAccount.id });
      if (!created) throw new Error("insert returned no row");
      id = created.id;
    }

    await tx.insert(auditLog).values({
      workspaceId,
      actorKind: "user",
      actorUserId,
      action: existing ? "channel_account.updated" : "channel_account.created",
      entity: "channel_account",
      entityId: id,
    });
    return { ok: true, id, created: !existing };
  });
}

/** Records a successful connection test. False when the account is not in the workspace. */
export async function markEmailAccountVerified(
  workspaceId: string,
  accountId: string,
  at: Date = new Date(),
): Promise<boolean> {
  const updated = await db()
    .update(channelAccount)
    .set({ lastVerifiedAt: at, status: "active", lastError: null })
    .where(and(isEmailAccount(workspaceId), eq(channelAccount.id, accountId)))
    .returning({ id: channelAccount.id });
  return updated.length > 0;
}

const TEST_EMAIL_ACTION = "channel_account.test_email_sent";

export async function recordTestEmail(
  workspaceId: string,
  actorUserId: string,
  accountId: string,
): Promise<void> {
  await db().insert(auditLog).values({
    workspaceId,
    actorKind: "user",
    actorUserId,
    action: TEST_EMAIL_ACTION,
    entity: "channel_account",
    entityId: accountId,
  });
}

export async function lastTestEmailAt(
  workspaceId: string,
  accountId: string,
): Promise<Date | null> {
  const [row] = await db()
    .select({ createdAt: auditLog.createdAt })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.workspaceId, workspaceId),
        eq(auditLog.action, TEST_EMAIL_ACTION),
        eq(auditLog.entityId, accountId),
      ),
    )
    .orderBy(desc(auditLog.createdAt))
    .limit(1);
  return row?.createdAt ?? null;
}
