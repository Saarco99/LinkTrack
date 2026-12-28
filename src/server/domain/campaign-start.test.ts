import { describe, expect, it } from "vitest";
import { campaignLimits } from "./campaigns";
import {
  campaignNameFrom,
  FIRST_CAMPAIGN,
  mayBeAutomaticDraft,
  nameFollowsPick,
  startSettings,
  type StartSettings,
} from "./campaign-start";

const last: StartSettings = {
  channelAccountId: "studio",
  linkExpiryDays: 14,
  allowDownload: true,
  feedbackBeforeDownload: true,
  playLimit: 3,
};

describe("startSettings", () => {
  it("starts a first campaign with downloads off and the first account", () => {
    expect(startSettings({ last: null, accountIds: ["label", "studio"] })).toEqual({
      ...FIRST_CAMPAIGN,
      channelAccountId: "label",
    });
    expect(FIRST_CAMPAIGN.allowDownload).toBe(false);
  });

  it("starts the next one with the choices of the last", () => {
    expect(startSettings({ last, accountIds: ["label", "studio"] })).toEqual(last);
  });

  it("does not turn downloads on again once the last campaign had them off", () => {
    const off = { ...last, allowDownload: false };
    expect(startSettings({ last: off, accountIds: ["studio"] }).allowDownload).toBe(false);
  });

  it("falls back to the first account when the remembered one is gone", () => {
    expect(startSettings({ last, accountIds: ["label"] }).channelAccountId).toBe("label");
    expect(startSettings({ last, accountIds: [] }).channelAccountId).toBeNull();
  });

  it("lets a preset win, except for what a preset does not hold", () => {
    const preset = { channelAccountId: "label", linkExpiryDays: 7, allowDownload: false };
    expect(startSettings({ last, preset, accountIds: ["studio", "label"] })).toEqual({
      channelAccountId: "label",
      linkExpiryDays: 7,
      allowDownload: false,
      feedbackBeforeDownload: true,
      playLimit: 3,
    });
    const noAccount = { ...preset, channelAccountId: null };
    expect(
      startSettings({ last, preset: noAccount, accountIds: ["label", "studio"] }).channelAccountId,
    ).toBe("label");
  });
});

describe("campaignNameFrom", () => {
  it("is the title, with the preset when there is one", () => {
    expect(campaignNameFrom("Night Drive (Dub)")).toBe("Night Drive (Dub)");
    expect(campaignNameFrom("Night Drive", "Techno DJs")).toBe("Night Drive: Techno DJs");
  });

  it("fits the longest name a campaign can have", () => {
    const exact = "a".repeat(campaignLimits.name);
    expect(campaignNameFrom(exact)).toBe(exact);
    const cut = campaignNameFrom(`${exact}b`);
    expect(cut).toHaveLength(campaignLimits.name);
    expect(cut.endsWith("a…")).toBe(true);
  });

  it("never cuts an emoji in half", () => {
    const name = campaignNameFrom(`${"a".repeat(campaignLimits.name - 2)}🌙 and more`);
    expect(name).toBe(`${"a".repeat(campaignLimits.name - 2)}…`);
  });
});

describe("nameFollowsPick", () => {
  it("follows an empty or untouched name, never the artist's own", () => {
    expect(nameFollowsPick("  ", "Night Drive")).toBe(true);
    expect(nameFollowsPick("Night Drive", "Night Drive")).toBe(true);
    expect(nameFollowsPick("Summer promo", "Night Drive")).toBe(false);
    expect(nameFollowsPick("Summer promo", "")).toBe(false);
  });
});

describe("mayBeAutomaticDraft", () => {
  const trackCreatedAt = new Date("2026-12-20T10:00:00Z");
  const after = (seconds: number) => new Date(trackCreatedAt.getTime() + seconds * 1000);

  it("knows a draft named after a track and a preset that came right after the track", () => {
    const draft = { name: "Night Drive: Techno DJs", createdAt: after(2), trackCreatedAt };
    expect(mayBeAutomaticDraft(draft)).toBe(true);
    const cut = "a".repeat(campaignLimits.name);
    expect(mayBeAutomaticDraft({ ...draft, name: cut })).toBe(true);
  });

  it("leaves the artist's own campaigns alone", () => {
    const own = { name: "Night Drive", createdAt: after(2), trackCreatedAt };
    expect(mayBeAutomaticDraft(own)).toBe(false);
    const later = { name: "Night Drive: Techno DJs", createdAt: after(3600), trackCreatedAt };
    expect(mayBeAutomaticDraft(later)).toBe(false);
    expect(mayBeAutomaticDraft({ ...later, createdAt: after(2), trackCreatedAt: null })).toBe(
      false,
    );
  });
});
