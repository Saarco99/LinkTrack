import { describe, expect, it } from "vitest";
import {
  campaignLimits,
  campaignSettingsSchema,
  campaignTemplateSchema,
  recipientAccessSchema,
  recipientBlock,
} from "./campaigns";

const trackId = "0b8f0a3e-6d55-4c7e-9a43-6f2d1b0c9e11";
const channelAccountId = "6a1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d";

function issuesOf(result: {
  success: boolean;
  error?: { issues: { path: PropertyKey[]; message: string }[] };
}) {
  return (result.error?.issues ?? []).map((issue) => [issue.path.join("."), issue.message]);
}

describe("campaignSettingsSchema", () => {
  it("parses a form submission", () => {
    expect(
      campaignSettingsSchema.parse({
        name: "  Night Drive promo ",
        trackId,
        channelAccountId,
        linkExpiryDays: "30",
        allowDownload: "on",
      }),
    ).toEqual({
      name: "Night Drive promo",
      trackId,
      channelAccountId,
      linkExpiryDays: 30,
      allowDownload: true,
      feedbackBeforeDownload: false,
      playLimit: null,
    });
  });

  it("reads the feedback request and the play limit", () => {
    const parsed = campaignSettingsSchema.parse({
      name: "Promo",
      trackId,
      channelAccountId,
      linkExpiryDays: "7",
      allowDownload: "on",
      feedbackBeforeDownload: "on",
      playLimit: "3",
    });
    expect(parsed).toMatchObject({ feedbackBeforeDownload: true, playLimit: 3 });
    const invalid = campaignSettingsSchema.safeParse({
      name: "Promo",
      trackId,
      channelAccountId,
      linkExpiryDays: "7",
      playLimit: "0",
    });
    expect(invalid.success).toBe(false);
    expect(invalid.error?.issues[0]).toMatchObject({ path: ["playLimit"], message: "outOfRange" });
  });

  it("parses one recipient's access", () => {
    expect(recipientAccessSchema.parse({ allowDownload: "on", playLimit: "5" })).toEqual({
      allowDownload: true,
      playLimit: 5,
    });
    expect(recipientAccessSchema.parse({})).toEqual({ allowDownload: false, playLimit: null });
    expect(recipientAccessSchema.safeParse({ playLimit: "abc" }).success).toBe(false);
  });

  it("keeps downloads off when the box is not ticked", () => {
    const parsed = campaignSettingsSchema.parse({
      name: "Promo",
      trackId,
      channelAccountId,
      linkExpiryDays: "7",
    });
    expect(parsed.allowDownload).toBe(false);
    expect(parsed.feedbackBeforeDownload).toBe(false);
    expect(parsed.playLimit).toBeNull();
  });

  it("reports every invalid field with a stable code", () => {
    expect(
      issuesOf(
        campaignSettingsSchema.safeParse({
          name: " ",
          trackId: "1",
          channelAccountId: "",
          linkExpiryDays: "2.5",
          allowDownload: "yes",
        }),
      ),
    ).toEqual([
      ["name", "required"],
      ["trackId", "invalidChoice"],
      ["channelAccountId", "invalidChoice"],
      ["linkExpiryDays", "invalidNumber"],
      ["allowDownload", "invalidChoice"],
    ]);
  });

  it("keeps link expiry within its range", () => {
    const base = { name: "Promo", trackId, channelAccountId };
    for (const days of ["0", String(campaignLimits.linkExpiryDays.max + 1)]) {
      expect(issuesOf(campaignSettingsSchema.safeParse({ ...base, linkExpiryDays: days }))).toEqual(
        [["linkExpiryDays", "outOfRange"]],
      );
    }
    expect(
      issuesOf(
        campaignSettingsSchema.safeParse({ ...base, name: "x".repeat(121), linkExpiryDays: "1" }),
      ),
    ).toEqual([["name", "tooLong"]]);
  });
});

describe("campaignTemplateSchema", () => {
  it("requires a subject and a body within their limits", () => {
    expect(
      issuesOf(
        campaignTemplateSchema.safeParse({
          subject: "x".repeat(campaignLimits.subject + 1),
          body: "",
        }),
      ),
    ).toEqual([
      ["subject", "tooLong"],
      ["body", "required"],
    ]);
  });
});

describe("recipientBlock", () => {
  const free = {
    email: "mara@example.com",
    optedOut: false,
    doNotContact: false,
    alreadyAdded: false,
    receivedTrack: false,
  };

  it("allows a contact with an email address and no other block", () => {
    expect(recipientBlock(free)).toBeNull();
  });

  it("names the most useful reason first", () => {
    expect(recipientBlock({ ...free, email: null })).toBe("no_email");
    expect(recipientBlock({ ...free, email: null, receivedTrack: true })).toBe(
      "already_received_track",
    );
    expect(recipientBlock({ ...free, receivedTrack: true, doNotContact: true })).toBe(
      "do_not_contact",
    );
    expect(recipientBlock({ ...free, doNotContact: true, optedOut: true })).toBe("opted_out");
    expect(recipientBlock({ ...free, optedOut: true, alreadyAdded: true })).toBe("already_added");
  });
});
