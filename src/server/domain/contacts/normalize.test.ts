import { describe, expect, it } from "vitest";
import { countryCodes } from "./countries";
import {
  normalizeCountry,
  normalizeEmail,
  normalizeInstagramHandle,
  normalizeLabels,
  normalizeMultilineText,
  normalizeSingleLineText,
  normalizeSoundCloudUrl,
  normalizeTimezone,
  normalizeTrackstackInboxUrl,
  splitLabelList,
} from "./normalize";

describe("normalizeSingleLineText", () => {
  it("joins lines, collapses spaces and drops control characters", () => {
    expect(normalizeSingleLineText("  Nova\u0000 \t Lights\r\n(Live)  ")).toBe(
      "Nova Lights (Live)",
    );
  });

  it("composes decomposed accents so the same name compares equal", () => {
    expect(normalizeSingleLineText("Réna")).toBe("Réna");
  });
});

describe("normalizeMultilineText", () => {
  it("keeps line breaks and tabs, unifies CRLF and drops other control characters", () => {
    expect(normalizeMultilineText("  Line one\r\nLine\ttwo\rthree\u0007 \n")).toBe(
      "Line one\nLine\ttwo\nthree",
    );
  });
});

describe("normalizeEmail", () => {
  it("trims, keeps the written address for delivery and lowercases the key", () => {
    expect(normalizeEmail("  Nova.Lights@Example.COM ")).toEqual({
      ok: true,
      value: { address: "Nova.Lights@Example.COM", normalized: "nova.lights@example.com" },
    });
  });

  it.each([
    ["dots", "dj.nova@example.com", "dj.nova@example.com"],
    ["+tags", "Promos+Label@example.com", "promos+label@example.com"],
  ])("keeps %s, which are different mailboxes on most providers", (_, input, normalized) => {
    expect(normalizeEmail(input)).toMatchObject({ ok: true, value: { normalized } });
  });

  it.each([
    ["a display name", "Nova Lights <Nova@Example.com>"],
    ["a mailto link", "mailto:Nova@Example.com"],
    ["a mailto link with a subject", "MAILTO:Nova@Example.com?subject=Demo"],
  ])("extracts the address from %s", (_, input) => {
    expect(normalizeEmail(input)).toEqual({
      ok: true,
      value: { address: "Nova@Example.com", normalized: "nova@example.com" },
    });
  });

  it.each([
    "",
    "nova",
    "nova@",
    "@example.com",
    "nova@example",
    "nova lights@example.com",
    "nova@@example.com",
    "nova..lights@example.com",
    ".nova@example.com",
    "nova@example..com",
    "nova@example.com, kai@example.com",
    "Nova <nova@example.com",
  ])("refuses %j", (input) => {
    expect(normalizeEmail(input)).toEqual({ ok: false, error: "invalid_email" });
  });

  it("refuses a local part longer than 64 characters", () => {
    expect(normalizeEmail(`${"a".repeat(65)}@example.com`)).toEqual({
      ok: false,
      error: "invalid_email",
    });
    expect(normalizeEmail(`${"a".repeat(64)}@example.com`).ok).toBe(true);
  });

  it("refuses an address longer than 254 characters", () => {
    const domain = ["d", "e", "f", "g"].map((letter) => letter.repeat(63)).join(".");
    expect(normalizeEmail(`nova@${domain}.com`)).toEqual({ ok: false, error: "too_long" });
  });
});

describe("normalizeSoundCloudUrl", () => {
  it.each([
    "soundcloud.com/nova-lights",
    "https://soundcloud.com/nova-lights",
    "http://soundcloud.com/nova-lights",
    "https://www.soundcloud.com/nova-lights",
    "https://m.soundcloud.com/nova-lights/",
    "HTTPS://SoundCloud.com/Nova-Lights",
    "https://soundcloud.com/nova-lights?utm_source=clipboard&si=abc123",
    "https://soundcloud.com/nova-lights#tracks",
    "  soundcloud.com/nova-lights/  ",
    "nova-lights",
    "@Nova-Lights",
  ])("canonicalizes %j", (input) => {
    expect(normalizeSoundCloudUrl(input)).toEqual({
      ok: true,
      value: "https://soundcloud.com/nova-lights",
    });
  });

  it.each(["tracks", "popular-tracks", "albums", "sets", "reposts", "likes", "followers"])(
    "reduces the profile's %s tab to the profile",
    (tab) => {
      expect(normalizeSoundCloudUrl(`https://soundcloud.com/nova_lights/${tab}`)).toEqual({
        ok: true,
        value: "https://soundcloud.com/nova_lights",
      });
    },
  );

  it.each([
    ["a track", "https://soundcloud.com/nova-lights/midnight-drive"],
    ["a secret track link", "https://soundcloud.com/nova-lights/midnight-drive/s-AbCdEf123"],
    ["a set", "https://soundcloud.com/nova-lights/sets/summer-promos"],
    ["the home page", "https://soundcloud.com/"],
    ["a SoundCloud page", "https://soundcloud.com/discover"],
    ["a bare SoundCloud page name", "upload"],
  ])("refuses %s as not a profile", (_, input) => {
    expect(normalizeSoundCloudUrl(input)).toEqual({ ok: false, error: "not_a_profile" });
  });

  it("returns a distinct code for on.soundcloud.com short links instead of fetching them", () => {
    expect(normalizeSoundCloudUrl("https://on.soundcloud.com/AbC123xyz")).toEqual({
      ok: false,
      error: "short_link",
    });
  });

  it.each([
    "https://soundcloud.example.com/nova-lights",
    "https://example.com/nova-lights",
    "https://api.soundcloud.com/users/123",
    "soundcloud.com.example.com/nova-lights",
    "nova.lights",
  ])("refuses other hosts: %j", (input) => {
    expect(normalizeSoundCloudUrl(input)).toEqual({ ok: false, error: "invalid_host" });
  });

  it.each([
    "ftp://soundcloud.com/nova-lights",
    "javascript:alert(1)",
    "https://user:secret@soundcloud.com/nova-lights",
    "https://soundcloud.com:8443/nova-lights",
    "soundcloud.com/nova lights",
    "",
  ])("refuses %j as an invalid URL", (input) => {
    expect(normalizeSoundCloudUrl(input)).toEqual({ ok: false, error: "invalid_url" });
  });

  it.each(["https://soundcloud.com/nova%20lights", "https://soundcloud.com/növa"])(
    "refuses a permalink with characters SoundCloud does not allow: %j",
    (input) => {
      expect(normalizeSoundCloudUrl(input)).toEqual({ ok: false, error: "invalid_username" });
    },
  );
});

describe("normalizeTrackstackInboxUrl", () => {
  it.each([
    "https://nova-lights.tstack.link",
    "https://Nova-Lights.tstack.link/",
    "nova-lights.tstack.link",
    "tstack.link/nova-lights",
    "https://www.tstack.link/Nova-Lights?ref=bio",
    "https://tstack.app/nova-lights",
    "https://tstack.app/nova-lights/send",
    "https://tstack.app/nova-lights/embed/send?isDarkMode=false",
  ])("canonicalizes %j to the submission link", (input) => {
    expect(normalizeTrackstackInboxUrl(input)).toEqual({
      ok: true,
      value: "https://tstack.link/nova-lights",
    });
  });

  it.each([
    ["a shared track", "https://tstack.link/t/nova-lights/midnight-drive"],
    ["a shared playlist", "https://tstack.link/p/abc123"],
    ["a reserved path", "https://tstack.link/t"],
    ["the bare host", "https://tstack.link/"],
    ["a subdomain with a path", "https://nova-lights.tstack.link/t/midnight-drive"],
    ["another tstack.app page", "https://tstack.app/nova-lights/settings"],
  ])("refuses %s as not an inbox", (_, input) => {
    expect(normalizeTrackstackInboxUrl(input)).toEqual({ ok: false, error: "not_an_inbox" });
  });

  it.each(["https://trackstack.example.com/nova", "https://example.com/nova", "nova-lights"])(
    "refuses other hosts: %j",
    (input) => {
      expect(normalizeTrackstackInboxUrl(input)).toEqual({ ok: false, error: "invalid_host" });
    },
  );

  it.each(["https://a.b.tstack.link", "https://tstack.link/nova.lights"])(
    "refuses a handle that cannot be a subdomain: %j",
    (input) => {
      expect(normalizeTrackstackInboxUrl(input)).toEqual({ ok: false, error: "invalid_handle" });
    },
  );

  it("refuses non-web URLs", () => {
    expect(normalizeTrackstackInboxUrl("mailto:nova@example.com")).toEqual({
      ok: false,
      error: "invalid_url",
    });
  });
});

describe("normalizeInstagramHandle", () => {
  it.each([
    "nova.lights",
    "@Nova.Lights",
    " @nova.lights ",
    "instagram.com/nova.lights",
    "https://www.instagram.com/Nova.Lights/",
    "https://m.instagram.com/nova.lights?igsh=abc123&utm_source=qr",
  ])("canonicalizes %j", (input) => {
    expect(normalizeInstagramHandle(input)).toEqual({ ok: true, value: "nova.lights" });
  });

  it.each([
    ["a post", "https://www.instagram.com/p/AbC123/"],
    ["a reel", "https://www.instagram.com/reel/AbC123/"],
    ["a profile sub-page", "https://www.instagram.com/nova.lights/reels/"],
    ["the bare host", "instagram.com"],
    ["a reserved name", "@explore"],
  ])("refuses %s as not a profile", (_, input) => {
    expect(normalizeInstagramHandle(input)).toEqual({ ok: false, error: "not_a_profile" });
  });

  it.each(["nova-lights", "nova lights", "@", "a".repeat(31), "növa"])(
    "refuses a handle with characters Instagram does not allow: %j",
    (input) => {
      expect(normalizeInstagramHandle(input)).toEqual({ ok: false, error: "invalid_handle" });
    },
  );

  it("refuses other hosts", () => {
    expect(normalizeInstagramHandle("https://example.com/nova.lights")).toEqual({
      ok: false,
      error: "invalid_host",
    });
  });
});

describe("normalizeCountry", () => {
  it.each([
    ["de", "DE"],
    [" Nl ", "NL"],
    ["UK", "GB"],
    ["xk", "XK"],
  ])("accepts %j as %s", (input, code) => {
    expect(normalizeCountry(input)).toEqual({ ok: true, value: code });
  });

  it.each(["EU", "ZZ", "SU", "XX", "DEU", "Germany", "D", ""])("refuses %j", (input) => {
    expect(normalizeCountry(input)).toEqual({ ok: false, error: "invalid_country" });
  });

  it("knows every assigned ISO 3166-1 code, each matching the database check", () => {
    expect(countryCodes.size).toBe(250);
    for (const code of countryCodes) expect(code).toMatch(/^[A-Z]{2}$/);
  });
});

describe("normalizeTimezone", () => {
  it.each([
    ["Europe/Berlin", "Europe/Berlin"],
    [" europe/berlin ", "Europe/Berlin"],
    ["America/Argentina/Buenos_Aires", "America/Buenos_Aires"],
    ["US/Eastern", "America/New_York"],
    ["UTC", "UTC"],
    ["utc", "UTC"],
    ["Etc/UTC", "UTC"],
  ])("accepts %j as %s", (input, zone) => {
    expect(normalizeTimezone(input)).toEqual({ ok: true, value: zone });
  });

  it.each(["Europe/Atlantis", "EST", "CET", "+01:00", "GMT+1", "Berlin", "", "Europe/Berlin/"])(
    "refuses %j",
    (input) => {
      expect(normalizeTimezone(input)).toEqual({ ok: false, error: "invalid_timezone" });
    },
  );
});

describe("splitLabelList", () => {
  it("splits on commas, semicolons, pipes and line breaks", () => {
    expect(splitLabelList("techno, house;Drum & Bass|minimal\nelectro")).toEqual([
      "techno",
      " house",
      "Drum & Bass",
      "minimal",
      "electro",
    ]);
  });
});

describe("normalizeLabels", () => {
  const limits = { maxItems: 3, maxLength: 10 };

  it("trims, lowercases, drops empties and de-duplicates in first-seen order", () => {
    expect(normalizeLabels([" Techno ", "", "House", "techno", "  ", "TECHNO"], limits)).toEqual({
      ok: true,
      value: ["techno", "house"],
    });
  });

  it("collapses inner whitespace so spacing variants are one label", () => {
    expect(normalizeLabels(["UK  Garage", "uk garage"], limits)).toEqual({
      ok: true,
      value: ["uk garage"],
    });
  });

  it("counts the limit after de-duplication", () => {
    expect(normalizeLabels(["a", "A", "b", "c"], limits)).toEqual({
      ok: true,
      value: ["a", "b", "c"],
    });
    expect(normalizeLabels(["a", "b", "c", "d"], limits)).toEqual({
      ok: false,
      error: "too_many",
    });
  });

  it("refuses a label over the length limit", () => {
    expect(normalizeLabels(["progressive house"], limits)).toEqual({
      ok: false,
      error: "too_long",
    });
  });
});
