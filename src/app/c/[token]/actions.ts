"use server";

import { refresh } from "next/cache";
import { headers } from "next/headers";
import type { WillPlayState } from "@/components/listen/will-play";
import { WILL_PLAY_ANSWERS, type WillPlay } from "@/server/domain/listening/feedback";
import { submitCatalogAnswer } from "@/server/services/catalog-page";

function isWillPlay(value: FormDataEntryValue | null): value is WillPlay {
  return typeof value === "string" && (WILL_PLAY_ANSWERS as readonly string[]).includes(value);
}

/**
 * "Will you play it?" for one catalog track. No login: the token is the
 * credential, and the bound token comes back from the browser, so it is
 * checked like any input.
 */
export async function submitCatalogAnswerAction(
  token: string,
  previous: WillPlayState,
  formData: FormData,
): Promise<WillPlayState> {
  const answer = formData.get("willPlay");
  if (typeof token !== "string" || !isWillPlay(answer)) {
    return { status: "error", answer: previous.answer, error: "unavailable" };
  }
  const sid = formData.get("sid");
  const result = await submitCatalogAnswer({
    token,
    trackId: formData.get("trackId"),
    willPlay: answer,
    signedSessionId: typeof sid === "string" ? sid : null,
    headers: await headers(),
  });
  if (!result.ok) return { status: "error", answer: previous.answer, error: result.error };
  // An answer can unlock that track's download, so the page renders again.
  refresh();
  return { status: "saved", answer };
}
