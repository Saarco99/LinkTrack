import { describe, expect, it } from "vitest";
import { fieldErrorsOf } from "@/lib/form";
import { artistProfileInputSchema } from "./artist-profile";

describe("artistProfileInputSchema", () => {
  it("groups the links and leaves out blank ones", () => {
    expect(
      artistProfileInputSchema.parse({
        displayName: "Nova Lights",
        signature: "Nova",
        soundcloud: "https://soundcloud.com/nova-lights",
        bandcamp: "https://novalights.bandcamp.com",
        website: "http://nova.example.com",
      }),
    ).toEqual({
      displayName: "Nova Lights",
      bio: undefined,
      signature: "Nova",
      links: {
        soundcloud: "https://soundcloud.com/nova-lights",
        bandcamp: "https://novalights.bandcamp.com",
        website: "http://nova.example.com",
      },
    });
  });

  it("refuses a platform link that points somewhere else", () => {
    const result = artistProfileInputSchema.safeParse({
      displayName: "Nova Lights",
      soundcloud: "https://soundcloud.com.example.com/nova",
      instagram: "https://example.com/nova",
      spotify: "javascript:alert(1)",
      beatport: "https://www.beatport.com/artist/nova-lights/1",
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(fieldErrorsOf(result.error)).toEqual({
        soundcloud: "wrongHost",
        instagram: "wrongHost",
        spotify: "invalidUrl",
      });
    }
  });

  it("requires a display name", () => {
    const result = artistProfileInputSchema.safeParse({});
    expect(result.success).toBe(false);
    if (!result.success) expect(fieldErrorsOf(result.error)).toEqual({ displayName: "required" });
  });
});
