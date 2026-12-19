import { describe, expect, it } from "vitest";
import {
  parseRerunNotice,
  planCampaignRerun,
  rerunNoticeParams,
  rerunCampaignName,
  type RerunSourceRecipient,
} from "./campaign-rerun";
import { campaignLimits } from "./campaigns";

function recipient(
  overrides: Omit<Partial<RerunSourceRecipient>, "contact"> & {
    contact?: Partial<NonNullable<RerunSourceRecipient["contact"]>> | null;
  } = {},
): RerunSourceRecipient {
  const { contact, ...rest } = overrides;
  return {
    recipientId: "r1",
    contactId: "c1",
    channel: "email",
    state: "sent",
    ...rest,
    contact:
      contact === null
        ? null
        : {
            archived: false,
            doNotContact: false,
            optedOut: false,
            address: "mara@example.com",
            ...contact,
          },
  };
}

describe("planCampaignRerun", () => {
  it("carries every contactable recipient on the same channel and address", () => {
    const plan = planCampaignRerun([
      recipient(),
      recipient({
        recipientId: "r2",
        contactId: "c2",
        channel: "soundcloud",
        state: "draft",
        contact: { address: "https://soundcloud.com/ines-example" },
      }),
    ]);
    expect(plan.carried).toEqual([
      { recipientId: "r1", contactId: "c1", channel: "email", address: "mara@example.com" },
      {
        recipientId: "r2",
        contactId: "c2",
        channel: "soundcloud",
        address: "https://soundcloud.com/ines-example",
      },
    ]);
    expect(plan.skipped).toEqual({
      opted_out: 0,
      do_not_contact: 0,
      removed: 0,
      no_address: 0,
      email_bounced: 0,
    });
  });

  it("skips opted-out, do-not-contact, removed and unreachable recipients, with the reason", () => {
    const plan = planCampaignRerun([
      recipient({ recipientId: "a", contactId: "a", contact: { optedOut: true } }),
      recipient({
        recipientId: "b",
        contactId: "b",
        contact: { optedOut: true, doNotContact: true },
      }),
      recipient({ recipientId: "c", contactId: "c", contact: { doNotContact: true } }),
      recipient({ recipientId: "d", contactId: null, contact: null }),
      recipient({ recipientId: "e", contactId: "e", contact: { archived: true } }),
      recipient({ recipientId: "f", contactId: "f", contact: { address: null } }),
      recipient({ recipientId: "g", contactId: "g" }),
      recipient({ recipientId: "h", contactId: "h", contact: { addressBounced: true } }),
      // A bounced email address does not hold back another channel.
      recipient({
        recipientId: "i",
        contactId: "h",
        channel: "soundcloud",
        contact: { address: "https://soundcloud.com/kai-example", addressBounced: true },
      }),
    ]);
    expect(plan.carried.map((entry) => entry.recipientId)).toEqual(["g", "i"]);
    expect(plan.skipped).toEqual({
      opted_out: 2,
      do_not_contact: 1,
      removed: 2,
      no_address: 1,
      email_bounced: 1,
    });
  });

  it("counts each contact who already got the track once, across channels", () => {
    const plan = planCampaignRerun([
      recipient({ recipientId: "r1", channel: "email", state: "sent" }),
      recipient({
        recipientId: "r2",
        channel: "soundcloud",
        state: "awaiting_manual",
        contact: { address: "https://soundcloud.com/mara-example" },
      }),
      recipient({ recipientId: "r3", contactId: "c2", state: "failed" }),
      recipient({ recipientId: "r4", contactId: "c3", state: "cancelled" }),
    ]);
    expect(plan.carried).toHaveLength(4);
    expect(plan.people).toBe(3);
    expect(plan.alreadyReceived).toBe(1);
  });

  it("counts a person left out on two channels once", () => {
    const optedOut = { optedOut: true };
    const plan = planCampaignRerun([
      recipient({ recipientId: "r1", contact: optedOut }),
      recipient({ recipientId: "r2", channel: "soundcloud", contact: optedOut }),
      // Erased contacts cannot be told apart, so each one counts.
      recipient({ recipientId: "r3", contactId: null, contact: null }),
      recipient({ recipientId: "r4", contactId: null, contact: null }),
    ]);
    expect(plan.skipped).toMatchObject({ opted_out: 1, removed: 2 });
  });

  it("does not count skipped recipients as already received", () => {
    const plan = planCampaignRerun([recipient({ contact: { optedOut: true } })]);
    expect(plan.alreadyReceived).toBe(0);
    expect(plan.carried).toEqual([]);
  });

  it("never carries the same contact twice on one channel", () => {
    const plan = planCampaignRerun([recipient(), recipient({ recipientId: "r2" })]);
    expect(plan.carried).toHaveLength(1);
  });
});

describe("rerunCampaignName", () => {
  const again = (name: string) => `${name} (copy)`;

  it("adds the translated wording", () => {
    expect(rerunCampaignName("Night Drive promo", again)).toBe("Night Drive promo (copy)");
  });

  it("shortens a long original name so the copy fits the limit", () => {
    const name = rerunCampaignName("x".repeat(campaignLimits.name), again);
    expect(name.length).toBeLessThanOrEqual(campaignLimits.name);
    expect(name.endsWith("… (copy)")).toBe(true);
  });
});

describe("rerun notice", () => {
  it("round-trips through the URL, leaving out empty reasons", () => {
    const notice = {
      copied: 3,
      skipped: { opted_out: 1, do_not_contact: 0, removed: 2, no_address: 0, email_bounced: 1 },
    };
    const query = rerunNoticeParams(notice);
    expect(query).toBe("again=3&optedOut=1&removed=2&emailBounced=1");
    expect(parseRerunNotice(Object.fromEntries(new URLSearchParams(query)))).toEqual(notice);
  });

  it("ignores pages without a notice and tampered values", () => {
    expect(parseRerunNotice({})).toBeNull();
    expect(parseRerunNotice({ again: "lots" })).toBeNull();
    expect(parseRerunNotice({ again: "2", optedOut: "-1" })).toBeNull();
    expect(parseRerunNotice({ again: ["2", "9"] })).toEqual({
      copied: 2,
      skipped: { opted_out: 0, do_not_contact: 0, removed: 0, no_address: 0, email_bounced: 0 },
    });
  });
});
