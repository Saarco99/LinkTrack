import "server-only";
import { resolveTxt } from "node:dns/promises";
import { detectProvider } from "@/server/domain/email-providers";
import type { SenderDnsRecords } from "@/server/domain/deliverability";

const DKIM_SELECTORS = ["default", "google", "selector1", "selector2", "s1", "s2", "dkim", "k1"];

export type SenderDnsCheck =
  | { kind: "provider"; provider: NonNullable<ReturnType<typeof detectProvider>> }
  | { kind: "custom"; domain: string; records: SenderDnsRecords };

function dnsCode(error: unknown): string | null {
  if (typeof error !== "object" || error === null || !("code" in error)) return null;
  return typeof error.code === "string" ? error.code : null;
}

async function lookupTxt(name: string): Promise<string[][] | "missing" | "error"> {
  try {
    return await resolveTxt(name);
  } catch (error) {
    const code = dnsCode(error);
    if (code === "ENODATA" || code === "ENOTFOUND") return "missing";
    if (
      code === "EAI_AGAIN" ||
      code === "ETIMEOUT" ||
      code === "ECONNREFUSED" ||
      code === "ESERVFAIL"
    ) {
      return "error";
    }
    throw error;
  }
}

function containsRecord(
  records: string[][] | "missing" | "error",
  prefix: RegExp,
): SenderDnsRecords[keyof SenderDnsRecords] {
  if (records === "missing") return "missing";
  if (records === "error") return "error";
  return records.some((parts) => prefix.test(parts.join(""))) ? "found" : "missing";
}

async function checkDkim(domain: string): Promise<SenderDnsRecords["dkim"]> {
  const results = await Promise.all(
    DKIM_SELECTORS.map((selector) => lookupTxt(`${selector}._domainkey.${domain}`)),
  );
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
export async function checkSenderDns(fromEmail: string): Promise<SenderDnsCheck> {
  const provider = detectProvider(fromEmail);
  if (provider) return { kind: "provider", provider };

  const domain = fromEmail.trim().toLowerCase().split("@")[1];
  if (!domain) throw new Error("email account has no sender domain");

  const [spfRecords, dmarcRecords, dkim] = await Promise.all([
    lookupTxt(domain),
    lookupTxt(`_dmarc.${domain}`),
    checkDkim(domain),
  ]);
  return {
    kind: "custom",
    domain,
    records: {
      spf: containsRecord(spfRecords, /^v=spf1(?:\s|$)/i),
      dkim,
      dmarc: containsRecord(dmarcRecords, /^v=dmarc1(?:;|\s|$)/i),
    },
  };
}
