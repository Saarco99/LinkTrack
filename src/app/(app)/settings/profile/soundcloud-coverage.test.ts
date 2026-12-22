import { createTranslator } from "use-intl/core";
import { describe, expect, it } from "vitest";
import messages from "@/i18n/messages/en.json";

const t = createTranslator({ locale: "en", messages, namespace: "soundcloud.coverage" });

describe("the SoundCloud box's count of saved profiles", () => {
  it.each([
    [1, 1, "Your only contact has a SoundCloud profile saved."],
    [0, 1, "Your only contact has no SoundCloud profile saved."],
    [0, 3, "None of your 3 contacts has a SoundCloud profile saved."],
    [1, 3, "1 of your 3 contacts has a SoundCloud profile saved."],
    [2, 3, "2 of your 3 contacts have a SoundCloud profile saved."],
    [3, 3, "3 of your 3 contacts have a SoundCloud profile saved."],
    [1200, 1500, "1,200 of your 1,500 contacts have a SoundCloud profile saved."],
  ])("reads naturally with %i of %i", (withProfile, total, text) => {
    expect(t("count", { withProfile, total })).toBe(text);
  });
});
