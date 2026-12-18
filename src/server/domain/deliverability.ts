import { deriveFirstName } from "./merge-fields";

export type DeliverabilityLevel = "looks_personal" | "might_land_in_promotions" | "risk_of_spam";

export type DeliverabilitySeverity = "high" | "medium" | "low";
export type DeliverabilityPart = "subject" | "body" | "footer" | "link" | "sender" | "setup";

export type DeliverabilityFindingId =
  | "unsubscribe_header"
  | "footer_wording"
  | "promo_subject"
  | "long_subject"
  | "same_subject"
  | "no_personalization"
  | "too_many_links"
  | "bare_long_url"
  | "shortened_url"
  | "insecure_listen_link"
  | "shared_link_domain"
  | "body_link_only"
  | "body_too_long"
  | "marketing_phrases"
  | "many_exclamations"
  | "high_daily_cap"
  | "fast_pacing"
  | "large_first_send"
  | "missing_spf"
  | "missing_dkim"
  | "missing_dmarc"
  | "dns_check_failed"
  | "engagement_tip";

export type DeliverabilityFix =
  | "turn_off_header"
  | "soften_footer"
  | "personal_subject"
  | "add_greeting"
  | "reduce_links"
  | "remove_shortener"
  | "host_over_https"
  | "use_own_domain"
  | "add_personal_note"
  | "shorten_body"
  | "rewrite_personally"
  | "reduce_exclamations"
  | "lower_daily_cap"
  | "slow_pacing"
  | "warm_up"
  | "configure_dns"
  | "ask_for_replies"
  | null;

export interface DeliverabilityFinding {
  id: DeliverabilityFindingId;
  severity: DeliverabilitySeverity;
  part: DeliverabilityPart;
  fix: DeliverabilityFix;
}

export interface SenderDnsRecords {
  spf: "found" | "missing" | "error";
  dkim: "found" | "missing" | "error";
  dmarc: "found" | "missing" | "error";
}

export interface DeliverabilityInput {
  subject: string;
  body: string;
  template: { subject: string; body: string };
  sender: {
    fromEmail: string;
    provider: "gmail" | "icloud" | "yahoo" | "outlook" | "custom";
    dailyCap: number;
    paceMinSeconds: number;
    newlyConnected: boolean;
  };
  appUrl: string;
  listUnsubscribeHeader: boolean;
  /** Null when the artist turned the opt-out line off. */
  optOutLine: string | null;
  campaignMessageCount: number;
  recipientName?: string;
  dnsRecords?: SenderDnsRecords;
}

export interface DeliverabilityReport {
  level: DeliverabilityLevel;
  findings: DeliverabilityFinding[];
}

const PERSONAL_FIELDS = /\{\{\s*(?:first_name|name|nickname)\s*\}\}/i;
const URL_PATTERN = /https?:\/\/[^\s<>"')\]]+/gi;
const SHORTENERS = new Set([
  "bit.ly",
  "buff.ly",
  "cutt.ly",
  "goo.gl",
  "is.gd",
  "ow.ly",
  "rebrand.ly",
  "shorturl.at",
  "t.co",
  "tinyurl.com",
]);
/*
 * Free dynamic-DNS and tunnel names. Spam and phishing use them heavily, so
 * mail filters distrust any message that links to one, whatever the
 * message says (seen with Gmail, 2026-12-17: most account emails linking
 * to a duckdns.org instance landed in spam).
 */
const SHARED_LINK_DOMAINS = [
  "duckdns.org",
  "sslip.io",
  "nip.io",
  "xip.io",
  "ngrok.io",
  "ngrok.app",
  "ngrok-free.app",
  "trycloudflare.com",
  "ts.net",
  "no-ip.org",
  "no-ip.com",
  "ddns.net",
  "hopto.org",
  "zapto.org",
  "freeddns.org",
  "dynu.net",
  "loca.lt",
  "serveo.net",
];

/** Whether a link points at a free shared domain that mail filters distrust. */
export function isSharedLinkDomain(value: string): boolean {
  try {
    const host = new URL(value).hostname.toLowerCase();
    return SHARED_LINK_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`));
  } catch {
    return false;
  }
}

const MARKETING_SUBJECT = /\b(?:free|new release|exclusive|premiere|out now|buy)\b|!!!|\[promo\]/i;
const MARKETING_BODY = /\b(?:click here|limited time|don't miss|do not miss)\b/i;
const MARKETING_FOOTER = /\b(?:unsubscribe|opt[ -]?out|receive messages like this|mailing list)\b/i;
const EMOJI = /\p{Extended_Pictographic}/u;

function isPersonalText(value: string): boolean {
  return PERSONAL_FIELDS.test(value);
}

/**
 * Whether text already rendered for one recipient (their own edit, or a
 * follow-up) addresses them: by full name, or by the first name a
 * `{{first_name}}` field would have produced.
 */
function namesRecipient(text: string, recipientName: string | undefined): boolean {
  const name = recipientName?.trim();
  if (!name) return false;
  const lower = text.toLowerCase();
  if (lower.includes(name.toLowerCase())) return true;
  const firstName = deriveFirstName({ name });
  if (firstName === null) return false;
  const escaped = firstName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "iu").test(text);
}

function isLocalOrInsecureAppUrl(appUrl: string): boolean {
  try {
    const url = new URL(appUrl);
    const host = url.hostname.toLowerCase();
    return (
      url.protocol !== "https:" ||
      host === "localhost" ||
      host.endsWith(".localhost") ||
      host.endsWith(".local") ||
      host.endsWith(".test") ||
      host.endsWith(".example") ||
      host === "example.com" ||
      host.endsWith(".example.com") ||
      host === "example.org" ||
      host.endsWith(".example.org") ||
      host === "example.net" ||
      host.endsWith(".example.net") ||
      !host.includes(".")
    );
  } catch {
    return true;
  }
}

function isListenUrl(value: string, appUrl: string): boolean {
  try {
    const candidate = new URL(value);
    const base = new URL(appUrl);
    return candidate.origin === base.origin && /\/l\/[^/]+/.test(candidate.pathname);
  } catch {
    return false;
  }
}

function dnsFinding(
  records: SenderDnsRecords | undefined,
  key: keyof SenderDnsRecords,
  id: DeliverabilityFindingId,
): DeliverabilityFinding | null {
  if (!records || records[key] === "found") return null;
  return {
    id: records[key] === "error" ? "dns_check_failed" : id,
    severity: records[key] === "error" ? "low" : "medium",
    part: "setup",
    fix: records[key] === "error" ? null : "configure_dns",
  };
}

/** A transparent checklist of known signals, never a provider-placement prediction. */
export function checkDeliverability(input: DeliverabilityInput): DeliverabilityReport {
  const findings: DeliverabilityFinding[] = [];
  const add = (
    id: DeliverabilityFindingId,
    severity: DeliverabilitySeverity,
    part: DeliverabilityPart,
    fix: DeliverabilityFix,
  ) => findings.push({ id, severity, part, fix });

  if (input.listUnsubscribeHeader) {
    add("unsubscribe_header", "medium", "sender", "turn_off_header");
  }

  const footerText = (input.optOutLine ?? "").replace(/\{\{\s*unsubscribe_url\s*\}\}/gi, "");
  if (MARKETING_FOOTER.test(footerText)) {
    add("footer_wording", "medium", "footer", "soften_footer");
  }

  const uppercaseLetters = input.subject.replace(/[^A-Z]/g, "");
  const allCaps =
    input.subject.length >= 5 &&
    uppercaseLetters.length >= 5 &&
    uppercaseLetters.length === input.subject.replace(/[^a-zA-Z]/g, "").length;
  if (MARKETING_SUBJECT.test(input.subject) || EMOJI.test(input.subject) || allCaps) {
    add("promo_subject", "medium", "subject", "personal_subject");
  }
  if (input.subject.length > 60) {
    add("long_subject", "low", "subject", "personal_subject");
  }
  if (
    input.campaignMessageCount > 1 &&
    !isPersonalText(input.template.subject) &&
    !namesRecipient(input.subject, input.recipientName)
  ) {
    add("same_subject", "medium", "subject", "personal_subject");
  }
  if (!isPersonalText(input.template.body) && !namesRecipient(input.body, input.recipientName)) {
    add("no_personalization", "medium", "body", "add_greeting");
  }

  const urls = [...input.body.matchAll(URL_PATTERN)].map((match) => match[0]);
  if (urls.length > 2) add("too_many_links", "medium", "link", "reduce_links");
  if (urls.some((url) => url.length > 80 && !isListenUrl(url, input.appUrl))) {
    add("bare_long_url", "low", "link", "reduce_links");
  }
  if (
    urls.some((url) => {
      try {
        return SHORTENERS.has(new URL(url).hostname.toLowerCase());
      } catch {
        return false;
      }
    })
  ) {
    add("shortened_url", "high", "link", "remove_shortener");
  }
  if (isLocalOrInsecureAppUrl(input.appUrl)) {
    add("insecure_listen_link", "low", "link", "host_over_https");
  }
  if (isSharedLinkDomain(input.appUrl) || urls.some((url) => isSharedLinkDomain(url))) {
    add("shared_link_domain", "high", "link", "use_own_domain");
  }

  const bodyWithoutLinks = input.body
    .replace(URL_PATTERN, "")
    .replace(/\{\{[^}]+\}\}/g, "")
    .trim();
  if (bodyWithoutLinks.length < 20) {
    add("body_link_only", "medium", "body", "add_personal_note");
  }
  if (input.body.length > 1800) add("body_too_long", "low", "body", "shorten_body");
  if (MARKETING_BODY.test(input.body)) {
    add("marketing_phrases", "medium", "body", "rewrite_personally");
  }
  if ((input.body.match(/!/g)?.length ?? 0) >= 3) {
    add("many_exclamations", "low", "body", "reduce_exclamations");
  }

  if (input.sender.provider === "gmail" && input.sender.dailyCap > 100) {
    add("high_daily_cap", "high", "sender", "lower_daily_cap");
  }
  if (input.sender.paceMinSeconds < 30) {
    add("fast_pacing", "medium", "sender", "slow_pacing");
  }
  if (input.sender.newlyConnected && input.campaignMessageCount > 20) {
    add("large_first_send", "high", "sender", "warm_up");
  }

  if (input.sender.provider === "custom" && input.dnsRecords) {
    const spf = dnsFinding(input.dnsRecords, "spf", "missing_spf");
    const dkim = dnsFinding(input.dnsRecords, "dkim", "missing_dkim");
    const dmarc = dnsFinding(input.dnsRecords, "dmarc", "missing_dmarc");
    if (spf) findings.push(spf);
    if (dkim) findings.push(dkim);
    if (dmarc) findings.push(dmarc);
  }

  add("engagement_tip", "low", "body", "ask_for_replies");

  const level: DeliverabilityLevel = findings.some((finding) => finding.severity === "high")
    ? "risk_of_spam"
    : findings.some((finding) => finding.severity === "medium")
      ? "might_land_in_promotions"
      : "looks_personal";
  return { level, findings };
}

/**
 * The text the inbox check treats as the shared message for one card. An
 * initial message comes from the campaign's template; a follow-up was written
 * on its own, so it is checked against its own text.
 */
export function inboxCheckTemplate(
  message: { kind: "initial" | "follow_up"; subject: string | null; body: string | null },
  campaignTemplate: { subject: string; body: string },
): { subject: string; body: string } {
  if (message.kind === "initial") return campaignTemplate;
  return { subject: message.subject ?? "", body: message.body ?? "" };
}
