import "server-only";
import { and, eq, inArray, isNotNull, ne, sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { db } from "@/server/db/client";
import { channelAccount, user, workspaceMember } from "@/server/db/schema";
import { PROVIDER_PRESETS } from "@/server/domain/email-providers";

/** Mail companies where "name+anything@" reaches the same mailbox as "name@". */
const PLUS_TAG_DOMAINS = [
  "outlook.com",
  "hotmail.com",
  "live.com",
  "icloud.com",
  "me.com",
  "mac.com",
  "proton.me",
  "protonmail.com",
  "pm.me",
  "fastmail.com",
];

const partsOf = (email: SQLWrapper) => {
  const address = sql`lower(${email})`;
  return {
    address,
    name: sql`split_part(split_part(${address}, '@', 1), '+', 1)`,
    domain: sql`split_part(${address}, '@', 2)`,
  };
};

/**
 * One spelling for every address that reaches the same mailbox. Gmail also
 * ignores dots. Other companies may treat each spelling as another person, so
 * their addresses are only compared in lower case.
 */
function mailboxOf(email: SQLWrapper): SQL<string> {
  const { address, name, domain } = partsOf(email);
  return sql<string>`case
    when ${domain} in ('gmail.com', 'googlemail.com') then replace(${name}, '.', '') || '@gmail.com'
    when ${inArray(domain, PLUS_TAG_DOMAINS)} then ${name} || '@' || ${domain}
    else ${address} end`;
}

/**
 * The same for counting votes: drops everything after a "+" on every domain.
 * Nobody loses anything when two people look like one here, and an own domain
 * would otherwise give somebody as many voters as they like.
 */
export function voterMailboxOf(email: SQLWrapper): SQL<string> {
  const { name, domain } = partsOf(email);
  return sql<string>`case
    when ${domain} in ('gmail.com', 'googlemail.com') then replace(${name}, '.', '') || '@gmail.com'
    else ${name} || '@' || ${domain} end`;
}

/**
 * The mail server and mailbox an email account sends from. "Connect Gmail" has
 * no SMTP settings, but Google confirmed its address, so it counts as the same
 * mailbox an app password opens on Gmail's own server.
 */
const sendingMailbox = sql<string>`case
  when ${channelAccount.type} = 'gmail_api'
    then ${PROVIDER_PRESETS.gmail.smtp.host} || ' ' || ${mailboxOf(channelAccount.fromEmail)}
  else lower(${channelAccount.smtpHost}) || ' ' || ${mailboxOf(channelAccount.smtpUsername)} end`;

/**
 * Workspaces whose owner proved the same mailbox as this one's owner: the one
 * they sign in with, or the one they send from. Only proven mailboxes count,
 * or somebody could use up another artist's storage by typing their address. A
 * sending mailbox is compared together with its mail server for the same
 * reason: anyone can run a server that accepts any name.
 */
export async function workspacesWithSameMailbox(workspaceId: string): Promise<string[]> {
  const mailboxes = db()
    .$with("mailboxes")
    .as(
      db()
        .select({
          workspaceId: workspaceMember.workspaceId,
          mailbox: sql<string>`'sign-in ' || ${mailboxOf(user.email)}`.as("mailbox"),
        })
        .from(workspaceMember)
        .innerJoin(user, eq(user.id, workspaceMember.userId))
        .where(and(eq(workspaceMember.role, "owner"), eq(user.emailVerified, true)))
        .unionAll(
          db()
            .select({
              workspaceId: channelAccount.workspaceId,
              mailbox: sendingMailbox.as("mailbox"),
            })
            .from(channelAccount)
            .where(isNotNull(channelAccount.lastVerifiedAt)),
        ),
    );
  const rows = await db()
    .with(mailboxes)
    .selectDistinct({ workspaceId: mailboxes.workspaceId })
    .from(mailboxes)
    .where(
      and(
        ne(mailboxes.workspaceId, workspaceId),
        inArray(
          mailboxes.mailbox,
          db()
            .select({ mailbox: mailboxes.mailbox })
            .from(mailboxes)
            .where(eq(mailboxes.workspaceId, workspaceId)),
        ),
      ),
    );
  return rows.map((row) => row.workspaceId);
}

export interface SameMailboxAccount {
  userId: string;
  email: string;
}

/** The people behind those workspaces, for the admin area. */
export async function accountsWithSameMailbox(workspaceId: string): Promise<SameMailboxAccount[]> {
  const others = await workspacesWithSameMailbox(workspaceId);
  if (others.length === 0) return [];
  return db()
    .select({ userId: user.id, email: user.email })
    .from(workspaceMember)
    .innerJoin(user, eq(user.id, workspaceMember.userId))
    .where(and(eq(workspaceMember.role, "owner"), inArray(workspaceMember.workspaceId, others)))
    .orderBy(user.createdAt);
}
