import { describe, expect, it } from "vitest";
import { generateListenToken } from "@/server/crypto/tokens";
import { assistedProfileUrl, isAssistedChannel, renderAssistedText } from "./assisted-queue";
import { optOutLineWith } from "./deliverability-settings";
import { renderForStorage } from "./merge-fields";

describe("isAssistedChannel", () => {
  it("is true for the channels the artist sends by hand", () => {
    expect(isAssistedChannel("soundcloud")).toBe(true);
    expect(isAssistedChannel("trackstack")).toBe(true);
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

  it("never returns another site or a script URL", () => {
    for (const value of ["javascript:alert(1)", "https://example.com/mara", "data:text/html,x"]) {
      expect(assistedProfileUrl("soundcloud", { current: value, written: null })).toBeNull();
      expect(assistedProfileUrl("trackstack", { current: value, written: null })).toBeNull();
    }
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
