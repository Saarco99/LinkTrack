import { describe, expect, it } from "vitest";
import { campaignLimits } from "./campaigns";
import {
  messageTemplateNameSchema,
  messageTemplateSchema,
  openingText,
  replaceNeedsConfirm,
  templateLimits,
} from "./message-templates";

const start = { subject: "Hey {{first_name}}", body: "A friend text\n{{listen_link}}" };

describe("messageTemplateSchema", () => {
  const valid = {
    name: "  Techno DJs  ",
    subject: "{{first_name}}, {{track}} before it's out",
    body: "Hi {{first_name}},\r\n\r\n{{listen_link}}\r\n\r\n{{artist}}",
  };

  it("keeps merge fields intact and stores LF line breaks", () => {
    const parsed = messageTemplateSchema.safeParse(valid);
    expect(parsed.success && parsed.data).toEqual({
      name: "Techno DJs",
      subject: "{{first_name}}, {{track}} before it's out",
      body: "Hi {{first_name}},\n\n{{listen_link}}\n\n{{artist}}",
    });
  });

  it("needs a name, a subject and a message", () => {
    const parsed = messageTemplateSchema.safeParse({ name: " ", subject: "", body: "  " });
    expect(parsed.success).toBe(false);
    const paths = parsed.error?.issues.map((issue) => [issue.path[0], issue.message]);
    expect(paths).toEqual(
      expect.arrayContaining([
        ["name", "required"],
        ["subject", "required"],
        ["body", "required"],
      ]),
    );
  });

  it("refuses text the composer could not save", () => {
    const unknown = messageTemplateSchema.safeParse({ ...valid, body: "Hi {{frist_name}}" });
    expect(unknown.error?.issues[0]).toMatchObject({ path: ["body"], message: "invalidTemplate" });
    const linkInSubject = messageTemplateSchema.safeParse({
      ...valid,
      subject: "Listen: {{listen_link}}",
    });
    expect(linkInSubject.error?.issues[0]).toMatchObject({
      path: ["subject"],
      message: "invalidTemplate",
    });
  });

  it("counts length like the composer does, line breaks as two characters", () => {
    const lines = "a\n".repeat(campaignLimits.body / 2);
    const parsed = messageTemplateSchema.safeParse({ ...valid, body: `${lines}{{listen_link}}` });
    expect(parsed.error?.issues[0]).toMatchObject({ path: ["body"], message: "tooLong" });
  });

  it("limits the name", () => {
    expect(messageTemplateNameSchema.safeParse("x".repeat(templateLimits.name)).success).toBe(true);
    expect(
      messageTemplateNameSchema.safeParse("x".repeat(templateLimits.name + 1)).error?.issues[0],
    ).toMatchObject({ message: "tooLong" });
  });
});

describe("replaceNeedsConfirm", () => {
  const saved = [{ subject: "Saved {{first_name}}", body: "Saved text\n{{listen_link}}" }];
  const known = [start, ...saved];

  it("does not ask when there is nothing to lose", () => {
    expect(replaceNeedsConfirm({ subject: "", body: " " }, known)).toBe(false);
  });

  it("does not ask when the text is still LinkTrack's own or a template, word for word", () => {
    expect(replaceNeedsConfirm(start, known)).toBe(false);
    expect(
      replaceNeedsConfirm(
        { subject: "Saved {{first_name}}", body: "Saved text\r\n{{listen_link}}" },
        known,
      ),
    ).toBe(false);
  });

  it("asks once the artist wrote words of their own", () => {
    expect(replaceNeedsConfirm({ ...start, body: "My own words" }, known)).toBe(true);
    expect(replaceNeedsConfirm({ subject: "Only a subject", body: "" }, known)).toBe(true);
  });
});

describe("openingText", () => {
  const mine = { subject: "{{first_name}}, mine", body: "My words\r\n{{listen_link}}" };

  it("keeps a message the campaign already saved", () => {
    const saved = { subject: "Saved", body: "Saved text" };
    expect(openingText(saved, mine, start)).toEqual(saved);
  });

  it("starts a new message with the default template, with LF line breaks", () => {
    expect(openingText(null, mine, start)).toEqual({
      subject: "{{first_name}}, mine",
      body: "My words\n{{listen_link}}",
    });
  });

  it("starts with LinkTrack's own text when no template is the default", () => {
    expect(openingText(null, null, start)).toEqual(start);
  });
});
