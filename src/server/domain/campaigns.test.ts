import { describe, expect, it } from "vitest";
import {
  campaignDisplayStatus,
  campaignLimits,
  campaignPresetSchema,
  campaignSettingsSchema,
  campaignTemplateSchema,
  channelStatuses,
  defaultChannel,
  recipientAccessSchema,
  recipientBlock,
  receivedSubjectWarning,
  readChannelTexts,
  receivedTrackWarning,
  recipientPickSchema,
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

describe("campaignPresetSchema", () => {
  const preset = { name: "Techno DJs", subject: "New one", body: "Hey", linkExpiryDays: "30" };

  it("takes a preset without an email account, for sending by hand", () => {
    expect(campaignPresetSchema.parse(preset).channelAccountId).toBeNull();
    expect(campaignPresetSchema.parse({ ...preset, channelAccountId }).channelAccountId).toBe(
      channelAccountId,
    );
  });

  it("refuses something that is not an account", () => {
    expect(
      issuesOf(campaignPresetSchema.safeParse({ ...preset, channelAccountId: "studio" })),
    ).toEqual([["channelAccountId", "invalidChoice"]]);
  });
});

describe("campaignSettingsSchema: what is sent", () => {
  const settings = { name: "Promo", channelAccountId, linkExpiryDays: "30" };

  it("takes a track or a release, and nothing else", () => {
    for (const value of [trackId, `release:${trackId}`]) {
      expect(campaignSettingsSchema.parse({ ...settings, trackId: value }).trackId).toBe(value);
    }
    for (const value of ["", "release:", `album:${trackId}`, "release:night-drive"]) {
      expect(campaignSettingsSchema.safeParse({ ...settings, trackId: value }).success).toBe(false);
    }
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

describe("channelStatuses", () => {
  const contact = {
    email: "mara@example.com",
    soundcloudUrl: "https://soundcloud.com/mara-example",
    trackstackInboxUrl: null,
    instagramHandle: "mara.example",
    whatsappNumber: null,
    addedChannels: [],
  };

  it("offers each channel the contact has an address for", () => {
    expect(channelStatuses(contact)).toEqual({
      email: "available",
      soundcloud: "available",
      trackstack: "no_address",
      instagram: "available",
      whatsapp: "no_address",
    });
    expect(channelStatuses({ ...contact, instagramHandle: null }).instagram).toBe("no_address");
    expect(channelStatuses({ ...contact, whatsappNumber: "+447700900123" }).whatsapp).toBe(
      "available",
    );
  });

  it("marks channels already in the campaign, one by one", () => {
    expect(channelStatuses({ ...contact, addedChannels: ["email", "instagram"] })).toEqual({
      email: "already_added",
      soundcloud: "available",
      trackstack: "no_address",
      instagram: "already_added",
      whatsapp: "no_address",
    });
  });

  it("keeps an email address that does not exist out, and only email", () => {
    const statuses = channelStatuses({ ...contact, emailBounced: true });
    expect(statuses).toEqual({
      email: "address_bounced",
      soundcloud: "available",
      trackstack: "no_address",
      instagram: "available",
      whatsapp: "no_address",
    });
    expect(defaultChannel(statuses)).toBe("soundcloud");
  });

  it("keeps email out while no email account is connected", () => {
    const statuses = channelStatuses({ ...contact, noEmailAccount: true });
    expect(statuses.email).toBe("no_account");
    expect(statuses.instagram).toBe("available");
    expect(defaultChannel(statuses, "email")).toBe("soundcloud");
    // What is wrong with the address itself, or already done, is said first.
    expect(channelStatuses({ ...contact, email: null, noEmailAccount: true }).email).toBe(
      "no_address",
    );
    expect(channelStatuses({ ...contact, emailBounced: true, noEmailAccount: true }).email).toBe(
      "address_bounced",
    );
    expect(
      channelStatuses({ ...contact, addedChannels: ["email"], noEmailAccount: true }).email,
    ).toBe("already_added");
  });

  it("says someone is already added by hand, whatever is wrong with their email", () => {
    for (const email of [{ noEmailAccount: true }, { emailBounced: true }]) {
      const statuses = channelStatuses({
        ...contact,
        ...email,
        soundcloudUrl: null,
        addedChannels: ["instagram"],
      });
      expect(recipientBlock({ optedOut: false, doNotContact: false, statuses })).toBe(
        "already_added",
      );
    }
  });

  it("says to connect email when it is the only way to someone", () => {
    const statuses = channelStatuses({
      ...contact,
      soundcloudUrl: null,
      instagramHandle: null,
      noEmailAccount: true,
    });
    expect(defaultChannel(statuses)).toBeNull();
    expect(recipientBlock({ optedOut: false, doNotContact: false, statuses })).toBe(
      "no_email_account",
    );
  });
});

describe("defaultChannel", () => {
  const all = {
    email: "available",
    soundcloud: "available",
    trackstack: "available",
    instagram: "available",
    whatsapp: "available",
  } as const;

  it("prefers email, then SoundCloud, Trackstack, Instagram and WhatsApp", () => {
    expect(defaultChannel(all)).toBe("email");
    expect(defaultChannel({ ...all, email: "no_address" })).toBe("soundcloud");
    expect(defaultChannel({ ...all, email: "already_added", soundcloud: "no_address" })).toBe(
      "trackstack",
    );
    expect(
      defaultChannel({
        ...all,
        email: "no_address",
        soundcloud: "no_address",
        trackstack: "already_added",
      }),
    ).toBe("instagram");
    expect(
      defaultChannel({
        email: "no_address",
        soundcloud: "no_address",
        trackstack: "no_address",
        instagram: "no_address",
        whatsapp: "available",
      }),
    ).toBe("whatsapp");
  });

  it("uses the contact's preferred channel when it is free", () => {
    expect(defaultChannel(all, "trackstack")).toBe("trackstack");
    expect(defaultChannel(all, "instagram")).toBe("instagram");
    expect(defaultChannel({ ...all, trackstack: "already_added" }, "trackstack")).toBe("email");
  });

  it("is null when no channel is left", () => {
    expect(
      defaultChannel({
        email: "already_added",
        soundcloud: "no_address",
        trackstack: "no_address",
        instagram: "already_added",
        whatsapp: "no_address",
      }),
    ).toBeNull();
  });
});

describe("recipientBlock", () => {
  const free = {
    optedOut: false,
    doNotContact: false,
    statuses: {
      email: "available",
      soundcloud: "no_address",
      trackstack: "no_address",
      instagram: "no_address",
      whatsapp: "no_address",
    },
  } as const;

  it("allows a contact with a free channel and no other block", () => {
    expect(recipientBlock(free)).toBeNull();
    expect(
      recipientBlock({
        ...free,
        statuses: {
          email: "already_added",
          soundcloud: "no_address",
          trackstack: "no_address",
          instagram: "available",
          whatsapp: "no_address",
        },
      }),
    ).toBeNull();
  });

  it("names the most useful reason first", () => {
    const none = {
      email: "no_address",
      soundcloud: "no_address",
      trackstack: "no_address",
      instagram: "no_address",
      whatsapp: "no_address",
    } as const;
    const added = { ...none, email: "already_added" } as const;
    expect(recipientBlock({ ...free, statuses: none })).toBe("no_channel");
    expect(recipientBlock({ ...free, statuses: added })).toBe("already_added");
    expect(recipientBlock({ ...free, doNotContact: true })).toBe("do_not_contact");
    expect(recipientBlock({ ...free, doNotContact: true, optedOut: true, statuses: added })).toBe(
      "opted_out",
    );
  });

  it("says why when email was the only way in and the address does not exist", () => {
    const bounced = {
      email: "address_bounced",
      soundcloud: "no_address",
      trackstack: "no_address",
      instagram: "no_address",
      whatsapp: "no_address",
    } as const;
    expect(recipientBlock({ ...free, statuses: bounced })).toBe("email_bounced");
    expect(
      recipientBlock({ ...free, statuses: { ...bounced, soundcloud: "available" } }),
    ).toBeNull();
  });
});

describe("recipientPickSchema", () => {
  const contactId = "0b8f0a3e-6d55-4c7e-9a43-6f2d1b0c9e11";

  it("reads a contact id and a channel", () => {
    expect(recipientPickSchema.parse(`${contactId}:soundcloud`)).toEqual({
      contactId,
      channel: "soundcloud",
    });
    expect(recipientPickSchema.parse(`${contactId}:instagram`)).toEqual({
      contactId,
      channel: "instagram",
    });
  });

  it("rejects anything else", () => {
    for (const value of [
      contactId,
      `${contactId}:tiktok`,
      `${contactId}:email:extra`,
      "not-an-id:email",
    ]) {
      expect(recipientPickSchema.safeParse(value).success).toBe(false);
    }
  });
});

describe("receivedTrackWarning", () => {
  const early = new Date("2026-12-01T10:00:00Z");
  const late = new Date("2026-12-10T10:00:00Z");

  it("is null when the contact never got the track", () => {
    expect(receivedTrackWarning([])).toBeNull();
  });

  it("names the latest sent message", () => {
    expect(
      receivedTrackWarning([
        { channel: "email", sentAt: early },
        { channel: "trackstack", sentAt: null },
        { channel: "soundcloud", sentAt: late },
      ]),
    ).toEqual({ channel: "soundcloud", sentAt: late });
  });

  it("falls back to a message that is still on its way", () => {
    expect(receivedTrackWarning([{ channel: "trackstack", sentAt: null }])).toEqual({
      channel: "trackstack",
      sentAt: null,
    });
  });
});

describe("receivedSubjectWarning", () => {
  const early = new Date("2026-12-01T10:00:00Z");
  const late = new Date("2026-12-10T10:00:00Z");
  const release = { releaseId: trackId };

  it("is null when the contact never got any of it", () => {
    expect(receivedSubjectWarning({ trackId }, [])).toBeNull();
    expect(receivedSubjectWarning(release, [])).toBeNull();
  });

  it("says that a track came before, also inside a release", () => {
    expect(
      receivedSubjectWarning({ trackId }, [{ channel: "email", sentAt: early, whole: true }]),
    ).toEqual({ channel: "email", sentAt: early, what: "track" });
  });

  it("tells the whole release apart from one track of it, and puts it first", () => {
    const some = { channel: "soundcloud", sentAt: late, whole: false } as const;
    expect(receivedSubjectWarning(release, [some])).toEqual({
      channel: "soundcloud",
      sentAt: late,
      what: "release_track",
    });
    expect(
      receivedSubjectWarning(release, [some, { channel: "email", sentAt: early, whole: true }]),
    ).toEqual({ channel: "email", sentAt: early, what: "release" });
  });
});

describe("campaignDisplayStatus", () => {
  it("is a draft until a message is approved", () => {
    expect(campaignDisplayStatus("draft", {})).toBe("draft");
    expect(campaignDisplayStatus("draft", { draft: 3, cancelled: 1 })).toBe("draft");
  });

  it("is sending while LinkTrack has an email on its way", () => {
    expect(campaignDisplayStatus("draft", { sent: 2, queued: 1 })).toBe("active");
    expect(campaignDisplayStatus("draft", { queued: 1, awaiting_manual: 5 })).toBe("active");
  });

  it("waits for the artist while nothing but messages by hand is approved", () => {
    expect(campaignDisplayStatus("draft", { awaiting_manual: 5 })).toBe("waiting");
    expect(campaignDisplayStatus("draft", { awaiting_manual: 1, draft: 2 })).toBe("waiting");
  });

  it("is partly sent while more has to be sent by hand or approved", () => {
    expect(campaignDisplayStatus("draft", { sent: 1, awaiting_manual: 1 })).toBe("partly");
    expect(campaignDisplayStatus("draft", { sent: 1, failed: 1, draft: 2 })).toBe("partly");
  });

  it("does not say partly sent while nothing went out", () => {
    expect(campaignDisplayStatus("draft", { failed: 1, awaiting_manual: 2 })).toBe("waiting");
    expect(campaignDisplayStatus("draft", { failed: 1, draft: 2 })).toBe("draft");
  });

  it("is sent once every approved message went out or failed", () => {
    expect(campaignDisplayStatus("draft", { sent: 1 })).toBe("completed");
    expect(campaignDisplayStatus("draft", { sent: 1, failed: 1, cancelled: 2 })).toBe("completed");
  });

  it("stays cancelled", () => {
    expect(campaignDisplayStatus("cancelled", { sent: 4 })).toBe("cancelled");
  });
});

describe("readChannelTexts", () => {
  it("takes the texts as they were typed, and none when none were sent", () => {
    const texts = { whatsapp: " Hey\n", instagram: "Hi" };
    expect(readChannelTexts(JSON.stringify(texts))).toEqual({ ok: true, texts });
    expect(readChannelTexts(null)).toEqual({ ok: true, texts: {} });
  });

  it("passes on nothing beside the channels", () => {
    const answer = readChannelTexts('{"email":"Hi","__proto__":"x"}');
    expect(answer.ok && Object.keys(answer.texts)).toEqual(["email"]);
  });

  it("names the channel whose text cannot be saved", () => {
    expect(readChannelTexts(JSON.stringify({ whatsapp: "  ", instagram: "Hi" }))).toEqual({
      ok: false,
      errors: { whatsapp: "required" },
    });
    const long = "x".repeat(campaignLimits.body + 1);
    expect(readChannelTexts(JSON.stringify({ email: long }))).toEqual({
      ok: false,
      errors: { email: "tooLong" },
    });
  });

  it("refuses what is no text of a channel", () => {
    for (const raw of [
      "{",
      "[]",
      "1",
      JSON.stringify({ fax: "Hi" }),
      JSON.stringify({ email: 1 }),
    ]) {
      expect(readChannelTexts(raw).ok).toBe(false);
    }
  });
});
