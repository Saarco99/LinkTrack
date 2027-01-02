"use server";

import { refresh } from "next/cache";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { fieldErrorsOf, type FieldErrors } from "@/lib/form";
import { JOIN_COOKIE, JOIN_KEPT_SECONDS } from "@/lib/join-link";
import { answersPlainPost } from "@/lib/plain-post";
import { findInvited } from "@/server/auth/session";
import { isListenTokenFormat } from "@/server/crypto/tokens";
import {
  listenerProfileInputSchema,
  type ListenerProfileInput,
} from "@/server/domain/listener-profile";
import { agreeToPromise } from "@/server/services/pool-sound";
import { joinPrivatePool } from "@/server/services/private-pools";

const WAYS = { "sign-in": "/sign-in", "sign-up": "/sign-up/listener?invited=1" } as const;

export type JoinState =
  | { status: "idle" }
  /** Where the form goes, as a new document. */
  | { status: "leave"; to: `/${string}` }
  /** The link lets them in no more, whatever the reason. */
  | { status: "refused" }
  | { status: "error"; values: { publicName: string; role: string }; fieldErrors: FieldErrors };

/**
 * The way out of an invitation. Next.js follows a redirect inside the page,
 * whose strict CSP would then stay for the whole app, so the form opens the
 * address itself. While the page's scripts are not there, the browser sends
 * the form, and a redirect is a new document.
 */
async function leaveTo(to: `/${string}`): Promise<JoinState> {
  if (answersPlainPost(await headers())) redirect(to);
  return { status: "leave", to };
}

/** The browser keeps the invitation until somebody is signed in (lib/join-link.ts). */
async function keepAndLeave(token: string, way: keyof typeof WAYS): Promise<JoinState> {
  if (isListenTokenFormat(token)) {
    const [jar, sent] = await Promise.all([cookies(), headers()]);
    jar.set(JOIN_COOKIE.name, token, {
      path: JOIN_COOKIE.path,
      httpOnly: true,
      maxAge: JOIN_KEPT_SECONDS,
      sameSite: "lax",
      secure: sent.get("x-forwarded-proto") === "https",
    });
  }
  return leaveTo(WAYS[way]);
}

/** "Join" or "I have an account", from somebody who is not signed in. */
export async function keepInvitationAction(
  token: string,
  _previous: JoinState,
  formData: FormData,
): Promise<JoinState> {
  return keepAndLeave(token, formData.get("way") === "sign-in" ? "sign-in" : "sign-up");
}

/** Uses the invitation up. The button under the promise is the yes to it. */
export async function joinAction(
  token: string,
  _previous: JoinState,
  formData: FormData,
): Promise<JoinState> {
  const visitor = await findInvited();
  // Signed out in the meantime, in another window.
  if (!visitor) return keepAndLeave(token, "sign-in");
  const { user, profile } = visitor;
  let newListener: ListenerProfileInput | null = null;
  if (!profile) {
    const text = (name: string) => {
      const sent = formData.get(name);
      return typeof sent === "string" ? sent : "";
    };
    const values = { publicName: text("publicName"), role: text("role") };
    const parsed = listenerProfileInputSchema.safeParse({ ...values, genres: [] });
    if (!parsed.success) {
      return { status: "error", values, fieldErrors: fieldErrorsOf(parsed.error) };
    }
    newListener = parsed.data;
  }
  const joined = await joinPrivatePool({ userId: user.id, token, newListener });
  if (!joined.ok) {
    // Something about the account changed: the page says what when it is read again.
    if (joined.code === "not_there") refresh();
    return { status: "refused" };
  }
  await agreeToPromise(user.id);
  return leaveTo(`/pool/private/${joined.poolId}?joined=1`);
}
