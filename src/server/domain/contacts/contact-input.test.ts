import { describe, expect, expectTypeOf, it } from "vitest";
import type {
  contact,
  contactRole,
  contactTier,
  DeliveryChannel,
} from "@/server/db/schema/contacts";
import { parseContactInput, type ContactInput } from "./contact-input";
import {
  contactLimits,
  type ContactChannel,
  type ContactRole,
  type ContactTier,
} from "./contact-options";

const minimal = { name: "Nova Lights", email: "nova@example.com" };

function errorsOf(input: unknown) {
  const result = parseContactInput(input);
  return result.ok ? [] : result.errors;
}

describe("contact input types", () => {
  it("match the database enums and insert columns", () => {
    expectTypeOf<ContactRole>().toEqualTypeOf<(typeof contactRole.enumValues)[number]>();
    expectTypeOf<ContactTier>().toEqualTypeOf<(typeof contactTier.enumValues)[number]>();
    expectTypeOf<ContactChannel>().toEqualTypeOf<DeliveryChannel>();
    expectTypeOf<ContactInput>().toExtend<Omit<typeof contact.$inferInsert, "workspaceId">>();
  });
});

describe("parseContactInput", () => {
  it("fills defaults for a minimal contact", () => {
    expect(parseContactInput(minimal)).toEqual({
      ok: true,
      contact: {
        name: "Nova Lights",
        alias: null,
        role: "other",
        email: "nova@example.com",
        emailNormalized: "nova@example.com",
        soundcloudUrl: null,
        soundcloudUrlNormalized: null,
        trackstackInboxUrl: null,
        instagramHandle: null,
        whatsappNumber: null,
        country: null,
        timezone: null,
        genres: [],
        tags: [],
        tier: null,
        preferredChannel: null,
        labelDemoPolicy: null,
        notes: null,
        doNotContact: false,
      },
    });
  });

  it("normalizes every field of a full contact", () => {
    const result = parseContactInput({
      name: "  Kai   Rivers ",
      alias: " DJ Kai ",
      role: "Label",
      email: "Kai.Rivers@Example.com",
      soundcloudUrl: "https://m.soundcloud.com/Kai-Rivers/?si=abc",
      trackstackInboxUrl: "https://kai-rivers.tstack.link",
      instagramHandle: "@Kai.Rivers",
      whatsappNumber: "+31 6 1234 5678",
      country: "nl",
      timezone: "europe/amsterdam",
      genres: "Techno, Minimal;techno",
      tags: ["Promo List", "promo list", "A&R"],
      tier: "a",
      preferredChannel: "Sound Cloud",
      labelDemoPolicy: "Private links only.\r\nNo attachments.",
      notes: "  Met at a showcase.  ",
      doNotContact: "no",
      workspaceId: "6f1c1c1e-0000-4000-8000-000000000002",
    });
    expect(result).toEqual({
      ok: true,
      contact: {
        name: "Kai Rivers",
        alias: "DJ Kai",
        role: "label",
        email: "Kai.Rivers@Example.com",
        emailNormalized: "kai.rivers@example.com",
        soundcloudUrl: "https://soundcloud.com/kai-rivers",
        soundcloudUrlNormalized: "https://soundcloud.com/kai-rivers",
        trackstackInboxUrl: "https://tstack.link/kai-rivers",
        instagramHandle: "kai.rivers",
        whatsappNumber: "+31612345678",
        country: "NL",
        timezone: "Europe/Amsterdam",
        genres: ["techno", "minimal"],
        tags: ["promo list", "a&r"],
        tier: "A",
        preferredChannel: "soundcloud",
        labelDemoPolicy: "Private links only.\nNo attachments.",
        notes: "Met at a showcase.",
        doNotContact: false,
      },
    });
  });

  it("treats blank strings and null as not set", () => {
    const result = parseContactInput({
      ...minimal,
      alias: "  ",
      role: "",
      soundcloudUrl: "",
      trackstackInboxUrl: null,
      country: " ",
      tier: "",
      genres: "",
      tags: [" ", ""],
      notes: "\n",
      doNotContact: "",
    });
    expect(result).toMatchObject({
      ok: true,
      contact: {
        alias: null,
        role: "other",
        soundcloudUrl: null,
        trackstackInboxUrl: null,
        country: null,
        tier: null,
        genres: [],
        tags: [],
        notes: null,
        doNotContact: false,
      },
    });
  });

  it.each([
    ["a SoundCloud profile", { soundcloudUrl: "soundcloud.com/nova-lights" }],
    ["a Trackstack inbox", { trackstackInboxUrl: "tstack.link/nova-lights" }],
  ])("accepts %s as the only channel", (_, channel) => {
    expect(parseContactInput({ name: "Nova Lights", ...channel }).ok).toBe(true);
  });

  it("requires a name", () => {
    expect(errorsOf({ ...minimal, name: "  " })).toEqual([{ field: "name", code: "required" }]);
    expect(errorsOf({ email: "nova@example.com" })).toEqual([{ field: "name", code: "required" }]);
  });

  it("requires a channel", () => {
    expect(errorsOf({ name: "Nova Lights", country: "DE" })).toEqual([
      { field: "form", code: "no_channel" },
    ]);
  });

  it("takes an Instagram handle alone as a channel", () => {
    expect(
      parseContactInput({
        name: "Nova Lights",
        instagramHandle: "@Nova.Lights",
        preferredChannel: "instagram",
      }),
    ).toMatchObject({
      ok: true,
      contact: { instagramHandle: "nova.lights", preferredChannel: "instagram" },
    });
  });

  it("reports a broken channel once instead of also saying there is no channel", () => {
    expect(errorsOf({ name: "Nova Lights", email: "nova@" })).toEqual([
      { field: "email", code: "invalid_email" },
    ]);
  });

  it("reports every problem in one pass", () => {
    expect(errorsOf({ name: "", country: "Germany", tier: "D" })).toEqual([
      { field: "name", code: "required" },
      { field: "country", code: "invalid_country" },
      { field: "tier", code: "invalid_option" },
      { field: "form", code: "no_channel" },
    ]);
  });

  it("requires an address for the preferred channel", () => {
    expect(errorsOf({ ...minimal, preferredChannel: "trackstack" })).toEqual([
      { field: "preferredChannel", code: "channel_address_missing" },
    ]);
    expect(parseContactInput({ ...minimal, preferredChannel: "E-mail" })).toMatchObject({
      ok: true,
      contact: { preferredChannel: "email" },
    });
  });

  it("passes normalizer codes through per field", () => {
    expect(
      errorsOf({
        ...minimal,
        soundcloudUrl: "https://on.soundcloud.com/AbC123",
        trackstackInboxUrl: "https://tstack.link/t/nova/track",
        instagramHandle: "https://www.instagram.com/p/AbC123/",
        timezone: "EST",
      }),
    ).toEqual([
      { field: "soundcloudUrl", code: "short_link" },
      { field: "trackstackInboxUrl", code: "not_an_inbox" },
      { field: "instagramHandle", code: "not_a_profile" },
      { field: "timezone", code: "invalid_timezone" },
    ]);
  });

  it.each([
    ["name", "x".repeat(contactLimits.name + 1)],
    ["alias", "x".repeat(contactLimits.alias + 1)],
    ["notes", "x".repeat(contactLimits.notes + 1)],
    ["labelDemoPolicy", "x".repeat(contactLimits.labelDemoPolicy + 1)],
    ["tags", ["x".repeat(contactLimits.tags.maxLength + 1)]],
  ])("refuses a %s over its limit", (field, value) => {
    expect(errorsOf({ ...minimal, [field]: value })).toEqual([{ field, code: "too_long" }]);
  });

  it("refuses more genres than the limit", () => {
    const genres = Array.from({ length: contactLimits.genres.maxItems + 1 }, (_, i) => `g${i}`);
    expect(errorsOf({ ...minimal, genres })).toEqual([{ field: "genres", code: "too_many" }]);
  });

  it("splits array items on separators so stored tags never contain one", () => {
    expect(parseContactInput({ ...minimal, tags: ["techno, house"] })).toMatchObject({
      ok: true,
      contact: { tags: ["techno", "house"] },
    });
  });

  it.each([
    [true, true],
    ["on", true],
    ["Yes", true],
    ["x", true],
    ["1", true],
    [false, false],
    ["off", false],
    ["N", false],
    [undefined, false],
  ])("reads doNotContact %j as %s", (value, expected) => {
    expect(parseContactInput({ ...minimal, doNotContact: value })).toMatchObject({
      ok: true,
      contact: { doNotContact: expected },
    });
  });

  it("refuses an unknown doNotContact value and an unknown role", () => {
    expect(errorsOf({ ...minimal, doNotContact: "maybe", role: "promoter" })).toEqual([
      { field: "role", code: "invalid_option" },
      { field: "doNotContact", code: "invalid_option" },
    ]);
  });

  it("maps wrong types to a generic code without echoing the value", () => {
    expect(errorsOf({ ...minimal, name: 42, tags: [1] })).toEqual([
      { field: "name", code: "invalid" },
      { field: "tags", code: "invalid" },
    ]);
    expect(errorsOf("nova@example.com")).toEqual([{ field: "form", code: "invalid" }]);
    expect(errorsOf(null)).toEqual([{ field: "form", code: "invalid" }]);
  });

  it("drops keys that are not editable contact fields", () => {
    expect(
      parseContactInput({ ...minimal, id: "x", workspaceId: "y", archivedAt: "2026-01-01" }),
    ).toEqual(parseContactInput(minimal));
  });
});

describe("a WhatsApp number", () => {
  it("is a way to reach someone by itself, and can be the preferred one", () => {
    expect(
      parseContactInput({
        name: "Nova Lights",
        whatsappNumber: "+44 7700 900123",
        preferredChannel: "WhatsApp",
      }),
    ).toMatchObject({
      ok: true,
      contact: { whatsappNumber: "+447700900123", preferredChannel: "whatsapp" },
    });
  });

  it("is read with the contact's country when it has no country code", () => {
    expect(
      parseContactInput({ name: "Nova", whatsappNumber: "07700 900123", country: "uk" }),
    ).toMatchObject({ ok: true, contact: { whatsappNumber: "+447700900123", country: "GB" } });
  });

  it("reads a number for the country picked next to it, not the one they live in", () => {
    const number = (whatsappCountry: string, country: string, whatsappNumber = "7700 900123") => {
      const result = parseContactInput({ name: "Nova", whatsappNumber, whatsappCountry, country });
      return result.ok ? result.contact : result.errors;
    };
    expect(number("GB", "DE")).toMatchObject({ whatsappNumber: "+447700900123", country: "DE" });
    // Picking a code says nothing about where they live.
    expect(number("GB", "")).toMatchObject({ whatsappNumber: "+447700900123", country: null });
    expect(number("GB", "GB", "+1 212 555 0123")).toMatchObject({ whatsappNumber: "+12125550123" });
    // Not from the list: as if nothing was picked.
    expect(number("Atlantis", "GB")).toMatchObject({ whatsappNumber: "+447700900123" });
    expect(number("GB", "GB")).not.toHaveProperty("whatsappCountry");
  });

  it("gives one precise error when it cannot be read", () => {
    expect(errorsOf({ name: "Nova", whatsappNumber: "07700 900123" })).toEqual([
      { field: "whatsappNumber", code: "phone_needs_country" },
    ]);
    expect(errorsOf({ ...minimal, whatsappNumber: "+44 77" })).toEqual([
      { field: "whatsappNumber", code: "invalid_phone" },
    ]);
    expect(errorsOf({ ...minimal, whatsappNumber: "1".repeat(101) })).toEqual([
      { field: "whatsappNumber", code: "too_long" },
    ]);
    // The country is wrong too: both are said, and nothing throws.
    expect(errorsOf({ name: "Nova", whatsappNumber: "07700 900123", country: "Atlantis" })).toEqual(
      [
        { field: "country", code: "invalid_country" },
        { field: "whatsappNumber", code: "phone_needs_country" },
      ],
    );
  });
});
