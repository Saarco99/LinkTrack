import "server-only";
import { eq, sql } from "drizzle-orm";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import type { NoticePath } from "@/lib/notice-paths";
import { createRunLimit, type RunLimit } from "@/lib/run-limit";
import { encryptForDevice, signForService, topicFor } from "@/server/crypto/web-push";
import { db } from "@/server/db/client";
import { pushDevice } from "@/server/db/schema";
import { forgetDevice, placeOfDevice, pushSigningKeys, type Device } from "./phone-devices";

const log = logger.child({ component: "phone-notifications" });

/** A phone that was off for longer hears nothing of it: the app shows it. */
const KEPT_FOR_SECONDS = 24 * 60 * 60;
const TIMEOUT_MS = 10_000;
/** To one company at once, so that a slow one takes no place of the others. */
const AT_ONCE = 8;
/** A company that did not answer so often is left alone until the next run. */
const GIVES_UP_AFTER = 3;

/**
 * What the browser gets (public/notifications.js). Names and track titles are in
 * it only for a device that shows them, so no text of it is ever in a log.
 */
export interface PhoneMessage {
  /** A newer one of the same kind takes the place of an older one. */
  kind: string;
  title: string;
  body: string;
  path: NoticePath;
}

export type SendOutcome =
  | "sent"
  /** The browser took its permission back, or is gone. The device is deleted. */
  | "gone"
  | "failed";

export interface PhoneSender {
  (device: Device, message: PhoneMessage): Promise<SendOutcome>;
  /** False when nothing goes to this company any more in this run. */
  reaches(device: Device): boolean;
}

/** The kind of an error, without its words: those can name the address. */
function errorName(error: unknown): string {
  if (!(error instanceof Error)) return "unknown";
  const { cause } = error;
  const code = cause instanceof Error && "code" in cause ? cause.code : undefined;
  return typeof code === "string" ? code : error.name;
}

/** For one run: the key is read once, and each service gets one signature. */
export async function createPhoneSender(
  { timeoutMs }: { timeoutMs: number } = { timeoutMs: TIMEOUT_MS },
): Promise<PhoneSender> {
  const keys = await pushSigningKeys();
  const { APP_URL: appUrl } = env();
  const contact = appUrl.startsWith("https://") ? new URL(appUrl).origin : null;
  const signatures = new Map<string, string>();
  const signatureFor = (origin: string) => {
    const signed =
      signatures.get(origin) ?? signForService(keys, { origin, contact, now: new Date() });
    signatures.set(origin, signed);
    return signed;
  };
  const limits = new Map<string, RunLimit>();
  const limitFor = (origin: string) => {
    const limit = limits.get(origin) ?? createRunLimit(AT_ONCE);
    limits.set(origin, limit);
    return limit;
  };
  const unanswered = new Map<string, number>();

  const isGivenUp = (origin: string) => (unanswered.get(origin) ?? 0) >= GIVES_UP_AFTER;

  const send = async (device: Device, message: PhoneMessage): Promise<SendOutcome> => {
    // Asked again: this is what keeps the server from calling any other address.
    const place = placeOfDevice(device.endpoint);
    if (place === null) {
      log.warn("a device with an address that is not allowed was deleted");
      await forgetDevice(device.id);
      return "gone";
    }
    const { service, url } = place;
    if (isGivenUp(url.origin)) return "failed";
    try {
      const body = encryptForDevice(JSON.stringify(message), device);
      const response = await fetch(url, {
        method: "POST",
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          Authorization: signatureFor(url.origin),
          "Content-Encoding": "aes128gcm",
          "Content-Type": "application/octet-stream",
          TTL: String(KEPT_FOR_SECONDS),
          Topic: topicFor(message.kind, device),
          Urgency: "normal",
        },
        body: new Uint8Array(body),
      });
      unanswered.delete(url.origin);
      await response.body?.cancel();
      if (response.status === 404 || response.status === 410) {
        await forgetDevice(device.id);
        return "gone";
      }
      if (!response.ok) {
        log.warn("a notification was refused", { service, status: response.status });
        return "failed";
      }
      await db()
        .update(pushDevice)
        .set({ lastSentAt: sql`now()` })
        .where(eq(pushDevice.id, device.id));
      return "sent";
    } catch (error) {
      unanswered.set(url.origin, (unanswered.get(url.origin) ?? 0) + 1);
      log.warn("a notification could not be sent", { service, error: errorName(error) });
      return "failed";
    }
  };
  const originOf = (device: Device) => placeOfDevice(device.endpoint)?.url.origin ?? "";
  return Object.assign(
    (device: Device, message: PhoneMessage) =>
      limitFor(originOf(device)).run(() => send(device, message)),
    { reaches: (device: Device) => !isGivenUp(originOf(device)) },
  );
}
