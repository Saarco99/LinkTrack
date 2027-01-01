import { z } from "zod";

/*
 * Where LinkTrack sends notifications to (ADR-0009). A browser names an
 * address when somebody turns them on, and anybody can send us an address of
 * their own. So the server only ever asks the services of the four companies
 * that make browsers. Where the names are from: PROJECT_CONTEXT §3.9.
 */

export const PUSH_SERVICES = ["google", "apple", "mozilla", "microsoft"] as const;
export type PushService = (typeof PUSH_SERVICES)[number] | "test";

const SERVICES: readonly { service: PushService; isHost: (host: string) => boolean }[] = [
  { service: "google", isHost: (host) => host === "fcm.googleapis.com" },
  { service: "apple", isHost: (host) => host.endsWith(".push.apple.com") },
  { service: "mozilla", isHost: (host) => host.endsWith(".push.services.mozilla.com") },
  { service: "microsoft", isHost: (host) => host.endsWith(".notify.windows.com") },
];
const THIS_MACHINE = new Set(["localhost", "127.0.0.1"]);

/** Longer than any service's, and it still fits a small request (lib/beacon-body.ts). */
export const ENDPOINT_MAX = 1900;

/** What a browser says about itself. Whether it is a browser's: `pushPlaceOf` and its keys. */
export const browserAddressSchema = z.object({
  endpoint: z.string().min(1).max(ENDPOINT_MAX),
  p256dh: z.string().min(1).max(200),
  auth: z.string().min(1).max(100),
});
export type BrowserAddress = z.infer<typeof browserAddressSchema>;

export interface PushPlace {
  service: PushService;
  /** What was checked, and so what has to be asked. */
  url: URL;
}

/** Null for every address that is not a browser's own service. */
export function pushPlaceOf(
  endpoint: string,
  /** `testService`: a stand-in on this machine is fine; only a test build may say so. */
  { testService = false }: { testService?: boolean } = {},
): PushPlace | null {
  if (endpoint.length > ENDPOINT_MAX || !URL.canParse(endpoint)) return null;
  const url = new URL(endpoint);
  if (url.username !== "" || url.password !== "") return null;
  if (testService && url.protocol === "http:" && THIS_MACHINE.has(url.hostname)) {
    return { service: "test", url };
  }
  // `port` is empty for the usual one, also when the address names it.
  if (url.protocol !== "https:" || url.port !== "") return null;
  const found = SERVICES.find(({ isHost }) => isHost(url.hostname));
  return found ? { service: found.service, url } : null;
}
