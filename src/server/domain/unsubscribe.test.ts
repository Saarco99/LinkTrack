import { describe, expect, it } from "vitest";
import { generateListenToken } from "@/server/crypto/tokens";
import { LISTEN_LINK_MASK } from "./merge-fields";
import {
  appendOptOutFooter,
  listUnsubscribeHeaders,
  oneClickUnsubscribeUrl,
  optOutPageUrl,
} from "./unsubscribe";

const APP_URL = "https://promo.example.com";
const token = generateListenToken().token;

describe("opt-out URLs", () => {
  it("sit under the recipient's listening link", () => {
    expect(optOutPageUrl(APP_URL, token)).toBe(`${APP_URL}/l/${token}/opt-out`);
    expect(oneClickUnsubscribeUrl(APP_URL, token)).toBe(`${APP_URL}/l/${token}/unsubscribe`);
  });

  it("keep a path prefix and drop a trailing slash", () => {
    expect(optOutPageUrl("https://example.com/promo/", token)).toBe(
      `https://example.com/promo/l/${token}/opt-out`,
    );
  });

  it("show the mask in previews", () => {
    expect(optOutPageUrl(APP_URL, LISTEN_LINK_MASK)).toBe(`${APP_URL}/l/••••••••/opt-out`);
  });
});

describe("listUnsubscribeHeaders", () => {
  it("names the one-click URL in angle brackets and adds the RFC 8058 header", () => {
    expect(listUnsubscribeHeaders(APP_URL, token)).toEqual({
      ok: true,
      headers: {
        "List-Unsubscribe": `<${APP_URL}/l/${token}/unsubscribe>`,
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      },
    });
  });

  it("leaves out one-click over plain http, which RFC 8058 does not allow", () => {
    expect(listUnsubscribeHeaders("http://localhost:3000/", token)).toEqual({
      ok: true,
      headers: { "List-Unsubscribe": `<http://localhost:3000/l/${token}/unsubscribe>` },
    });
  });

  it("refuses a masked or malformed token", () => {
    for (const bad of [LISTEN_LINK_MASK, "", `${token}x`, `${token.slice(0, 21)}\n`]) {
      expect(listUnsubscribeHeaders(APP_URL, bad)).toEqual({ ok: false, error: "invalid_token" });
    }
  });

  it("refuses an app URL that would break or inject a header", () => {
    for (const bad of [
      "https://example.com>, <https://attacker.example",
      "https://example.com\r\nBcc: someone@example.com",
      "ftp://example.com",
      "example.com",
    ]) {
      expect(listUnsubscribeHeaders(bad, token)).toEqual({
        ok: false,
        error: "invalid_app_url",
      });
    }
  });
});

describe("appendOptOutFooter", () => {
  const notice = "Prefer not to receive messages like this? Opt out here:";
  const url = optOutPageUrl(APP_URL, token);

  it("adds the notice and the link on its own line after a blank line", () => {
    expect(appendOptOutFooter("Hi Avery,\n\nNova\n\n", { notice, url, mailingAddress: null })).toBe(
      `Hi Avery,\n\nNova\n\n${notice}\n${url}`,
    );
  });

  it("adds the mailing address when set, one line per line, blanks dropped", () => {
    expect(
      appendOptOutFooter("Hi", {
        notice,
        url,
        mailingAddress: "  Nova Lights Music\r\n\r\n1 Example Street \n10115 Berlin  ",
      }),
    ).toBe(`Hi\n\n${notice}\n${url}\nNova Lights Music\n1 Example Street\n10115 Berlin`);
  });

  it("leaves out a blank mailing address", () => {
    expect(appendOptOutFooter("Hi", { notice, url, mailingAddress: " \n " })).toBe(
      `Hi\n\n${notice}\n${url}`,
    );
  });
});
