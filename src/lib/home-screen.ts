/**
 * How this browser can put LinkTrack on the home screen.
 *
 * - `installed`: already running as the home-screen app, so nothing to offer.
 * - `prompt`: Chrome, Edge or Samsung Internet handed over an install prompt
 *   (`beforeinstallprompt`), so one tap installs.
 * - `iosSafari`, `iosOther`: Apple allows no install from a page; the artist
 *   adds it from the Share menu. Other iOS browsers can do this since iOS 16.4.
 * - `none`: no way to install here (most desktop browsers, in-app browsers).
 */
export type HomeScreenWay = "installed" | "prompt" | "iosSafari" | "iosOther" | "none";

export type HomeScreenEnv = {
  userAgent: string;
  /** `navigator.maxTouchPoints`: iPads ask for desktop sites with a Mac user agent. */
  maxTouchPoints: number;
  /** `(display-mode: standalone)` matches, or `navigator.standalone` is true. */
  standalone: boolean;
  /** A `beforeinstallprompt` event is waiting to be used. */
  hasPrompt: boolean;
};

const IOS_DEVICE = /\b(iPhone|iPad|iPod)\b/;
const IOS_OTHER_BROWSER = /\b(CriOS|FxiOS|EdgiOS|OPiOS|OPT|DuckDuckGo|YaBrowser|Brave)\//;
// Apps that open links in their own web view (Instagram, Facebook, TikTok…)
// leave out Safari's token, and their web views have no Share menu to add from.
const SAFARI_TOKEN = /\bSafari\//;
const IOS_VERSION = /\bOS (\d+)_(\d+)/;

export function isIos({
  userAgent,
  maxTouchPoints,
}: Pick<HomeScreenEnv, "userAgent" | "maxTouchPoints">): boolean {
  if (IOS_DEVICE.test(userAgent)) return true;
  return /\bMacintosh\b/.test(userAgent) && maxTouchPoints > 1;
}

/** The phone or tablet this browser runs on, whose apps can open a chat; null on a computer. */
export function phoneOf(browser: Parameters<typeof isIos>[0]): "ios" | "android" | null {
  if (isIos(browser)) return "ios";
  return /\bAndroid\b/.test(browser.userAgent) ? "android" : null;
}

/** Other iOS browsers can add to the home screen from iOS 16.4. */
function otherBrowsersCanAdd(userAgent: string): boolean {
  const match = IOS_VERSION.exec(userAgent);
  if (!match) return true;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  return major > 16 || (major === 16 && minor >= 4);
}

export function homeScreenWay(env: HomeScreenEnv): HomeScreenWay {
  if (env.standalone) return "installed";
  if (isIos(env)) {
    if (!SAFARI_TOKEN.test(env.userAgent)) return "none";
    if (!IOS_OTHER_BROWSER.test(env.userAgent)) return "iosSafari";
    return otherBrowsersCanAdd(env.userAgent) ? "iosOther" : "none";
  }
  return env.hasPrompt ? "prompt" : "none";
}
