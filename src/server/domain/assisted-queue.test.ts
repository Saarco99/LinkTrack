import { describe, expect, it } from "vitest";
import { generateListenToken } from "@/server/crypto/tokens";
import {
  ASSISTED_CHANNELS,
  INSTAGRAM_MESSAGE_LIMIT,
  contactAddressOn,
  assistedProfileUrl,
  directMessageLength,
  instagramProfileUrl,
  isAssistedChannel,
  renderAssistedText,
  tooLongForChannel,
} from "./assisted-queue";
import { optOutLineWith } from "./deliverability-settings";
import { LISTEN_LINK_MASK, renderForStorage } from "./merge-fields";

describe("isAssistedChannel", () => {
  it("is true for the channels the artist sends by hand", () => {
    expect(isAssistedChannel("soundcloud")).toBe(true);
    expect(isAssistedChannel("trackstack")).toBe(true);
    expect(isAssistedChannel("instagram")).toBe(true);
    expect(isAssistedChannel("whatsapp")).toBe(true);
    expect(isAssistedChannel("email")).toBe(false);
  });
});

describe("assistedProfileUrl", () => {
  it("opens the contact's current SoundCloud profile", () => {
    expect(
      assistedProfileUrl("soundcloud", {
        current: "https://soundcloud.com/Mara-Example/tracks",
        written: "https://soundcloud.com/old-name",
      }),
    ).toBe("https://soundcloud.com/mara-example");
  });

  it("falls back to the address the message was written for", () => {
    expect(
      assistedProfileUrl("trackstack", { current: null, written: "https://mara.tstack.link" }),
    ).toBe("https://tstack.link/mara");
  });

  it("opens the Instagram chat with the contact, by their normalized username", () => {
    expect(
      assistedProfileUrl("instagram", {
        current: "https://www.instagram.com/Mara.Example/?igsh=abc",
        written: "old.name",
      }),
    ).toBe("https://ig.me/m/mara.example");
    expect(assistedProfileUrl("instagram", { current: null, written: "@mara_example" })).toBe(
      "https://ig.me/m/mara_example",
    );
  });

  it("opens the WhatsApp chat with the number, digits only and without the message", () => {
    expect(
      assistedProfileUrl("whatsapp", { current: "+447700900123", written: "+447700900124" }),
    ).toBe("https://wa.me/447700900123");
    expect(assistedProfileUrl("whatsapp", { current: null, written: "+447700900124" })).toBe(
      "https://wa.me/447700900124",
    );
    // WhatsApp's help page asks for a 1 after Mexico's code.
    expect(assistedProfileUrl("whatsapp", { current: "+525512345678", written: null })).toBe(
      "https://wa.me/5215512345678",
    );
  });

  it("never returns another site or a script URL", () => {
    for (const value of ["javascript:alert(1)", "https://example.com/mara", "data:text/html,x"]) {
      expect(assistedProfileUrl("soundcloud", { current: value, written: null })).toBeNull();
      expect(assistedProfileUrl("trackstack", { current: value, written: null })).toBeNull();
      expect(assistedProfileUrl("instagram", { current: value, written: null })).toBeNull();
      expect(assistedProfileUrl("whatsapp", { current: value, written: null })).toBeNull();
    }
    for (const value of [
      "447700900123",
      "+44 7700 900123",
      "+447700900123?text=x",
      "+0123456789",
    ]) {
      expect(assistedProfileUrl("whatsapp", { current: value, written: null })).toBeNull();
    }
    for (const value of ["mara/../x", "mara?x=1", "ma ra", "https://www.instagram.com/p/AbC/"]) {
      expect(assistedProfileUrl("instagram", { current: value, written: null })).toBeNull();
    }
  });
});

describe("contactAddressOn", () => {
  it("reads the contact's address on each channel sent by hand", () => {
    const contact = {
      soundcloudUrl: "https://soundcloud.com/mara",
      trackstackInboxUrl: "https://tstack.link/mara",
      instagramHandle: "mara.example",
      whatsappNumber: "+447700900123",
    };
    expect(contactAddressOn("soundcloud", contact)).toBe(contact.soundcloudUrl);
    expect(contactAddressOn("trackstack", contact)).toBe(contact.trackstackInboxUrl);
    expect(contactAddressOn("instagram", contact)).toBe("mara.example");
    expect(contactAddressOn("whatsapp", contact)).toBe("+447700900123");
  });
});

describe("ASSISTED_CHANNELS", () => {
  it("lists every channel the artist sends by hand", () => {
    expect(ASSISTED_CHANNELS).toEqual(["soundcloud", "trackstack", "instagram", "whatsapp"]);
  });
});

describe("instagramProfileUrl", () => {
  it("is the public profile page, for computers where the chat link does not open", () => {
    expect(instagramProfileUrl("@Mara.Example")).toBe("https://www.instagram.com/mara.example/");
    expect(instagramProfileUrl("javascript:alert(1)")).toBeNull();
    expect(instagramProfileUrl(null)).toBeNull();
  });
});

describe("directMessageLength", () => {
  it("counts the private link at its real length, not the masked one", () => {
    const masked = `Hi\nhttps://linktrack.example.com/l/${LISTEN_LINK_MASK}`;
    const { token } = generateListenToken();
    const real = `Hi\nhttps://linktrack.example.com/l/${token}`;
    expect(directMessageLength(masked)).toBe(directMessageLength(real));
    expect(directMessageLength(real)).toBe(real.length);
  });

  it("counts an emoji as one character", () => {
    expect(directMessageLength("🎧 ok")).toBe(4);
  });
});

describe("tooLongForChannel", () => {
  it("warns only for Instagram, past its message limit", () => {
    const long = "x".repeat(INSTAGRAM_MESSAGE_LIMIT + 1);
    expect(tooLongForChannel("instagram", long)).toBe(true);
    expect(tooLongForChannel("instagram", "x".repeat(INSTAGRAM_MESSAGE_LIMIT))).toBe(false);
    expect(tooLongForChannel("soundcloud", long)).toBe(false);
    expect(tooLongForChannel("email", long)).toBe(false);
  });
});

describe("renderAssistedText", () => {
  const stored = renderForStorage(
    { subject: null, body: "Hi {{first_name}},\n{{listen_link}}" },
    { recipient: { name: "Mara Example" }, artist: { displayName: "Nova" }, track: { title: "X" } },
  );
  if (!stored.ok) throw new Error("fixture does not render");
  const { token } = generateListenToken();

  it("puts the private link and the opt-out line in the text", () => {
    const result = renderAssistedText({
      storedBody: stored.body,
      appUrl: "https://linktrack.example.com/",
      token,
      optOutLine: optOutLineWith("Not for you? Let me know here:"),
    });
    expect(result).toEqual({
      ok: true,
      text: [
        "Hi Mara,",
        `https://linktrack.example.com/l/${token}`,
        "",
        "Not for you? Let me know here:",
        `https://linktrack.example.com/l/${token}/opt-out`,
      ].join("\n"),
    });
  });

  it("refuses a text that is not a stored message", () => {
    expect(
      renderAssistedText({
        storedBody: "Hi {{first_name}}",
        appUrl: "https://linktrack.example.com",
        token,
        optOutLine: optOutLineWith("Not for you?"),
      }),
    ).toEqual({ ok: false, error: "invalid_message" });
  });
});

describe("renderAssistedText with a catalog", () => {
  const stored = renderForStorage(
    { subject: null, body: "Hi {{first_name}},\n{{listen_link}}" },
    { recipient: { name: "Mara Example" }, artist: { displayName: "Nova" }, track: { title: "X" } },
  );
  if (!stored.ok) throw new Error("fixture does not render");

  it("adds the same catalog line as an email", () => {
    const { token } = generateListenToken();
    const catalogToken = generateListenToken().token;
    const result = renderAssistedText({
      storedBody: stored.body,
      appUrl: "https://linktrack.example.com/",
      token,
      optOutLine: null,
      catalog: {
        line: "More of my music:",
        url: `https://linktrack.example.com/c/${catalogToken}`,
      },
      kind: "initial",
    });
    expect(result).toEqual({
      ok: true,
      text: `Hi Mara,\nhttps://linktrack.example.com/l/${token}\nMore of my music: https://linktrack.example.com/c/${catalogToken}`,
    });
  });
});
