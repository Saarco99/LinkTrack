"use server";

import { refresh } from "next/cache";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { fieldErrorsOf, type FieldErrors } from "@/lib/form";
import { JOIN_COOKIE, JOIN_KEPT_SECONDS } from "@/lib/join-link";
import { findInvited } from "@/server/auth/session";
import { isListenTokenFormat } from "@/server/crypto/tokens";
import { listenerProfileInputSchema } from "@/server/domain/listener-profile";
import { saveListenerProfile } from "@/server/services/listeners";
import { agreeToPromise } from "@/server/services/pool-sound";
import { joinPrivatePool, readInvitation } from "@/server/services/private-pools";

const WAYS = { "sign-in": "/sign-in", "sign-up": "/sign-up/listener?invited=1" } as const;

/** The browser keeps the invitation until somebody is signed in (lib/join-link.ts). */
async function keepAndGo(token: string, way: keyof typeof WAYS): Promise<never> {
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
  redirect(WAYS[way]);
}

/** "Join" or "I have an account", from somebody who is not signed in. */
export async function keepInvitationAction(token: string, formData: FormData): Promise<void> {
  await keepAndGo(token, formData.get("way") === "sign-in" ? "sign-in" : "sign-up");
}

export type JoinState =
  | { status: "idle" }
  | { status: "error"; values: { publicName: string; role: string }; fieldErrors: FieldErrors };

/** Uses the invitation up. The button under the promise is the yes to it. */
export async function joinAction(
  token: string,
  _previous: JoinState,
  formData: FormData,
): Promise<JoinState> {
  const visitor = await findInvited();
  // Signed out in the meantime, in another window.
  if (!visitor) return keepAndGo(token, "sign-in");
  const { user, profile, inPrivatePools } = visitor;
  // The page says what is wrong with the account or the link when it is read again.
  const readAgain = (): JoinState => {
    refresh();
    return { status: "idle" };
  };
  if (!inPrivatePools || !(await readInvitation(token))) return readAgain();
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
    await saveListenerProfile(user.id, parsed.data);
  }
  const joined = await joinPrivatePool({ userId: user.id, token });
  if (!joined.ok) return readAgain();
  await agreeToPromise(user.id);
  redirect(`/pool/private/${joined.poolId}?joined=1`);
}
