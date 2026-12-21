import { describe, expect, it } from "vitest";
import { codeChallengeOf, sameState } from "./oauth";

describe("codeChallengeOf", () => {
  it("matches the example in RFC 7636, appendix B", () => {
    expect(codeChallengeOf("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe(
      "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    );
  });
});

describe("sameState", () => {
  it("accepts only the exact state", () => {
    expect(sameState("abc", "abc")).toBe(true);
    expect(sameState("abc", "abd")).toBe(false);
    expect(sameState("", "abc")).toBe(false);
  });
});
