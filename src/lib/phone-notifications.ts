import type { BrowserAddress } from "@/server/domain/push-service";
import { homeScreenWay, isIos, type HomeScreenEnv } from "./home-screen";

/*
 * The browser's side of notifications (ADR-0009). public/notifications.js is
 * registered only when somebody presses the switch: no visitor gets it by
 * opening a page, and no recipient of a listening page ever does.
 */

const FILE = "/notifications.js";
const SCOPE = "/";
/** Signing out never waits longer than this for the browser. */
const PATIENCE_MS = 2000;
/** And a press on a notification, which has a page to open, not longer than this. */
const PRESS_PATIENCE_MS = 5000;
const SERVER_TIMEOUT_MS = 10_000;

/** What this browser can do about notifications. */
export type NotificationsHere =
  | "ready"
  /** Somebody said no. Only the browser's own settings can change that. */
  | "blocked"
  /** An iPhone or iPad shows them only for the icon on its Home Screen. */
  | "needsIcon"
  | "needsUpdate"
  | "notHere";

export function notificationsHere(
  browser: Omit<HomeScreenEnv, "hasPrompt"> & {
    supported: boolean;
    permission: NotificationPermission;
  },
): NotificationsHere {
  if (isIos(browser) && !browser.standalone) {
    const way = homeScreenWay({ ...browser, hasPrompt: false });
    // Safari could always add an icon. Notifications came with iOS 16.4.
    if (isBeforeNotifications(browser.userAgent)) return "needsUpdate";
    return way === "none" ? "notHere" : "needsIcon";
  }
  if (!browser.supported) return isIos(browser) ? "needsUpdate" : "notHere";
  return browser.permission === "denied" ? "blocked" : "ready";
}

/** An iPad that asks for desktop sites does not tell its version. */
function isBeforeNotifications(userAgent: string): boolean {
  const [, major, minor] = /\bOS (\d+)_(\d+)/.exec(userAgent) ?? [];
  if (major === undefined) return false;
  return Number(major) < 16 || (Number(major) === 16 && Number(minor) < 4);
}

export const browserHasNotifications = (): boolean =>
  "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

function bytesOf(base64url: string): Uint8Array<ArrayBuffer> {
  const text = atob(base64url.replaceAll("-", "+").replaceAll("_", "/"));
  return Uint8Array.from(text, (letter) => letter.charCodeAt(0));
}

function hasKey(subscription: PushSubscription, key: Uint8Array): boolean {
  const { applicationServerKey: own } = subscription.options;
  if (!own) return false;
  const bytes = new Uint8Array(own);
  return bytes.length === key.length && bytes.every((byte, index) => byte === key[index]);
}

async function subscribe(publicKey: string): Promise<PushSubscription> {
  await navigator.serviceWorker.register(FILE, { scope: SCOPE, updateViaCache: "none" });
  const { pushManager } = await navigator.serviceWorker.ready;
  const applicationServerKey = bytesOf(publicKey);
  const existing = await pushManager.getSubscription();
  // Left over from another key: the server could not send to it.
  if (existing && !hasKey(existing, applicationServerKey)) await existing.unsubscribe();
  else if (existing) return existing;
  return pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
}

/** What the server needs to know to reach this browser. */
function addressOf(subscription: PushSubscription): BrowserAddress {
  const { endpoint, keys } = subscription.toJSON();
  return { endpoint: endpoint ?? "", p256dh: keys?.p256dh ?? "", auth: keys?.auth ?? "" };
}

const LOCK = "linktrack:notifications";
let line: Promise<unknown> = Promise.resolve();

/**
 * One after another, in all tabs of the browser: one press starts two visits,
 * and the second one has to know what the first one changed. Otherwise it tells
 * the server of an address that has just been replaced, and hears that the
 * device ended. Without locks it is so in this tab at least.
 *
 * `stopNotifications` is not in the line: it may be part of the work, and a
 * sign-out waits for nobody.
 */
function oneAtATime<Result>(work: () => Promise<Result>): Promise<Result> {
  const locks = navigator.locks as LockManager | undefined;
  if (locks) return locks.request(LOCK, work) as Promise<Result>;
  const turn = line.then(work);
  line = turn.catch(() => undefined);
  return turn;
}

/**
 * Asks the person, and tells the server where this browser is. Call it in the
 * press itself: Safari and Firefox show their question only then, so nothing
 * may be waited for before it.
 */
export async function turnOnNotifications(
  publicKey: string,
  save: (address: BrowserAddress) => Promise<boolean>,
): Promise<"on" | "notAllowed" | "failed"> {
  try {
    if ((await Notification.requestPermission()) !== "granted") return "notAllowed";
    // A visit in between would hear that the server does not know this address.
    const saved = await oneAtATime(async () => {
      const address = addressOf(await subscribe(publicKey));
      if (!(await save(address))) return false;
      setKnown({ endpoint: address.endpoint, publicKey });
      return true;
    });
    if (saved) return "on";
  } catch {
    // The browser could not reach its service, or the server was not there.
  }
  await stopNotifications();
  return "failed";
}

/** This browser still has the address that the server would send to. */
export async function browserIsReachable(): Promise<boolean> {
  if (!browserHasNotifications() || Notification.permission !== "granted") return false;
  const registration = await ownRegistration();
  return Boolean(await registration?.pushManager.getSubscription());
}

async function ownRegistration(): Promise<ServiceWorkerRegistration | undefined> {
  const registration = await navigator.serviceWorker.getRegistration(SCOPE);
  const worker = registration?.active ?? registration?.waiting ?? registration?.installing;
  return worker && new URL(worker.scriptURL).pathname === FILE ? registration : undefined;
}

interface VisitBody {
  /** The one that the server knows. */
  endpoint: string;
  renewed?: BrowserAddress;
}

/** This browser's address says enough about it (app/notifications/browser). */
const tellServer = (method: "POST" | "DELETE", body: VisitBody) =>
  fetch("/notifications/browser", {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    // Also when the page goes away right after, as on a sign-out.
    keepalive: true,
    // The next visit waits for this one.
    signal: AbortSignal.timeout(SERVER_TIMEOUT_MS),
  });

/**
 * Takes this browser's address back, on a switch off and on every sign-out.
 * The server hears the address itself, because it cannot know the browser any
 * more once the sign-in ran out. Trouble here stops nobody.
 */
export async function stopNotifications(): Promise<void> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  const stop = async () => {
    const registration = await ownRegistration();
    if (!registration) return;
    const subscription = await registration.pushManager?.getSubscription();
    const own = subscription && addressOf(subscription).endpoint;
    const endpoints = new Set([readKnown()?.endpoint, own].filter((endpoint) => !!endpoint));
    setKnown(null);
    await Promise.allSettled([
      ...[...endpoints].map((endpoint) => tellServer("DELETE", { endpoint: endpoint! })),
      subscription?.unsubscribe(),
      // Nobody who comes after them reads what is still on the screen.
      closeShown(registration),
    ]);
    await registration.unregister();
  };
  const patience = new Promise<void>((resolve) => setTimeout(resolve, PATIENCE_MS));
  await Promise.race([stop().catch(() => undefined), patience]);
}

/** Takes the notifications off the screen, and says how many there were. */
async function closeShown(registration: ServiceWorkerRegistration): Promise<number> {
  const shown = await registration.getNotifications();
  for (const one of shown) one.close();
  return shown.length;
}

/**
 * The address that the server has, and the key it was made with. Some addresses
 * end by themselves, after about 30 days at Microsoft, and a browser may also
 * take another one by itself. So it is kept until the server has the new one:
 * the page may be closed, or offline, in between.
 */
const KNOWN_KEY = "linktrack:notifications-address";
const RENEWS_BEFORE_MS = 14 * 24 * 60 * 60 * 1000;
interface Known {
  endpoint: string;
  /** Base64url, as the page has it. */
  publicKey: string;
}

function readKnown(): Known | null {
  try {
    return JSON.parse(localStorage.getItem(KNOWN_KEY) ?? "null") as Known | null;
  } catch {
    return null;
  }
}
function setKnown(known: Known | null): void {
  try {
    if (known) localStorage.setItem(KNOWN_KEY, JSON.stringify(known));
    else localStorage.removeItem(KNOWN_KEY);
  } catch {
    // Without storage the address stays as it is, until it ends.
  }
}

interface VisitAnswer {
  visit?: unknown;
  signedIn?: unknown;
}

async function askServer(body: VisitBody): Promise<VisitAnswer | null> {
  const response = await tellServer("POST", body);
  return response.ok ? ((await response.json()) as VisitAnswer) : null;
}

/**
 * Gives this browser another address when its own ends soon or is gone, and
 * tells the server when it has another one. Only for somebody who is signed in,
 * as the server has just said: it takes a new address from nobody else, and the
 * old one works until then. Null: not finished. The address that the server has
 * is still kept then, so the next visit goes on from there.
 */
async function renewAddress(
  { pushManager }: ServiceWorkerRegistration,
  known: Known,
  now: number,
): Promise<VisitAnswer | null> {
  let subscription = await pushManager.getSubscription();
  const ends = subscription?.expirationTime;
  if (subscription && typeof ends === "number" && ends - now < RENEWS_BEFORE_MS) {
    // A browser has one address at a time, so the old one has to go first.
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: bytesOf(known.publicKey),
  });
  const renewed = addressOf(subscription);
  if (renewed.endpoint === known.endpoint) return {};
  const answer = await askServer({ endpoint: known.endpoint, renewed });
  if (answer?.signedIn !== true) return null;
  // Not when somebody signed out meanwhile.
  if (readKnown()) setKnown({ ...known, endpoint: renewed.endpoint });
  return answer;
}

const TOLD_KEY = "linktrack:notifications-visit";
const TELLS_EVERY_MS = 10 * 60 * 1000;

function toldLately(sessionId: string | null, now: number): boolean {
  const [who, at] = localStorage.getItem(TOLD_KEY)?.split(" ") ?? [];
  const since = now - Number(at);
  return who === String(sessionId) && since >= 0 && since < TELLS_EVERY_MS;
}

export interface Visit {
  /** The switch on the page may show something else now. */
  changed: boolean;
  /** Null when the server was not asked, or had no answer. */
  signedIn: boolean | null;
}

const NO_VISIT: Visit = { changed: false, signedIn: null };

/**
 * LinkTrack is in front of somebody here. What is new they can see now, so the
 * notifications go from the screen, and the server counts from this moment. A
 * browser with notifications says so every ten minutes at most, except after
 * a press, when one was still on the screen, and at a new sign-in. Every other
 * browser asks nothing.
 */
export async function tellVisit(
  sessionId: string | null,
  { pressed = false, now = Date.now() }: { pressed?: boolean; now?: number } = {},
): Promise<Visit> {
  if (!browserHasNotifications() || Notification.permission !== "granted") return NO_VISIT;
  const registration = await ownRegistration();
  if (!registration) return NO_VISIT;
  // Now, and not when it is this visit's turn: by then there may be a newer one.
  // On the sign-in page nobody sees what is new.
  const wasShown = sessionId !== null && (await closeShown(registration)) > 0;
  const visit = oneAtATime(() => visitNow(sessionId, { isSure: pressed || wasShown, now }));
  if (!pressed) return visit;
  const patience = new Promise<Visit>((resolve) =>
    setTimeout(() => resolve(NO_VISIT), PRESS_PATIENCE_MS),
  );
  return Promise.race([visit, patience]);
}

async function visitNow(
  sessionId: string | null,
  { isSure, now }: { isSure: boolean; now: number },
): Promise<Visit> {
  if (!isSure && toldLately(sessionId, now)) return NO_VISIT;
  // The visit before this one may have ended them.
  const registration = await ownRegistration();
  if (!registration) return NO_VISIT;
  // The next page tries again when something does not work.
  let isDone = false;
  try {
    const known = readKnown();
    const subscription = await registration.pushManager.getSubscription();
    const endpoint = known?.endpoint ?? (subscription && addressOf(subscription).endpoint);
    const answer = endpoint ? await askServer({ endpoint }) : null;
    if (answer === null) return NO_VISIT;
    const signedIn = answer.signedIn === true;
    const renewal =
      signedIn && known && answer.visit !== "ended"
        ? await renewAddress(registration, known, now).catch(() => null)
        : {};
    isDone = renewal !== null;
    if (answer.visit === "ended" || renewal?.visit === "ended") {
      // They ended on another device, or were of somebody else who used this browser.
      await stopNotifications();
      return { changed: true, signedIn };
    }
    return { changed: answer.visit === "signedInAgain", signedIn };
  } finally {
    if (isDone) localStorage.setItem(TOLD_KEY, `${sessionId} ${now}`);
    else localStorage.removeItem(TOLD_KEY);
  }
}
