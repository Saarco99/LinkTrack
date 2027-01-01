import { describe, expect, it } from "vitest";
import { contactLimits } from "./contact-options";
import { mergeContactRecords, type MergeableContact } from "./merge";

function contact(overrides: Partial<MergeableContact> = {}): MergeableContact {
  return {
    name: "Nova Lights",
    alias: null,
    role: "other",
    email: null,
    emailNormalized: null,
    soundcloudUrl: null,
    soundcloudUrlNormalized: null,
    soundcloudAvatarUrl: null,
    trackstackInboxUrl: null,
    instagramHandle: null,
    whatsappNumber: null,
    country: null,
    genres: [],
    tags: [],
    tier: null,
    preferredChannel: null,
    labelDemoPolicy: null,
    notes: null,
    doNotContact: false,
    lastContactedAt: null,
    ...overrides,
  };
}

describe("mergeContactRecords", () => {
  it("keeps a bell that either of them had", () => {
    const bellSince = new Date("2027-01-01T12:00:00Z");
    expect(mergeContactRecords(contact(), contact({ bellSince })).bellSince).toEqual(bellSince);
    expect(mergeContactRecords(contact({ bellSince }), contact()).bellSince).toEqual(bellSince);
    expect(mergeContactRecords(contact(), contact()).bellSince).toBeNull();
  });

  it("keeps the kept contact's values and fills its blanks", () => {
    const merged = mergeContactRecords(
      contact({ name: "Nova", email: "Nova@example.com", emailNormalized: "nova@example.com" }),
      contact({
        name: "DJ Nova",
        alias: "Novi",
        role: "dj",
        email: "other@example.com",
        emailNormalized: "other@example.com",
        country: "DE",
        trackstackInboxUrl: "https://tstack.link/nova",
        whatsappNumber: "+447700900123",
      }),
    );
    expect(merged).toMatchObject({
      name: "Nova",
      whatsappNumber: "+447700900123",
      alias: "Novi",
      role: "dj",
      email: "Nova@example.com",
      emailNormalized: "nova@example.com",
      country: "DE",
      trackstackInboxUrl: "https://tstack.link/nova",
    });
  });

  it("moves an identifier with its key, and the picture with its profile", () => {
    const merged = mergeContactRecords(
      contact({ email: "nova@example.com", emailNormalized: "nova@example.com" }),
      contact({
        soundcloudUrl: "soundcloud.com/Nova",
        soundcloudUrlNormalized: "https://soundcloud.com/nova",
        soundcloudAvatarUrl: "https://i1.sndcdn.com/avatars-a-large.jpg",
      }),
    );
    expect(merged.soundcloudUrl).toBe("soundcloud.com/Nova");
    expect(merged.soundcloudUrlNormalized).toBe("https://soundcloud.com/nova");
    expect(merged.soundcloudAvatarUrl).toBe("https://i1.sndcdn.com/avatars-a-large.jpg");
  });

  it("does not pair one profile with the other's picture", () => {
    const merged = mergeContactRecords(
      contact({
        soundcloudUrl: "https://soundcloud.com/nova",
        soundcloudUrlNormalized: "https://soundcloud.com/nova",
      }),
      contact({
        soundcloudUrl: "https://soundcloud.com/novi",
        soundcloudUrlNormalized: "https://soundcloud.com/novi",
        soundcloudAvatarUrl: "https://i1.sndcdn.com/avatars-b-large.jpg",
      }),
    );
    expect(merged.soundcloudUrlNormalized).toBe("https://soundcloud.com/nova");
    expect(merged.soundcloudAvatarUrl).toBeNull();
  });

  it("combines lists and genres without repeats, within the limits", () => {
    const merged = mergeContactRecords(
      contact({ tags: ["techno", "berlin"], genres: ["techno"] }),
      contact({ tags: ["berlin", "radio"], genres: ["house"] }),
    );
    expect(merged.tags).toEqual(["techno", "berlin", "radio"]);
    expect(merged.genres).toEqual(["techno", "house"]);

    const many = (prefix: string) =>
      Array.from({ length: contactLimits.tags.maxItems }, (_, i) => `${prefix}${i}`);
    const full = mergeContactRecords(contact({ tags: many("a") }), contact({ tags: many("b") }));
    expect(full.tags).toEqual(many("a"));
  });

  it("keeps the stricter choices", () => {
    const merged = mergeContactRecords(
      contact({ doNotContact: false, tier: "C" }),
      contact({ doNotContact: true, tier: "A" }),
    );
    expect(merged.doNotContact).toBe(true);
    expect(merged.tier).toBe("A");
    expect(mergeContactRecords(contact({ tier: "B" }), contact()).tier).toBe("B");
  });

  it("keeps both notes and the latest contact date", () => {
    const merged = mergeContactRecords(
      contact({ notes: "Plays Sundays.", lastContactedAt: new Date("2026-01-01") }),
      contact({ notes: "Prefers WAV.", lastContactedAt: new Date("2026-06-01") }),
    );
    expect(merged.notes).toBe("Plays Sundays.\n\nPrefers WAV.");
    expect(merged.lastContactedAt).toEqual(new Date("2026-06-01"));
    expect(mergeContactRecords(contact({ notes: "Same" }), contact({ notes: "Same" })).notes).toBe(
      "Same",
    );
    expect(mergeContactRecords(contact(), contact({ notes: "Only" })).notes).toBe("Only");
  });
});
