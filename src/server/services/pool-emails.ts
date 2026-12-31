import "server-only";
import { createTranslator } from "use-intl/core";
import { defaultLocale } from "@/i18n/config";
import messages from "@/i18n/messages/en.json";
import { env } from "@/lib/env";
import { oneClickHeaders, type ListUnsubscribeHeaders } from "@/server/domain/unsubscribe";
import { sendSystemEmail } from "./system-mail";

export interface Person {
  address: string;
  name: string;
}

export type PoolEmail =
  | { kind: "reported" | "decidedTakenOut" | "decidedKept" | "back" | "mayReturn"; track: string }
  | { kind: "takenOut"; track: string; reason: string }
  | { kind: "blocked"; reason: string }
  | { kind: "messageDeleted"; reason: string }
  | { kind: "messageReported" | "messageGone" | "messageStays" | "newMessageReport" }
  | { kind: "newReport"; track: string };

/**
 * Where somebody answers a decision. The pool needs SUPPORT_EMAIL (env.ts); the
 * form in the app, for artists only, is left for a decision after it closed.
 */
export const poolContact = (): string =>
  env().SUPPORT_EMAIL ?? new URL("/help/report", env().APP_URL).toString();

/** Plain text, like every email of the instance. Never says who reported. */
export function composePoolEmail(
  email: PoolEmail,
  name: string,
  places: { contact: string; adminUrl: string },
): { subject: string; body: string } {
  const t = createTranslator({ locale: defaultLocale, messages, namespace: "poolEmails" });
  // A title is the artist's own words: a line break in it must not make a header or a new line.
  const track = "track" in email ? email.track.replace(/\s+/g, " ").trim() : "";
  const values = { name, track, ...places, reason: "reason" in email ? email.reason : "" };
  return { subject: t(`${email.kind}.subject`, values), body: t(`${email.kind}.body`, values) };
}

/** Where the daily email is turned off without signing in. The key is the only thing in it. */
export const inboxEmailOffPath = (offKey: string): string => `/pool-email/${offKey}`;

/** How much waits in the inbox: numbers, and no word or name from it. */
export function composeInboxEmail(email: {
  name: string;
  messages: number;
  notifications: number;
  offKey: string;
  appUrl: string;
}): { subject: string; body: string; headers?: ListUnsubscribeHeaders } {
  const t = createTranslator({ locale: defaultLocale, messages, namespace: "poolEmails.inbox" });
  const address = (path: string) => new URL(path, email.appUrl).toString();
  const off = inboxEmailOffPath(email.offKey);
  const headers = oneClickHeaders(address(`${off}/one-click`));
  return {
    subject: t("subject", { count: email.messages }),
    body: [
      t("greeting", { name: email.name }),
      "",
      t("messages", { count: email.messages }),
      ...(email.notifications > 0 ? [t("notifications", { count: email.notifications })] : []),
      "",
      t("read", { url: address("/pool/inbox") }),
      "",
      t("off", { url: address(off) }),
    ].join("\n"),
    ...(headers ? { headers } : {}),
  };
}

/** Best effort, after the response: every decision is also in the app. Never throws. */
export async function sendPoolEmails(people: readonly Person[], email: PoolEmail): Promise<void> {
  const places = {
    contact: poolContact(),
    adminUrl: new URL("/admin/pool", env().APP_URL).toString(),
  };
  for (const person of people) {
    await sendSystemEmail(person, composePoolEmail(email, person.name, places), "pool");
  }
}
