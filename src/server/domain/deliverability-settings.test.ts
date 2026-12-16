import { describe, expect, it } from "vitest";
import {
  DEFAULT_OPT_OUT_LINE,
  optOutLineSchema,
  UNSUBSCRIBE_URL_PLACEHOLDER,
} from "./deliverability-settings";

describe("optOutLineSchema", () => {
  it("accepts the safe default and custom wording with one required link placeholder", () => {
    expect(optOutLineSchema.parse(DEFAULT_OPT_OUT_LINE)).toBe(DEFAULT_OPT_OUT_LINE);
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
