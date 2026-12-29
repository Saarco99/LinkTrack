import "server-only";
import { createTranslator } from "use-intl/core";
import { defaultLocale } from "@/i18n/config";
import messages from "@/i18n/messages/en.json";
import { env } from "@/lib/env";
import { sendSystemEmail } from "./system-mail";

export interface Person {
  address: string;
  name: string;
}

export type PoolEmail =
  | { kind: "reported" | "decidedTakenOut" | "decidedKept" | "back" | "mayReturn"; track: string }
  | { kind: "takenOut"; track: string; reason: string }
  | { kind: "blocked"; reason: string }
  | { kind: "commentDeleted"; track: string; reason: string }
  | { kind: "commentReported" | "commentGone" | "commentStays" | "newCommentReport"; track: string }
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
