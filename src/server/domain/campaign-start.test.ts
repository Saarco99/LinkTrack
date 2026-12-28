import { describe, expect, it } from "vitest";
import { campaignLimits } from "./campaigns";
import {
  campaignNameFrom,
  FIRST_CAMPAIGN,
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
