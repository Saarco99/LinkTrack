import { describe, expect, it } from "vitest";
import { fieldErrorsOf } from "@/lib/form";
import { supportEntryInputSchema } from "./support-log";

const CONTACT_ID = "4f1d7a3e-2b8c-4d5e-9f60-718293a4b5c6";

describe("supportEntryInputSchema", () => {
  it("accepts a contact, a kind, a date and an optional link", () => {
    expect(
      supportEntryInputSchema.parse({
        contactId: CONTACT_ID,
        kind: "radio",
        outlet: "Late Night Sessions",
        playedOn: "2026-12-12",
        url: "https://radio.example.com/shows/late-night",
      }),
    ).toEqual({
      contactId: CONTACT_ID,
      kind: "radio",
      outlet: "Late Night Sessions",
      playedOn: "2026-12-12",
      url: "https://radio.example.com/shows/late-night",
    });
  });

  it("accepts a typed name instead of a contact", () => {
    expect(
      supportEntryInputSchema.parse({
        supporterName: "Juno Example",
        kind: "dj_set",
        playedOn: "2026-12-01",
      }),
    ).toMatchObject({ supporterName: "Juno Example" });
  });

  it("keeps the picked contact and drops a typed name sent with it", () => {
    const parsed = supportEntryInputSchema.parse({
      contactId: CONTACT_ID,
      supporterName: "Someone Else",
      kind: "other",
      playedOn: "2026-12-01",
    });
    expect(parsed.contactId).toBe(CONTACT_ID);
    expect(parsed.supporterName).toBeUndefined();
  });

  it("asks who played it when neither a contact nor a name is given", () => {
    const result = supportEntryInputSchema.safeParse({ kind: "chart", playedOn: "2026-12-01" });
    expect(result.success).toBe(false);
    if (!result.success)
      expect(fieldErrorsOf(result.error)).toEqual({ supporterName: "whoRequired" });
  });

  it("refuses an unknown kind, a bad date and a link that is not http(s)", () => {
    const result = supportEntryInputSchema.safeParse({
      supporterName: "Juno Example",
      kind: "billboard",
      playedOn: "12/01/2026",
      url: "javascript:alert(1)",
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(fieldErrorsOf(result.error)).toEqual({
        kind: "invalidChoice",
        playedOn: "invalidDate",
        url: "invalidUrl",
      });
    }
  });

  it("refuses a malformed contact id", () => {
    const result = supportEntryInputSchema.safeParse({
      contactId: "not-a-uuid",
      kind: "radio",
      playedOn: "2026-12-01",
    });
    expect(result.success).toBe(false);
  });

  it("requires a date", () => {
    const result = supportEntryInputSchema.safeParse({
      supporterName: "Juno Example",
      kind: "radio",
    });
    expect(result.success).toBe(false);
    if (!result.success)
      expect(fieldErrorsOf(result.error)).toMatchObject({ playedOn: "required" });
  });
});
