import { createTranslator } from "use-intl/core";
import { describe, expect, it } from "vitest";
import messages from "@/i18n/messages/en.json";
import { campaignLimits } from "@/server/domain/campaigns";
import { checkDeliverability } from "@/server/domain/deliverability";
import { parseTemplate } from "@/server/domain/merge-fields";
import { START_KEYS, messageParts, textOverLimit } from "@/server/domain/message-compose";
import { presetText, startTexts } from "./start-texts";

const starts = startTexts(
  createTranslator({ locale: "en", messages, namespace: "campaigns.message.starts" }),
);

const texts = [
  ...START_KEYS.map((key) => [key, starts[key]] as const),
  [
    "a preset",
    presetText(createTranslator({ locale: "en", messages, namespace: "campaigns.message" })),
  ] as const,
];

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
    expect(body.split(/\s+/).length).toBeLessThanOrEqual(45);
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
