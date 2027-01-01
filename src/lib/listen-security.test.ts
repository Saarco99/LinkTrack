import { describe, expect, it } from "vitest";
import { sentKeyOf } from "@/server/domain/sent-to-you";
import {
  joinPageCsp,
  listeningPageCsp,
  listenResponseHeaders,
  listenRouteKind,
  reportPageCsp,
} from "./listen-security";

const TOKEN = "AbCdEfGhIjKlMnOpQrStUv";

describe("listenRouteKind", () => {
  it("sorts listening requests into their rate-limit buckets", () => {
    expect(listenRouteKind("GET", `/l/${TOKEN}`)).toBe("page");
    expect(listenRouteKind("GET", `/l/${TOKEN}/privacy`)).toBe("page");
    expect(listenRouteKind("GET", `/l/${TOKEN}/opt-out`)).toBe("page");
    expect(listenRouteKind("POST", `/l/${TOKEN}`)).toBe("action");
    expect(listenRouteKind("POST", `/l/${TOKEN}/opt-out`)).toBe("action");
    expect(listenRouteKind("POST", `/l/${TOKEN}/beacon`)).toBe("beacon");
    for (const media of ["audio", "artwork", "download", "download/file"]) {
      expect(listenRouteKind("GET", `/l/${TOKEN}/${media}`)).toBe("media");
    }
  });

  it("sorts catalog requests into the same buckets", () => {
    expect(listenRouteKind("GET", `/c/${TOKEN}`)).toBe("page");
    expect(listenRouteKind("POST", `/c/${TOKEN}`)).toBe("action");
    expect(listenRouteKind("POST", `/c/${TOKEN}/beacon`)).toBe("beacon");
    for (const media of ["audio", "artwork", "download", "download/file"]) {
      expect(listenRouteKind("GET", `/c/${TOKEN}/${media}`)).toBe("media");
    }
  });

  it("does not let a write borrow the generous media or beacon budgets", () => {
    expect(listenRouteKind("POST", `/l/${TOKEN}/audio`)).toBe("action");
    expect(listenRouteKind("GET", `/l/${TOKEN}/beacon`)).toBe("page");
  });
});

describe("listenResponseHeaders", () => {
  const policy = (path: string) => listenResponseHeaders(path)["Referrer-Policy"];

  it("names the origin to this server on the opt-out pages only, and never the address to others", () => {
    for (const kind of ["l", "c"]) {
      expect(policy(`/${kind}/${TOKEN}/opt-out`)).toBe("same-origin");
      for (const path of ["", "/privacy", "/download", "/opt-out/more"]) {
        expect(policy(`/${kind}/${TOKEN}${path}`)).toBe("no-referrer");
      }
    }
    expect(policy(`/r/${TOKEN}/opt-out`)).toBe("no-referrer");
    expect(policy(`/r/${TOKEN}`)).toBe("no-referrer");
    // An invitation has a form as well.
    expect(policy(`/join/${TOKEN}`)).toBe("same-origin");
    expect(policy(`/join/${TOKEN}/more`)).toBe("no-referrer");
    // Opened from "Sent to you", where the id of the link stands for the token (ADR-0011).
    const sent = `/l/${sentKeyOf("3f0c9a52-7d1e-4b86-9a40-5c2b8e6f1d73")}`;
    expect(policy(`${sent}/opt-out`)).toBe("same-origin");
    expect(policy(sent)).toBe("no-referrer");
    expect(listenResponseHeaders(`/l/${TOKEN}/opt-out`)["X-Robots-Tag"]).toContain("noindex");
  });
});

describe("listeningPageCsp", () => {
  const directives = (csp: string) =>
    new Map(
      csp.split("; ").map((directive) => {
        const [name = "", ...values] = directive.split(" ");
        return [name, values];
      }),
    );

  it("allows scripts by nonce only, and SoundCloud as the one third party", () => {
    const csp = directives(listeningPageCsp("bm9uY2U=", { dev: false }));
    expect(csp.get("script-src")).toEqual([
      "'self'",
      "'nonce-bm9uY2U='",
      "'strict-dynamic'",
      "https://w.soundcloud.com",
    ]);
    expect(csp.get("frame-src")).toEqual(["https://w.soundcloud.com"]);
    for (const name of ["img-src", "media-src", "connect-src", "style-src", "font-src"]) {
      expect(csp.get(name)?.filter((value) => value.startsWith("http"))).toEqual([]);
    }
    expect(csp.get("frame-ancestors")).toEqual(["'none'"]);
    expect(csp.get("object-src")).toEqual(["'none'"]);
    expect(csp.get("style-src")).toEqual(["'self'", "'nonce-bm9uY2U='"]);
  });

  it("relaxes eval and inline styles only in development", () => {
    const csp = directives(listeningPageCsp("bm9uY2U=", { dev: true }));
    expect(csp.get("script-src")).toContain("'unsafe-eval'");
    expect(csp.get("style-src")).toContain("'unsafe-inline'");
    expect(listeningPageCsp("bm9uY2U=", { dev: false })).not.toContain("unsafe");
  });
});

describe("reportPageCsp", () => {
  const directives = (csp: string) =>
    new Map(
      csp.split("; ").map((directive) => {
        const [name = "", ...values] = directive.split(" ");
        return [name, values];
      }),
    );

  it("allows no third party at all, not even the SoundCloud widget", () => {
    const value = reportPageCsp("bm9uY2U=", { dev: false });
    expect(value).not.toContain("http");
    expect(value).not.toContain("unsafe");
    const csp = directives(value);
    expect(csp.get("script-src")).toEqual(["'self'", "'nonce-bm9uY2U='", "'strict-dynamic'"]);
    expect(csp.get("frame-src")).toEqual(["'none'"]);
    expect(csp.get("form-action")).toEqual(["'none'"]);
    expect(csp.get("frame-ancestors")).toEqual(["'none'"]);
  });

  it("relaxes eval and inline styles only in development", () => {
    const csp = directives(reportPageCsp("bm9uY2U=", { dev: true }));
    expect(csp.get("script-src")).toContain("'unsafe-eval'");
    expect(csp.get("style-src")).toContain("'unsafe-inline'");
  });
});

describe("joinPageCsp", () => {
  it("is the one of reports with its own form and sound, and still no third party", () => {
    const report = reportPageCsp("bm9uY2U=", { dev: false }).split("; ");
    const join = joinPageCsp("bm9uY2U=", { dev: false }).split("; ");
    expect(join.filter((directive) => !report.includes(directive))).toEqual([
      "media-src 'self' blob:",
      "form-action 'self'",
    ]);
  });
});
