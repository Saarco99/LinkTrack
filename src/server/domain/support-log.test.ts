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

  // The link is shown on shared reports, which must never give audio away.
  it.each([
    "https://soundcloud.com/nova-lights/night-drive/s-SeCrEt42",
    "https://m.soundcloud.com/nova-lights/sets/promo/s-SeCrEt42?si=1",
    "https://soundcloud.com/nova-lights/night-drive?secret_token=s-SeCrEt42",
    "https://on.soundcloud.com/AbC123",
    "https://www.dropbox.com/scl/fi/abc/night-drive.wav?rlkey=key",
    "https://dl.dropboxusercontent.com/scl/fi/abc/night-drive.wav",
    "https://app.example.com/l/AbCdEfGhIjKlMnOpQrStUg",
    "https://app.example.com//l/AbCdEfGhIjKlMnOpQrStUg",
    "https://app.example.com/l/AbCdEfGhIjKlMnOpQrStUg.",
    "https://user:pass@radio.example.com/show",
  ])("refuses the private or short link %s", (url) => {
    const result = supportEntryInputSchema.safeParse({
      supporterName: "Juno Example",
      kind: "radio",
      playedOn: "2026-12-01",
      url,
    });
    expect(result.success).toBe(false);
    if (!result.success) expect(fieldErrorsOf(result.error)).toEqual({ url: "privateLink" });
  });

  it.each([
    "https://soundcloud.com/mara-example/saturday-mix",
    "https://www.mixcloud.com/mara-example/late-night/",
    "https://radio.example.com/l/listings",
  ])("accepts the public link %s", (url) => {
    expect(
      supportEntryInputSchema.parse({
        supporterName: "Juno Example",
        kind: "radio",
        playedOn: "2026-12-01",
        url,
      }).url,
    ).toBe(url);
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
