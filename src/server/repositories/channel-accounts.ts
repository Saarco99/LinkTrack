import "server-only";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { decrypt, DecryptionError, encrypt } from "@/server/crypto/encryption";
import { db } from "@/server/db/client";
import { auditLog, channelAccount, channelAccountStatus, workspace } from "@/server/db/schema";
import type {
  EmailAccountInput,
  MailServerInput,
  MailServerSettings,
} from "@/server/domain/email-account";
import { PROVIDER_PRESETS } from "@/server/domain/email-providers";
import type { Executor } from "./messages";

export type ChannelAccountStatus = (typeof channelAccountStatus.enumValues)[number];

/** How the account sends: an app password (SMTP), or "Connect Gmail" (the Gmail API). */
export type EmailSendMethod = "smtp" | "gmail";

/** `last_error` after "Disconnect": the Gmail account waits to be connected again. */
export const GMAIL_DISCONNECTED = "gmail_disconnected";

/** A mail server as the UI may see it: never the password. */
export type MailServerView = Omit<MailServerSettings, "password">;

/** What the settings page shows. Secrets never leave the server. */
export interface EmailAccountView {
  id: string;
  method: EmailSendMethod;
  label: string;
  fromName: string;
  fromEmail: string;
  /** Null for a connected Gmail, which sends without SMTP. */
  smtp: MailServerView | null;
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
  /** Why sending stopped, as a failure code; null while all is well. */
  lastError: string | null;
}

/** One entry of an account picker, such as the campaign wizard's. */
export interface EmailAccountOption {
  id: string;
  label: string;
  fromName: string;
  fromEmail: string;
  status: ChannelAccountStatus;
}

interface CredentialsBase {
  id: string;
  fromName: string;
  fromEmail: string;
  listUnsubscribeHeader: boolean;
  imap: (MailServerSettings & { mailbox: string | null }) | null;
}

/** Everything the sender needs, passwords and tokens decrypted. Server-side only. */
export type EmailAccountCredentials =
  | (CredentialsBase & { method: "smtp"; smtp: MailServerSettings })
  | (CredentialsBase & {
      method: "gmail";
      /** Null once disconnected. */
      gmail: { refreshToken: string | null };
    });

export type SaveEmailAccountResult =
  | {
      ok: true;
      id: string;
      created: boolean;
      /**
       * The Gmail grant this save replaced, for the caller to revoke at
       * Google. Server-side only: never return it to the browser.
       */
      replacedGmailToken?: string;
    }
  /** A blank password field needs the stored one, and it cannot be decrypted (lost key). */
  | { ok: false; error: "credentials_unreadable" }
  /** A blank password field, and no password stored to keep. */
  | { ok: false; error: "password_required" };

// The JSON inside `credentials_encrypted`: SMTP passwords, or the Gmail
// refresh token (absent once disconnected). `pnpm keys:rotate` re-encrypts the
// whole value, so both kinds are covered.
const smtpCredentialsSchema = z.object({
  smtpPassword: z.string(),
  imapPassword: z.string().optional(),
});
const gmailCredentialsSchema = z.object({
  gmailRefreshToken: z.string().optional(),
  imapPassword: z.string().optional(),
});
type SmtpStoredCredentials = z.infer<typeof smtpCredentialsSchema>;
type GmailStoredCredentials = z.infer<typeof gmailCredentialsSchema>;
type StoredCredentials = SmtpStoredCredentials | GmailStoredCredentials;
type AccountType = (typeof channelAccount.$inferSelect)["type"];

function decryptJson(value: string): unknown {
  try {
    return JSON.parse(decrypt("credentials", value));
  } catch (error) {
    if (error instanceof DecryptionError) throw error;
    throw new DecryptionError("malformed");
  }
}

/** Throws DecryptionError when the value cannot be read with any configured key. */
function readCredentials(value: string): SmtpStoredCredentials {
  const parsed = smtpCredentialsSchema.safeParse(decryptJson(value));
  if (!parsed.success) throw new DecryptionError("malformed");
  return parsed.data;
}

/** The same for a Gmail account's refresh token and reply password. */
function readGmailCredentials(value: string): GmailStoredCredentials {
  const parsed = gmailCredentialsSchema.safeParse(decryptJson(value));
  if (!parsed.success) throw new DecryptionError("malformed");
  return parsed.data;
}

function readStored(type: AccountType, value: string): StoredCredentials {
  return type === "gmail_api" ? readGmailCredentials(value) : readCredentials(value);
}

const methodOf = (type: AccountType): EmailSendMethod => (type === "gmail_api" ? "gmail" : "smtp");

const viewColumns = {
  id: channelAccount.id,
  type: channelAccount.type,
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
  lastError: channelAccount.lastError,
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

// The database keeps the four SMTP settings present for `smtp_imap`.
function smtpOf(row: Pick<ViewRow, "smtpHost" | "smtpPort" | "smtpSecurity" | "smtpUsername">) {
  if (
    row.smtpHost === null ||
    row.smtpPort === null ||
    row.smtpSecurity === null ||
    row.smtpUsername === null
  ) {
    return null;
  }
  return {
    host: row.smtpHost,
    port: row.smtpPort,
    security: row.smtpSecurity,
    username: row.smtpUsername,
  };
}

function toView(row: ViewRow): EmailAccountView {
  return {
    id: row.id,
    method: methodOf(row.type),
    label: row.label,
    fromName: row.fromName,
    fromEmail: row.fromEmail,
    smtp: row.type === "gmail_api" ? null : smtpOf(row),
    imap: imapOf(row),
    dailyCap: row.dailyCap,
    paceMinSeconds: row.paceMinSeconds,
    paceMaxSeconds: row.paceMaxSeconds,
    listUnsubscribeHeader: row.listUnsubscribeHeader,
    createdAt: row.createdAt,
    status: row.status,
    lastVerifiedAt: row.lastVerifiedAt,
    lastError: row.lastError,
  };
}

/** Both kinds of email account: they send the same campaigns. */
export const EMAIL_ACCOUNT_TYPES = ["smtp_imap", "gmail_api"] as const satisfies AccountType[];

const isEmailAccount = (workspaceId: string) =>
  and(
    eq(channelAccount.workspaceId, workspaceId),
    inArray(channelAccount.type, EMAIL_ACCOUNT_TYPES),
  );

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
  const credentials = readStored(row.type, row.credentialsEncrypted);
  const imap = imapOf(row);
  if (imap !== null && credentials.imapPassword === undefined) {
    throw new DecryptionError("malformed");
  }
  const base = {
    id: row.id,
    fromName: row.fromName,
    fromEmail: row.fromEmail,
    listUnsubscribeHeader: row.listUnsubscribeHeader,
    imap:
      imap === null
        ? null
        : { ...imap, password: credentials.imapPassword ?? "", mailbox: row.imapMailbox },
  };
  if (row.type === "gmail_api") {
    const refreshToken = "gmailRefreshToken" in credentials ? credentials.gmailRefreshToken : null;
    return { ...base, method: "gmail", gmail: { refreshToken: refreshToken ?? null } };
  }
  const smtp = smtpOf(row);
  if (smtp === null || !("smtpPassword" in credentials)) throw new DecryptionError("malformed");
  return { ...base, method: "smtp", smtp: { ...smtp, password: credentials.smtpPassword } };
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
    const wasGmail = existing?.type === "gmail_api";
    const needsStored =
      wasGmail ||
      input.smtp.password === undefined ||
      (input.imap !== null && input.imap.password === undefined);
    if (needsStored && existing) {
      try {
        stored = readStored(existing.type, existing.credentialsEncrypted);
      } catch (error) {
        if (!(error instanceof DecryptionError)) throw error;
        // A Gmail grant that cannot be read has nothing to revoke; new
        // passwords replace it.
        if (!wasGmail || input.smtp.password === undefined) {
          return { ok: false, error: "credentials_unreadable" };
        }
      }
    }
    if (needsStored && !existing) return { ok: false, error: "password_required" };
    const storedSmtpPassword = stored && "smtpPassword" in stored ? stored.smtpPassword : undefined;
    const replacedGmailToken =
      stored && "gmailRefreshToken" in stored ? stored.gmailRefreshToken : undefined;
    const smtpPassword = input.smtp.password ?? storedSmtpPassword;
    const imapPassword = input.imap ? (input.imap.password ?? stored?.imapPassword) : undefined;
    if (smtpPassword === undefined || (input.imap !== null && imapPassword === undefined)) {
      return { ok: false, error: "password_required" };
    }

    const credentials: StoredCredentials = { smtpPassword };
    if (imapPassword !== undefined) credentials.imapPassword = imapPassword;
    const values = {
      type: "smtp_imap" as const,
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
    return {
      ok: true,
      id,
      created: !existing,
      ...(replacedGmailToken ? { replacedGmailToken } : {}),
    };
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

export interface GmailConnection {
  fromName: string;
  /** The confirmed address Google returned for the grant. */
  fromEmail: string;
  refreshToken: string;
}

const GMAIL_IMAP = PROVIDER_PRESETS.gmail.imap;

const noSmtp = {
  smtpHost: null,
  smtpPort: null,
  smtpSecurity: null,
  smtpUsername: null,
};

const noImap = {
  imapHost: null,
  imapPort: null,
  imapSecurity: null,
  imapUsername: null,
  imapUidValidity: null,
  imapLastUid: null,
  imapLastSyncedAt: null,
  imapMailbox: null,
};

/**
 * Stores a Gmail grant from "Connect Gmail" as the workspace's email account:
 * a new account, or the existing one switched over, so campaigns and history
 * stay attached to it. The refresh token is encrypted before it reaches the
 * database. A reply password for the same Gmail address is kept; anything
 * else about the old account's mail servers is dropped.
 */
export async function saveGmailAccount(
  workspaceId: string,
  actorUserId: string,
  connection: GmailConnection,
  now: Date = new Date(),
): Promise<SaveEmailAccountResult> {
  return db().transaction(async (tx) => {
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
    if (existing) {
      try {
        stored = readStored(existing.type, existing.credentialsEncrypted);
      } catch (error) {
        // Unreadable old secrets are simply replaced by the new grant.
        if (!(error instanceof DecryptionError)) throw error;
      }
    }
    const oldImap = existing ? imapOf(existing) : null;
    const keepImap =
      existing?.type === "gmail_api" &&
      oldImap !== null &&
      oldImap.host === GMAIL_IMAP.host &&
      oldImap.username.toLowerCase() === connection.fromEmail.toLowerCase() &&
      stored?.imapPassword !== undefined;
    const credentials: GmailStoredCredentials = { gmailRefreshToken: connection.refreshToken };
    if (keepImap && stored?.imapPassword !== undefined) {
      credentials.imapPassword = stored.imapPassword;
    }
    const oldToken = stored && "gmailRefreshToken" in stored ? stored.gmailRefreshToken : undefined;
    const values = {
      type: "gmail_api" as const,
      label: connection.fromEmail,
      fromName: connection.fromName,
      fromEmail: connection.fromEmail,
      ...noSmtp,
      ...(keepImap ? {} : noImap),
      credentialsEncrypted: encrypt("credentials", JSON.stringify(credentials)),
      // Google just issued the grant: the connection is proven.
      lastVerifiedAt: now,
      status: "active" as const,
      lastError: null,
    };

    let id: string;
    if (existing) {
      id = existing.id;
      await tx
        .update(channelAccount)
        .set(values)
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
      action: "channel_account.gmail_connected",
      entity: "channel_account",
      entityId: id,
    });
    return {
      ok: true,
      id,
      created: !existing,
      ...(oldToken && oldToken !== connection.refreshToken ? { replacedGmailToken: oldToken } : {}),
    };
  });
}

export type DisconnectGmailResult =
  { ok: true; refreshToken: string | null } | { ok: false; error: "no_gmail" };

/**
 * "Disconnect": deletes the stored grant and reply password at once, and
 * holds sending until Gmail is connected again or another way is set up. The
 * account row stays, because sent messages and campaigns refer to it. Returns
 * the refresh token so the caller can revoke it at Google.
 */
export async function disconnectGmailAccount(
  workspaceId: string,
  actorUserId: string,
): Promise<DisconnectGmailResult> {
  return db().transaction(async (tx) => {
    const [row] = await tx
      .select({ id: channelAccount.id, credentialsEncrypted: channelAccount.credentialsEncrypted })
      .from(channelAccount)
      .where(and(eq(channelAccount.workspaceId, workspaceId), eq(channelAccount.type, "gmail_api")))
      .orderBy(asc(channelAccount.createdAt), asc(channelAccount.id))
      .limit(1)
      .for("update");
    if (!row) return { ok: false, error: "no_gmail" };
    let refreshToken: string | null = null;
    try {
      refreshToken = readGmailCredentials(row.credentialsEncrypted).gmailRefreshToken ?? null;
    } catch (error) {
      if (!(error instanceof DecryptionError)) throw error;
    }
    await tx
      .update(channelAccount)
      .set({
        ...noImap,
        credentialsEncrypted: encrypt("credentials", JSON.stringify({})),
        status: "paused",
        lastError: GMAIL_DISCONNECTED,
        lastVerifiedAt: null,
      })
      .where(and(eq(channelAccount.workspaceId, workspaceId), eq(channelAccount.id, row.id)));
    await tx.insert(auditLog).values({
      workspaceId,
      actorKind: "user",
      actorUserId,
      action: "channel_account.gmail_disconnected",
      entity: "channel_account",
      entityId: row.id,
    });
    return { ok: true, refreshToken };
  });
}

export type GmailReplyPasswordResult =
  { ok: true } | { ok: false; error: "no_gmail" | "credentials_unreadable" };

/**
 * Turns reply detection on for a connected Gmail with an app password
 * (IMAP, imap.gmail.com), or off with null. `gmail.send` cannot read mail, and
 * LinkTrack never asks Google for a read scope.
 */
export async function saveGmailReplyPassword(
  workspaceId: string,
  actorUserId: string,
  appPassword: string | null,
): Promise<GmailReplyPasswordResult> {
  return db().transaction(async (tx) => {
    const [row] = await tx
      .select({
        id: channelAccount.id,
        fromEmail: channelAccount.fromEmail,
        credentialsEncrypted: channelAccount.credentialsEncrypted,
      })
      .from(channelAccount)
      .where(and(eq(channelAccount.workspaceId, workspaceId), eq(channelAccount.type, "gmail_api")))
      .orderBy(asc(channelAccount.createdAt), asc(channelAccount.id))
      .limit(1)
      .for("update");
    if (!row) return { ok: false, error: "no_gmail" };
    let stored: GmailStoredCredentials;
    try {
      stored = readGmailCredentials(row.credentialsEncrypted);
    } catch (error) {
      if (error instanceof DecryptionError) return { ok: false, error: "credentials_unreadable" };
      throw error;
    }
    if (stored.gmailRefreshToken === undefined) return { ok: false, error: "no_gmail" };
    const credentials: GmailStoredCredentials = { gmailRefreshToken: stored.gmailRefreshToken };
    if (appPassword !== null) credentials.imapPassword = appPassword;
    await tx
      .update(channelAccount)
      .set({
        // A new password may belong to another mailbox state: sync starts over.
        ...noImap,
        ...(appPassword === null
          ? {}
          : {
              imapHost: GMAIL_IMAP.host,
              imapPort: GMAIL_IMAP.port,
              imapSecurity: GMAIL_IMAP.security,
              imapUsername: row.fromEmail,
            }),
        credentialsEncrypted: encrypt("credentials", JSON.stringify(credentials)),
      })
      .where(and(eq(channelAccount.workspaceId, workspaceId), eq(channelAccount.id, row.id)));
    await tx.insert(auditLog).values({
      workspaceId,
      actorKind: "user",
      actorUserId,
      action: appPassword === null ? "channel_account.replies_off" : "channel_account.replies_on",
      entity: "channel_account",
      entityId: row.id,
    });
    return { ok: true };
  });
}

/** The account connected first; null while the workspace has none. */
export async function firstAccountId(
  executor: Executor,
  workspaceId: string,
): Promise<string | null> {
  const [row] = await executor
    .select({ id: channelAccount.id })
    .from(channelAccount)
    .where(eq(channelAccount.workspaceId, workspaceId))
    .orderBy(asc(channelAccount.createdAt), asc(channelAccount.id))
    .limit(1);
  return row?.id ?? null;
}
