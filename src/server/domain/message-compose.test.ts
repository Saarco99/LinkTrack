import { describe, expect, it } from "vitest";
import { campaignLimits } from "./campaigns";
import {
  chosenStart,
  hasArtistText,
  messageParts,
  normalizeLineBreaks,
  textOverLimit,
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

  it("only text the artist wrote is worth asking about", () => {
    expect(hasArtistText(starts.label, starts)).toBe(false);
    expect(hasArtistText({ subject: " ", body: "\n" }, starts)).toBe(false);
    expect(hasArtistText({ ...starts.label, body: "My own words" }, starts)).toBe(true);
  });
});
