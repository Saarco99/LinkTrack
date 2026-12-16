import { describe, expect, it } from "vitest";
import {
  optOutLineSchema,
  optOutLineToStore,
  optOutLineWith,
  resolveOptOutLine,
  UNSUBSCRIBE_URL_PLACEHOLDER,
} from "./deliverability-settings";

const DEFAULT_LINE = optOutLineWith("Not for you? Let me know here:");

describe("opt-out wording defaults", () => {
  it("puts the link placeholder on its own line after the translated sentence", () => {
    expect(DEFAULT_LINE).toBe(`Not for you? Let me know here:\n${UNSUBSCRIBE_URL_PLACEHOLDER}`);
  });

  it("uses the translated default when the workspace has no wording of its own", () => {
    expect(resolveOptOutLine(null, DEFAULT_LINE)).toBe(DEFAULT_LINE);
    const own = `Rather not hear from me?\n${UNSUBSCRIBE_URL_PLACEHOLDER}`;
    expect(resolveOptOutLine(own, DEFAULT_LINE)).toBe(own);
  });

  it("stores the default as null, so it keeps following the translation", () => {
    expect(optOutLineToStore(DEFAULT_LINE, DEFAULT_LINE)).toBeNull();
    const own = `Rather not hear from me?\n${UNSUBSCRIBE_URL_PLACEHOLDER}`;
    expect(optOutLineToStore(own, DEFAULT_LINE)).toBe(own);
  });
});

describe("optOutLineSchema", () => {
  it("accepts the safe default and custom wording with one required link placeholder", () => {
    expect(optOutLineSchema.parse(DEFAULT_LINE)).toBe(DEFAULT_LINE);
    expect(
      optOutLineSchema.parse(`If you'd rather not hear from me:\n${UNSUBSCRIBE_URL_PLACEHOLDER}`),
    ).toContain(UNSUBSCRIBE_URL_PLACEHOLDER);
  });

  it("normalizes browser-submitted Windows line endings", () => {
    const submitted = `If you'd rather not hear from me:\r\n${UNSUBSCRIBE_URL_PLACEHOLDER}`;
    expect(optOutLineSchema.parse(submitted)).toBe(
      `If you'd rather not hear from me:\n${UNSUBSCRIBE_URL_PLACEHOLDER}`,
    );
  });

  it("rejects wording that removes or duplicates the opt-out link", () => {
    expect(optOutLineSchema.safeParse("Not for you? Let me know here.").success).toBe(false);
    expect(
      optOutLineSchema.safeParse(`${UNSUBSCRIBE_URL_PLACEHOLDER}\n${UNSUBSCRIBE_URL_PLACEHOLDER}`)
        .success,
    ).toBe(false);
  });

  it("rejects control characters other than line breaks and overlong copy", () => {
    expect(optOutLineSchema.safeParse(`Hi\u0000\n${UNSUBSCRIBE_URL_PLACEHOLDER}`).success).toBe(
      false,
    );
    expect(
      optOutLineSchema.safeParse(`${"a".repeat(241)}\n${UNSUBSCRIBE_URL_PLACEHOLDER}`).success,
    ).toBe(false);
  });
});
