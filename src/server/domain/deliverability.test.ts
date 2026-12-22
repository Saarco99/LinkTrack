import { describe, expect, it } from "vitest";
import {
  checkDeliverability,
  inboxCheckTemplate,
  type DeliverabilityInput,
} from "./deliverability";

const base: DeliverabilityInput = {
  subject: "A track I thought you'd like",
  body: "Hi Mara,\n\nI thought this might fit your next set.\n{{listen_link}}\n\nThanks",
  template: {
    subject: "A track for {{first_name}}",
    body: "Hi {{first_name}},\n\nI thought this might fit your next set.\n{{listen_link}}",
  },
  sender: {
    fromEmail: "artist@example.com",
    provider: "custom",
    dailyCap: 50,
    paceMinSeconds: 30,
    newlyConnected: false,
  },
  appUrl: "https://listen.linktrack.app",
  listUnsubscribeHeader: false,
  optOutLine: "Not for you? Let me know here: {{unsubscribe_url}}",
  campaignMessageCount: 1,
};

function report(overrides: Partial<DeliverabilityInput> = {}) {
  return checkDeliverability({ ...base, ...overrides });
}

function findings(overrides: Partial<DeliverabilityInput> = {}) {
  return report(overrides).findings.map(({ id }) => id);
}

describe("checkDeliverability", () => {
  it("finds enabled one-click headers and offers the account-level fix", () => {
    const result = report({ listUnsubscribeHeader: true });
    expect(result.findings).toContainEqual({
      id: "unsubscribe_header",
      severity: "medium",
      part: "sender",
      fix: "turn_off_header",
    });
  });

  it("accepts a soft footer but flags marketing opt-out language", () => {
    expect(
      findings({ optOutLine: "Not for you? Let me know here: {{unsubscribe_url}}" }),
    ).not.toContain("footer_wording");
    expect(
      findings({ optOutLine: "Unsubscribe from future emails: {{unsubscribe_url}}" }),
    ).toContain("footer_wording");
  });

  it.each([
    ["promo words", "Exclusive premiere — out now!"],
    ["all caps", "NEW TRACK FOR YOU"],
    ["emoji", "A new tune 🎶"],
  ])("flags a promotional subject for %s", (_label, subject) => {
    expect(findings({ subject })).toContain("promo_subject");
  });

  it("does not flag an ordinary personal subject", () => {
    expect(findings({ subject: "A track for {{first_name}}" })).not.toContain("promo_subject");
  });

  it("flags long subjects and identical campaign subjects without personal fields", () => {
    const longSubject =
      "A thoughtful note about a new track that I think could be interesting for your next set";
    expect(findings({ subject: longSubject })).toContain("long_subject");
    expect(
      findings({ campaignMessageCount: 2, template: { ...base.template, subject: "A new track" } }),
    ).toContain("same_subject");
    expect(
      findings({
        campaignMessageCount: 2,
        template: { ...base.template, subject: "A track for {{first_name}}" },
      }),
    ).not.toContain("same_subject");
  });

  it("flags body text that does not address the recipient", () => {
    expect(
      findings({
        body: "This is a private track for you.\n{{listen_link}}",
        template: { ...base.template, body: "This is a private track for you.\n{{listen_link}}" },
      }),
    ).toContain("no_personalization");
    expect(findings({ recipientName: "Mara Example" })).not.toContain("no_personalization");
  });

  it("counts a rendered first name as addressing the recipient", () => {
    const followUp = {
      subject: "Re: Mara, a track for you",
      body: "Hi Mara,\n\nJust checking in.\n{{listen_link}}",
    };
    const rendered = { ...followUp, template: followUp, campaignMessageCount: 5 };
    const forMara = findings({ ...rendered, recipientName: "Mara Example" });
    expect(forMara).not.toContain("no_personalization");
    expect(forMara).not.toContain("same_subject");
    expect(findings({ ...rendered, recipientName: "Marabel Example" })).toEqual(
      expect.arrayContaining(["no_personalization", "same_subject"]),
    );
  });

  it("flags too many links, long bare URLs, and shorteners", () => {
    expect(
      findings({
        body: "Hi Mara, visit https://one.example.org, https://two.example.org and https://three.example.org",
      }),
    ).toContain("too_many_links");
    expect(
      findings({
        body: `Hi Mara, here is the detail: https://example.org/${"a".repeat(90)}`,
      }),
    ).toContain("bare_long_url");
    expect(findings({ body: "Hi Mara, https://bit.ly/abcd" })).toContain("shortened_url");
    expect(findings({ body: "Hi Mara, {{listen_link}}" })).not.toContain("shortened_url");
  });

  it.each(["http://music.example.org", "http://localhost:3000", "https://localhost"])(
    "flags a listening URL hosted at %s",
    (appUrl) => {
      expect(findings({ appUrl })).toContain("insecure_listen_link");
    },
  );

  it.each([
    "https://studio-demo.duckdns.org",
    "https://34-90-12-3.sslip.io",
    "https://studio.tail1234.ts.net",
  ])("flags listening links on the free shared address %s as a spam risk", (appUrl) => {
    expect(findings({ appUrl })).toContain("shared_link_domain");
  });

  it("flags a pasted link to a free shared address", () => {
    expect(findings({ body: "Hi Mara, also here: https://demo.duckdns.org/track" })).toContain(
      "shared_link_domain",
    );
    expect(findings({ body: "Hi Mara, also https://notduckdns.org/x" })).not.toContain(
      "shared_link_domain",
    );
  });

  it("does not flag a public HTTPS listening URL", () => {
    expect(findings({ appUrl: "https://listen.linktrack.app" })).not.toContain(
      "insecure_listen_link",
    );
    expect(findings({ appUrl: "https://listen.linktrack.app" })).not.toContain(
      "shared_link_domain",
    );
  });

  it("flags link-only copy, long bodies, marketing phrases, and repeated exclamation marks", () => {
    expect(
      findings({
        body: "https://music.example.org/l/••••••••",
        template: { ...base.template, body: "{{listen_link}}" },
      }),
    ).toContain("body_link_only");
    expect(findings({ body: "A".repeat(1801) })).toContain("body_too_long");
    expect(findings({ body: "Hi, click here before this limited time offer ends." })).toContain(
      "marketing_phrases",
    );
    expect(findings({ body: "Hi!!! This is great!!!!" })).toContain("many_exclamations");
  });

  it("flags risky sending limits and a large first send", () => {
    expect(
      findings({
        sender: { ...base.sender, provider: "gmail", dailyCap: 101 },
      }),
    ).toContain("high_daily_cap");
    expect(findings({ sender: { ...base.sender, paceMinSeconds: 29 } })).toContain("fast_pacing");
    expect(
      findings({
        campaignMessageCount: 21,
        sender: { ...base.sender, newlyConnected: true },
      }),
    ).toContain("large_first_send");
  });

  it("checks custom-domain DNS records only when results are supplied", () => {
    expect(
      findings({
        dnsRecords: { spf: "missing", dkim: "missing", dmarc: "missing" },
      }),
    ).toEqual(expect.arrayContaining(["missing_spf", "missing_dkim", "missing_dmarc"]));
    expect(
      findings({
        sender: { ...base.sender, provider: "gmail" },
        dnsRecords: { spf: "missing", dkim: "missing", dmarc: "missing" },
      }),
    ).not.toContain("missing_spf");
    expect(
      findings({
        dnsRecords: { spf: "error", dkim: "found", dmarc: "found" },
      }),
    ).toContain("dns_check_failed");
  });

  it("always includes the engagement tip and computes the overall level", () => {
    expect(findings()).toContain("engagement_tip");
    expect(report().level).toBe("looks_personal");
    expect(report({ listUnsubscribeHeader: true }).level).toBe("might_land_in_promotions");
    expect(report({ appUrl: "http://localhost:3000" }).level).toBe("looks_personal");
    expect(report({ sender: { ...base.sender, provider: "gmail", dailyCap: 101 } }).level).toBe(
      "risk_of_spam",
    );
  });
});

describe("inboxCheckTemplate", () => {
  const campaign = { subject: "A track for {{first_name}}", body: "Hi {{first_name}}" };

  it("checks an initial message against the campaign's template", () => {
    expect(
      inboxCheckTemplate(
        { kind: "initial", subject: "A track for Mara", body: "Hi Mara" },
        campaign,
      ),
    ).toBe(campaign);
  });

  it("checks a follow-up against its own text", () => {
    const followUp = { subject: "Re: A track", body: "Hey!!! Free download" };
    expect(inboxCheckTemplate({ kind: "follow_up", ...followUp }, campaign)).toEqual(followUp);
    expect(
      checkDeliverability({
        ...base,
        ...followUp,
        template: inboxCheckTemplate({ kind: "follow_up", ...followUp }, campaign),
      }).findings.map(({ id }) => id),
    ).toContain("no_personalization");
  });
});
