import { createTranslator } from "use-intl/core";
import { describe, expect, it } from "vitest";
import messages from "@/i18n/messages/en.json";
import { campaignLimits } from "@/server/domain/campaigns";
import { checkDeliverability } from "@/server/domain/deliverability";
import { parseTemplate } from "@/server/domain/merge-fields";
import { messageParts, textOverLimit } from "@/server/domain/message-compose";
import {
  messageTemplateNameSchema,
  messageTemplateSchema,
} from "@/server/domain/message-templates";
import { openingStart, presetText, starterTemplates } from "./start-texts";

const t = createTranslator({ locale: "en", messages, namespace: "campaigns.message.starts" });
const templates = starterTemplates(t);

const texts = [
  ...templates.map((template) => [template.name, template] as const),
  ["a preset", presetText(t)] as const,
];

it("a new workspace gets three templates it could have saved itself", () => {
  expect(templates.map(({ name }) => name)).toEqual(["A friend", "A DJ I don't know", "A label"]);
  for (const template of templates) {
    expect(messageTemplateSchema.safeParse(template).success).toBe(true);
    expect(messageTemplateNameSchema.safeParse(template.name).success).toBe(true);
  }
  expect(openingStart(t)).toEqual({ subject: templates[0]?.subject, body: templates[0]?.body });
});

describe.each(texts)("the starting text for %s", (_key, { subject, body }) => {
  it("has no problems and fits the limits", () => {
    // False is the strictest case: most tracks have no SoundCloud link.
    const options = { soundcloudLink: false };
    expect(parseTemplate(subject, "subject", options).issues).toEqual([]);
    expect(parseTemplate(body, "body", options).issues).toEqual([]);
    expect(textOverLimit(subject, campaignLimits.subject)).toBe(0);
    expect(textOverLimit(body, campaignLimits.body)).toBe(0);
  });

  it("has a name, the track and the listening link", () => {
    expect(messageParts({ subject, body }, "")).toEqual({
      name: true,
      track: true,
      listenLink: true,
    });
  });

  it("uses only fields that always have a value", () => {
    const always = ["first_name", "nickname", "track", "artist", "listen_link"];
    const used = [
      ...parseTemplate(subject, "subject").fields,
      ...parseTemplate(body, "body").fields,
    ];
    expect(used.filter((field) => !always.includes(field))).toEqual([]);
  });

  it("is short and asks for one thing", () => {
    expect(body.split(/\s+/).length).toBeLessThanOrEqual(25);
    expect((body.match(/\?/g) ?? []).length).toBe(1);
  });

  it("reads like one person writing to another", () => {
    expect(body.match(/!/g) ?? []).toHaveLength(0);
    expect(body).not.toMatch(/\p{Extended_Pictographic}/u);
    const report = checkDeliverability({
      subject,
      body,
      template: { subject, body },
      sender: {
        fromEmail: "nova@example.com",
        provider: "gmail",
        dailyCap: 50,
        paceMinSeconds: 30,
        newlyConnected: false,
      },
      appUrl: "https://promo.nova-lights.com",
      listUnsubscribeHeader: false,
      optOutLine: null,
      campaignMessageCount: 12,
    });
    expect(report.level).toBe("looks_personal");
  });
});
