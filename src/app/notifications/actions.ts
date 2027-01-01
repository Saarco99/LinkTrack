"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { processState } from "@/lib/process-state";
import { createRateLimiter } from "@/lib/rate-limit";
import { findAccount } from "@/server/auth/session";
import { kindsOf, PHONE_NEWS_KINDS } from "@/server/domain/phone-news";
import { browserAddressSchema } from "@/server/domain/push-service";
import {
  devicesOf,
  setNewsSwitch,
  setShowNames,
  turnOffAllDevices,
  turnOffDevice,
  turnOnDevice,
} from "@/server/services/phone-devices";
import { testMessage } from "@/server/services/phone-news";
import { createPhoneSender, type SendOutcome } from "@/server/services/phone-sender";

/** Each one asks a company's server. Nobody needs more to see if it works. */
const tests = processState("notification-tests", () =>
  createRateLimiter({ limit: 5, windowMs: 60_000 }),
);

/** False when nobody is signed in, or it is not the address of a browser. */
export async function turnOnNotificationsAction(address: unknown): Promise<boolean> {
  const account = await findAccount();
  const parsed = browserAddressSchema.safeParse(address);
  if (!account || !parsed.success) return false;
  const { user, sessionId } = account;
  const isOn = await turnOnDevice({ userId: user.id, sessionId }, parsed.data);
  refresh();
  return isOn;
}

export async function turnOffNotificationsAction(where: "here" | "everywhere"): Promise<boolean> {
  const account = await findAccount();
  if (!account) return false;
  if (where === "everywhere") await turnOffAllDevices(account.user.id);
  else await turnOffDevice(account.sessionId);
  refresh();
  return true;
}

export async function setNewsSwitchAction(kind: unknown, on: unknown): Promise<boolean> {
  const account = await findAccount();
  const parsed = z.object({ kind: z.enum(PHONE_NEWS_KINDS), on: z.boolean() }).safeParse({
    kind,
    on,
  });
  if (!account || !parsed.success || !kindsOf(account).includes(parsed.data.kind)) return false;
  await setNewsSwitch(account.user.id, parsed.data.kind, parsed.data.on);
  refresh();
  return true;
}

/** Names and track titles, for the browser that asks. Only an artist's news has any. */
export async function setShowNamesAction(on: unknown): Promise<boolean> {
  const account = await findAccount();
  if (!account || !account.isArtist || typeof on !== "boolean") return false;
  const isSaved = await setShowNames({ userId: account.user.id, sessionId: account.sessionId }, on);
  refresh();
  return isSaved;
}

/** Only to the browser that asks. A press on it opens the page with the switch. */
export async function sendTestAction(
  place: "account" | "pool",
): Promise<SendOutcome | "tooMany" | "signedOut"> {
  const account = await findAccount();
  if (!account) return "signedOut";
  const devices = await devicesOf(account.user.id);
  const device = devices.find(({ sessionId }) => sessionId === account.sessionId);
  if (!device) return "gone";
  if (!tests.hit(account.user.id).allowed) return "tooMany";
  const send = await createPhoneSender();
  const outcome = await send(
    device,
    testMessage(place === "pool" ? "/pool/settings" : "/settings/profile", device),
  );
  if (outcome === "gone") refresh();
  return outcome;
}
