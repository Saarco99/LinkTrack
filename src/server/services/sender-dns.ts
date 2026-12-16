import "server-only";
import { Resolver } from "node:dns/promises";
import { detectProvider } from "@/server/domain/email-providers";
import type { SenderDnsRecords } from "@/server/domain/deliverability";

const DKIM_SELECTORS = ["default", "google", "selector1", "selector2", "s1", "s2", "dkim", "k1"];
/** Each query gives up after this long; one try, so a dead server costs little. */
const QUERY_TIMEOUT_MS = 2000;
/** The whole check answers within this, whatever the DNS servers do. */
const CHECK_DEADLINE_MS = 5000;

export type SenderDnsCheck =
  | { kind: "provider"; provider: NonNullable<ReturnType<typeof detectProvider>> }
  | { kind: "custom"; domain: string; records: SenderDnsRecords };

/** The part of `node:dns/promises` Resolver the check uses; tests pass their own. */
export interface TxtResolver {
  resolveTxt(name: string): Promise<string[][]>;
  /** Stops outstanding queries once the deadline has passed. */
  cancel(): void;
}

type Lookup = string[][] | "missing" | "error";

function dnsCode(error: unknown): string | null {
  if (typeof error !== "object" || error === null || !("code" in error)) return null;
  return typeof error.code === "string" ? error.code : null;
}

/**
 * Only "no such record" counts as missing. Every other failure (refused,
 * bad response, cancelled, timed out, anything unknown) is an `error` result
 * for the artist, never an exception that breaks the settings page.
 */
async function lookupTxt(
  resolver: TxtResolver,
  name: string,
  deadline: Promise<"error">,
): Promise<Lookup> {
  try {
    return await Promise.race([resolver.resolveTxt(name), deadline]);
  } catch (error) {
    const code = dnsCode(error);
    return code === "ENODATA" || code === "ENOTFOUND" ? "missing" : "error";
  }
}

function containsRecord(records: Lookup, prefix: RegExp): SenderDnsRecords[keyof SenderDnsRecords] {
  if (records === "missing") return "missing";
  if (records === "error") return "error";
  return records.some((parts) => prefix.test(parts.join(""))) ? "found" : "missing";
}

function dkimResult(results: Lookup[]): SenderDnsRecords["dkim"] {
  if (
    results.some(
      (result) =>
        Array.isArray(result) && result.some((parts) => /(?:^|;)\s*p=/i.test(parts.join(""))),
    )
  ) {
    return "found";
  }
  return results.some((result) => result === "error") ? "error" : "missing";
}

/** Checks only public DNS for the sender's domain; it never receives message text. */
export async function checkSenderDns(
  fromEmail: string,
  options: { resolver?: TxtResolver; deadlineMs?: number } = {},
): Promise<SenderDnsCheck> {
  const provider = detectProvider(fromEmail);
  if (provider) return { kind: "provider", provider };

  const domain = fromEmail.trim().toLowerCase().split("@")[1] ?? "";
  if (domain === "") {
    return { kind: "custom", domain, records: { spf: "error", dkim: "error", dmarc: "error" } };
  }

  const resolver = options.resolver ?? new Resolver({ timeout: QUERY_TIMEOUT_MS, tries: 1 });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<"error">((resolve) => {
    timer = setTimeout(() => {
      resolver.cancel();
      resolve("error");
    }, options.deadlineMs ?? CHECK_DEADLINE_MS);
  });
  try {
    const [spfRecords, dmarcRecords, ...dkimRecords] = await Promise.all([
      lookupTxt(resolver, domain, deadline),
      lookupTxt(resolver, `_dmarc.${domain}`, deadline),
      ...DKIM_SELECTORS.map((selector) =>
        lookupTxt(resolver, `${selector}._domainkey.${domain}`, deadline),
      ),
    ]);
    return {
      kind: "custom",
      domain,
      records: {
        spf: containsRecord(spfRecords ?? "error", /^v=spf1(?:\s|$)/i),
        dkim: dkimResult(dkimRecords),
        dmarc: containsRecord(dmarcRecords ?? "error", /^v=dmarc1(?:;|\s|$)/i),
      },
    };
  } finally {
    clearTimeout(timer);
  }
}
