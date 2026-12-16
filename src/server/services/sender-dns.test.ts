import { describe, expect, it, vi } from "vitest";
import { checkSenderDns, type TxtResolver } from "./sender-dns";

const DOMAIN = "nova-lights.example.com";

function dnsError(code: string): Error {
  return Object.assign(new Error(`query failed: ${code}`), { code });
}

/** Answers from a table; names not in it have no record. */
function resolverFrom(
  answers: Record<string, string[][] | Error | "hang">,
  cancel = vi.fn(),
): TxtResolver {
  return {
    resolveTxt: (name) => {
      const answer = answers[name];
      if (answer === undefined) return Promise.reject(dnsError("ENODATA"));
      if (answer === "hang") return new Promise<string[][]>(() => {});
      if (answer instanceof Error) return Promise.reject(answer);
      return Promise.resolve(answer);
    },
    cancel,
  };
}

describe("checkSenderDns", () => {
  it("skips DNS for known mailbox providers", async () => {
    const resolver = resolverFrom({});
    const spy = vi.spyOn(resolver, "resolveTxt");
    expect(await checkSenderDns("nova@gmail.com", { resolver })).toEqual({
      kind: "provider",
      provider: "gmail",
    });
    expect(spy).not.toHaveBeenCalled();
  });

  it("finds SPF, DKIM and DMARC records", async () => {
    const resolver = resolverFrom({
      [DOMAIN]: [["v=spf1 include:_spf.example.com ~all"]],
      [`_dmarc.${DOMAIN}`]: [["v=DMARC1; p=none"]],
      [`selector1._domainkey.${DOMAIN}`]: [["v=DKIM1; k=rsa; ", "p=MIIBIjANBg"]],
    });
    expect(await checkSenderDns(`nova@${DOMAIN}`, { resolver })).toEqual({
      kind: "custom",
      domain: DOMAIN,
      records: { spf: "found", dkim: "found", dmarc: "found" },
    });
  });

  it("reports missing records when the domain has none", async () => {
    const resolver = resolverFrom({ [DOMAIN]: dnsError("ENOTFOUND") });
    expect(await checkSenderDns(`nova@${DOMAIN}`, { resolver })).toMatchObject({
      records: { spf: "missing", dkim: "missing", dmarc: "missing" },
    });
  });

  it.each(["EREFUSED", "EBADRESP", "ENOTIMP", "EBADNAME", "ECANCELLED", "ETIMEOUT", "EWHATEVER"])(
    "turns %s into an error result instead of throwing",
    async (code) => {
      const resolver = resolverFrom({
        [DOMAIN]: dnsError(code),
        [`_dmarc.${DOMAIN}`]: dnsError(code),
        [`default._domainkey.${DOMAIN}`]: dnsError(code),
      });
      expect(await checkSenderDns(`nova@${DOMAIN}`, { resolver })).toMatchObject({
        records: { spf: "error", dkim: "error", dmarc: "error" },
      });
    },
  );

  it("treats an error without a code as an error result", async () => {
    const resolver = resolverFrom({ [DOMAIN]: new Error("unexpected") });
    expect(await checkSenderDns(`nova@${DOMAIN}`, { resolver })).toMatchObject({
      records: { spf: "error" },
    });
  });

  it("answers by the deadline and cancels queries still waiting", async () => {
    vi.useFakeTimers();
    try {
      const cancel = vi.fn();
      const resolver = resolverFrom(
        { [DOMAIN]: [["v=spf1 -all"]], [`_dmarc.${DOMAIN}`]: "hang" },
        cancel,
      );
      const result = checkSenderDns(`nova@${DOMAIN}`, { resolver, deadlineMs: 5000 });
      await vi.advanceTimersByTimeAsync(5000);
      expect(await result).toMatchObject({
        records: { spf: "found", dkim: "missing", dmarc: "error" },
      });
      expect(cancel).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not cancel anything when every answer arrives in time", async () => {
    const cancel = vi.fn();
    await checkSenderDns(`nova@${DOMAIN}`, { resolver: resolverFrom({}, cancel) });
    expect(cancel).not.toHaveBeenCalled();
  });
});
