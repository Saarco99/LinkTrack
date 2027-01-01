import { describe, expect, it } from "vitest";
import {
  LISTEN_LINK_MASK,
  renderForDelivery,
  renderForStorage,
  type MergeData,
} from "./merge-fields";
import {
  keptReason,
  previewMessage,
  previewStoredBody,
  templateForChannel,
} from "./message-preview";
import { appendOptOutFooter, optOutPageUrl } from "./unsubscribe";

const data: MergeData = {
  recipient: { name: "Maya Stone", alias: null },
  artist: { displayName: "Nova Lights", signature: "Nova\nhttps://nova.example.com" },
  track: { title: "Night Drive", version: "Extended Mix", bpm: null, hasSoundCloudLink: true },
};
const settings = {
  appUrl: "https://music.example.com/",
  optOutLine: "Not for you?\n{{unsubscribe_url}}",
  mailingAddress: "1 Sample Street",
};
const template = {
  subject: "{{first_name}}, a new one",
  body: "Hey {{first_name}},\r\n\r\n{{track}}\n{{listen_link}}\n{{soundcloud_link}}\n{{signature}}",
};

describe("previewMessage", () => {
  it("is the stored message with the links masked", () => {
    const stored = renderForStorage(template, data);
    if (!stored.ok) throw new Error("expected the message to render");
    const preview = previewMessage(template, "email", data, settings);
    expect(preview).toEqual({
      ok: true,
      subject: stored.subject,
      body: previewStoredBody(stored.body, "email", settings),
    });
    expect(preview).toMatchObject({ subject: "Maya, a new one" });
  });

  it("differs from the delivered email only in the token", () => {
    const token = "A".repeat(22);
    const listenUrl = `https://music.example.com/l/${token}`;
    const stored = renderForStorage(template, data);
    if (!stored.ok) throw new Error("expected the message to render");
    const delivery = renderForDelivery(stored.body, listenUrl);
    if (!delivery.ok) throw new Error("expected the message to be deliverable");
    const delivered = appendOptOutFooter(delivery.body, {
      line: settings.optOutLine,
      url: optOutPageUrl(settings.appUrl, token),
      mailingAddress: settings.mailingAddress,
    });
    const preview = previewMessage(template, "email", data, settings);
    expect(preview.ok && preview.body).toBe(delivered.replaceAll(token, LISTEN_LINK_MASK));
  });

  it("leaves the footer out when the artist turned it off", () => {
    const preview = previewMessage({ subject: "Hi", body: "Hello" }, "email", data, {
      ...settings,
      optOutLine: null,
      mailingAddress: null,
    });
    expect(preview).toEqual({ ok: true, subject: "Hi", body: "Hello" });
  });

  it("a direct message has no subject and no postal address", () => {
    const preview = previewMessage({ subject: "Hi", body: "Hello" }, "soundcloud", data, settings);
    expect(preview).toEqual({
      ok: true,
      subject: null,
      body: `Hello\n\nNot for you?\nhttps://music.example.com/l/${LISTEN_LINK_MASK}/opt-out`,
    });
  });

  it("says which fields have no value", () => {
    expect(
      previewMessage({ subject: "{{bpm}}", body: "{{key}}" }, "email", data, settings),
    ).toEqual({ ok: false, error: "missing_values", fields: ["bpm", "key"] });
    // The subject is not sent on SoundCloud, so what it lacks does not matter.
    expect(
      previewMessage({ subject: "{{bpm}}", body: "Hello" }, "soundcloud", data, settings).ok,
    ).toBe(true);
  });

  it("passes problems in the text on", () => {
    const preview = previewMessage({ subject: "", body: "{{nope}}" }, "email", data, settings);
    expect(preview).toMatchObject({ ok: false, error: "invalid_template" });
  });
});

it("previewStoredBody refuses a body that still has unfilled fields", () => {
  expect(previewStoredBody("Hi {{first_name}}", "email", settings)).toBeNull();
});

it("templateForChannel drops the subject outside email", () => {
  expect(templateForChannel("email", template)).toEqual(template);
  expect(templateForChannel("trackstack", template)).toEqual({
    subject: null,
    body: template.body,
  });
});

it("templateForChannel takes the text of the channel, when it has one", () => {
  const both = { ...template, channels: { whatsapp: "Short, {{first_name}}" } };
  expect(templateForChannel("whatsapp", both)).toEqual({
    subject: null,
    body: "Short, {{first_name}}",
  });
  expect(templateForChannel("instagram", both).body).toBe(template.body);
  expect(templateForChannel("email", both)).toEqual(template);
});

describe("keptReason", () => {
  it("saving rewrites only drafts without a text of their own", () => {
    expect(keptReason("draft", false)).toBeNull();
    expect(keptReason("draft", true)).toBe("personal");
  });

  it.each([
    ["approved", "approved"],
    ["queued", "approved"],
    ["sending", "approved"],
    ["awaiting_manual", "approved"],
    ["sent", "sent"],
    ["failed", "not_sent"],
    ["cancelled", "not_sent"],
  ] as const)("a message in %s is kept: %s", (state, reason) => {
    expect(keptReason(state, false)).toBe(reason);
  });
});

describe("the catalog line", () => {
  it("shows the person's catalog line, masked, before the opt-out footer", () => {
    const stored = renderForStorage({ subject: "Hi", body: "Hi\n{{listen_link}}" }, data);
    if (!stored.ok) throw new Error("expected the message to render");
    const shown = previewStoredBody(stored.body, "email", settings, { line: "More:" });
    expect(shown).toContain(`More: https://music.example.com/c/${LISTEN_LINK_MASK}`);
    expect(shown?.indexOf("More:")).toBeLessThan(shown?.indexOf("Not for you?") ?? 0);
  });

  it("shows no line on a follow-up", () => {
    const stored = renderForStorage({ subject: "Hi", body: "Hi\n{{listen_link}}" }, data);
    if (!stored.ok) throw new Error("expected the message to render");
    const shown = previewStoredBody(stored.body, "email", settings, { line: "More:" }, "follow_up");
    expect(shown).not.toContain("/c/");
  });
});
