export type UaClass = "desktop" | "mobile" | "tablet" | "unknown";

export interface UserAgentInfo {
  /** A crawler, link-preview bot, security scanner, headless browser or script. */
  isBot: boolean;
  uaClass: UaClass;
}

/**
 * Fragments of user agents that never belong to a person listening, matched
 * case-insensitively. Agents that do not start like a browser are bots anyway
 * (see `classifyUserAgent`), so this list targets those that pretend to be one.
 * It is data: extend it in a PR, with a test for the agent that slipped through
 * (ADR-0002 §5). Fragments that also appear in in-app browsers of real apps
 * stay out, because a missed listener is worse than a counted scanner here:
 * the page view beacon already needs JavaScript and a visible tab.
 */
export const BOT_USER_AGENT_FRAGMENTS: readonly string[] = [
  // Generic markers used by most crawlers and preview bots.
  "bot",
  "crawler",
  "spider",
  "scraper",
  "slurp",
  // Link previews in chat and social apps.
  "facebookexternalhit",
  "facebookcatalog",
  "skypeuripreview",
  "embedly",
  "iframely",
  "outbrain",
  "vkshare",
  "nuzzel",
  "quora link preview",
  "google-pagerenderer",
  "google-read-aloud",
  // Mail security gateways, link scanners and Office link checks.
  "proofpoint",
  "mimecast",
  "barracuda",
  "fireeye",
  "forcepoint",
  "trendmicro",
  "ms-office",
  "microsoft office",
  "zgrab",
  "masscan",
  "nmap",
  "censys",
  "expanse",
  "netcraft",
  // Search, archive and AI crawlers without "bot" in their name.
  "google-inspectiontool",
  "googleother",
  "mediapartners-google",
  "feedfetcher",
  "bingpreview",
  "baiduspider",
  "ia_archiver",
  "archive.org",
  "ccbot",
  "chatgpt-user",
  "anthropic-ai",
  "perplexity",
  "bytespider",
  // Monitoring and performance tools.
  "lighthouse",
  "pagespeed",
  "gtmetrix",
  "pingdom",
  "uptime",
  "statuscake",
  "site24x7",
  "newrelicpinger",
  "prerender",
  // Headless and automated browsers.
  "headless",
  "phantomjs",
  "puppeteer",
  "selenium",
  "webdriver",
  // HTTP libraries and command-line tools that borrow a browser prefix.
  "curl/",
  "wget",
  "python",
  "aiohttp",
  "httpx",
  "scrapy",
  "go-http-client",
  "java/",
  "okhttp",
  "apache-httpclient",
  "libwww-perl",
  "axios",
  "node-fetch",
  "undici",
  "guzzlehttp",
  "postman",
  "httpie",
  "powershell",
];

const BOT_PATTERN = new RegExp(
  BOT_USER_AGENT_FRAGMENTS.map((fragment) => fragment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(
    "|",
  ),
  "i",
);

// Phones whose brand contains "bot" (Cubot) are people, not crawlers.
const HUMAN_EXCEPTIONS = /\bcubot\b/i;

// Every mainstream browser and in-app browser starts like this.
const BROWSER = /^Mozilla\/5\.0 \(/;

function deviceClass(userAgent: string): UaClass {
  if (/\b(?:iPad|Tablet|PlayBook|Silk|Kindle)\b/i.test(userAgent)) return "tablet";
  if (/Android/i.test(userAgent) && !/Mobile/i.test(userAgent)) return "tablet";
  if (/\b(?:Mobi|iPhone|iPod|Android|Windows Phone)/i.test(userAgent)) return "mobile";
  if (/\b(?:Windows NT|Macintosh|X11|CrOS|Linux)\b/i.test(userAgent)) return "desktop";
  return "unknown";
}

/** A coarse device class plus a bot verdict. The user agent itself is never stored. */
export function classifyUserAgent(userAgent: string | null | undefined): UserAgentInfo {
  const value = userAgent?.trim() ?? "";
  if (value.length > 1000 || !BROWSER.test(value)) return { isBot: true, uaClass: "unknown" };
  const isBot = BOT_PATTERN.test(value) && !HUMAN_EXCEPTIONS.test(value);
  return { isBot, uaClass: isBot ? "unknown" : deviceClass(value) };
}
