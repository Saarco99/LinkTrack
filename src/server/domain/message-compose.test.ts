import { describe, expect, it } from "vitest";
import { campaignLimits } from "./campaigns";
import {
  bodyFor,
  chosenStart,
  editable,
  isOneOf,
  messageParts,
  normalizeLineBreaks,
  parseKnownMessages,
  sameText,
  textOverLimit,
  withBody,
  withoutOwnBody,
} from "./message-compose";

const starts = {
  friend: { subject: "{{first_name}}, a new one", body: "Hey {{first_name}},\n\n{{listen_link}}" },
  dj: { subject: "For you", body: "Hi,\n{{listen_link}}" },
  label: { subject: "A demo", body: "Hello,\n{{listen_link}}" },
};

it("normalizeLineBreaks gives every stored text one kind of line break", () => {
  expect(normalizeLineBreaks("a\r\nb\rc\n\nd")).toBe("a\nb\nc\n\nd");
});

describe("textOverLimit", () => {
  it("is zero up to the limit and counts the characters past it", () => {
    expect(textOverLimit("a".repeat(campaignLimits.subject), campaignLimits.subject)).toBe(0);
    expect(textOverLimit("a".repeat(campaignLimits.subject + 3), campaignLimits.subject)).toBe(3);
  });

  it("ignores the spaces around the text, as the server does", () => {
    expect(textOverLimit("  abc \n", 3)).toBe(0);
  });

  it("counts a line break as the two characters a form submits", () => {
    expect(textOverLimit("a\nb", 3)).toBe(1);
    expect(textOverLimit("a\r\nb", 3)).toBe(1);
  });
});

describe("messageParts", () => {
  it("finds the name, the track and the listening link", () => {
    expect(
      messageParts(
        { subject: "{{first_name}}", body: "{{track}}\n{{listen_link}}" },
        "Night Drive",
      ),
    ).toEqual({ name: true, track: true, listenLink: true });
    expect(
      messageParts({ subject: "Hello", body: "{{nickname}}, {{track_title}}" }, "Night Drive"),
    ).toEqual({ name: true, track: true, listenLink: false });
  });

  it("reports what is missing", () => {
    expect(messageParts({ subject: "", body: "" }, "Night Drive")).toEqual({
      name: false,
      track: false,
      listenLink: false,
    });
  });

  it("accepts the track title written by hand", () => {
    expect(
      messageParts({ subject: "night drive is ready", body: "{{listen_link}}" }, "Night Drive"),
    ).toEqual({ name: false, track: true, listenLink: true });
  });

  it("does not count a listening link in the subject, where it is refused", () => {
    expect(messageParts({ subject: "{{listen_link}}", body: "" }, "X").listenLink).toBe(false);
  });
});

describe("starting texts", () => {
  it("a starting text is chosen only while the message matches it", () => {
    expect(chosenStart(starts.dj, starts)).toBe("dj");
    expect(
      chosenStart({ ...starts.friend, body: "Hey {{first_name}},\r\n\r\n{{listen_link}}" }, starts),
    ).toBe("friend");
    expect(chosenStart({ ...starts.dj, subject: "Mine" }, starts)).toBeNull();
  });
});

describe("what a save may replace", () => {
  it("reads the messages the page knows, and nothing it cannot be sure of", () => {
    expect(parseKnownMessages(JSON.stringify([null]))).toEqual([null]);
    expect(parseKnownMessages(JSON.stringify([starts.dj, starts.label]))).toEqual([
      starts.dj,
      starts.label,
    ]);
    for (const raw of [null, "", "{", "[]", JSON.stringify([{ subject: 1 }])]) {
      expect(parseKnownMessages(raw)).toBeNull();
    }
  });

  it("knows a saved message however its line breaks are written", () => {
    const stored = { ...starts.dj, body: starts.dj.body.replaceAll("\n", "\r\n") };
    expect(isOneOf(stored, [starts.dj])).toBe(true);
    expect(isOneOf(stored, [starts.label, null])).toBe(false);
    expect(isOneOf(null, [null])).toBe(true);
    expect(isOneOf(null, [starts.dj])).toBe(false);
  });
});

describe("texts of single channels", () => {
  const text = { subject: "Hi", body: "For everyone", channels: { whatsapp: "Short" } };

  it("gives each channel its own text, or the one for everyone", () => {
    expect(bodyFor(text, "whatsapp")).toBe("Short");
    expect(bodyFor(text, "email")).toBe("For everyone");
    expect(bodyFor({ body: "For everyone" }, "whatsapp")).toBe("For everyone");
  });

  it("changes one text and leaves the others", () => {
    expect(withBody(text, null, "New").channels).toEqual({ whatsapp: "Short" });
    expect(withBody(text, "instagram", "Hey")).toEqual({
      ...text,
      channels: { whatsapp: "Short", instagram: "Hey" },
    });
    expect(bodyFor(withoutOwnBody(text, "whatsapp"), "whatsapp")).toBe("For everyone");
    expect(text.channels).toEqual({ whatsapp: "Short" });
  });

  it("counts them when two messages are compared", () => {
    expect(sameText(text, { ...text, channels: { whatsapp: "Shorter" } })).toBe(false);
    expect(sameText(text, { subject: "Hi", body: "For everyone" })).toBe(false);
    expect(sameText({ ...text, channels: {} }, { subject: "Hi", body: "For everyone" })).toBe(true);
    const stored = { ...text, channels: { whatsapp: "One\r\ntwo" } };
    expect(isOneOf(stored, [{ ...text, channels: { whatsapp: "One\ntwo" } }])).toBe(true);
    expect(isOneOf(stored, [text])).toBe(false);
  });

  it("names them only when there are any", () => {
    expect(editable({ subject: "a", body: "b\r\nc", channels: {} })).toEqual({
      subject: "a",
      body: "b\nc",
    });
    expect(editable(text)).toEqual(text);
  });
});
