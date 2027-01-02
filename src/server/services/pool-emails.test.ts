import { describe, expect, it } from "vitest";
import { composeInboxEmail, composePoolEmail, type PoolEmail } from "./pool-emails";

const places = { contact: "help@example.com", adminUrl: "https://app.example.com/admin/pool" };
const compose = (email: PoolEmail) => composePoolEmail(email, "Nova Lights", places);
const track = "Night Drive";

it("gives the artist the reason and a way to answer", () => {
  const { subject, body } = compose({ kind: "takenOut", track, reason: "Lena Hart made this." });
  expect(subject).toBe("Your track was taken out of the pool");
  expect(body).toContain("Night Drive");
  expect(body).toContain("Why: Lena Hart made this.");
  expect(body).toContain("help@example.com");
});

it("tells the reporter what was decided, and the admin where to decide", () => {
  expect(compose({ kind: "decidedTakenOut", track }).body).toContain("took the track out");
  expect(compose({ kind: "decidedKept", track }).body).toContain("can stay");
  expect(compose({ kind: "newReport", track }).body).toContain(places.adminUrl);
});

it("fills in every text, and keeps a title on one line", () => {
  const all: PoolEmail[] = [
    ...(
      ["reported", "decidedTakenOut", "decidedKept", "back", "mayReturn", "newReport"] as const
    ).map((kind) => ({ kind, track: "Night\r\nBcc: x" })),
    ...(["messageReported", "messageGone", "messageStays", "newMessageReport"] as const).map(
      (kind) => ({ kind }),
    ),
    { kind: "takenOut", track: "Night\r\nBcc: x", reason: "Because." },
    { kind: "blocked", reason: "Because." },
    { kind: "messageDeleted", reason: "Because." },
  ];
  for (const email of all) {
    const { subject, body } = compose(email);
    expect(subject).not.toMatch(/[\r\n{}]/);
    expect(body).not.toMatch(/[{}\r]|\nBcc/);
    expect(body).toContain("Hi Nova Lights,");
  }
});

describe("the daily email about the inbox", () => {
  const offKey = "5d0f1a9e-6d5f-4b43-9c5c-0a7a1f4e2b11";
  const inbox = (messages: number, notifications: number) =>
    composeInboxEmail({
      name: "Mara Voss",
      messages,
      notifications,
      offKey,
      appUrl: "https://app.example.com",
    });

  it("has numbers, the way to the inbox, and a link that turns it off", () => {
    const { subject, body, headers } = inbox(3, 1);
    expect(subject).toBe("3 new messages in your LinkTrack inbox");
    expect(body).toContain("3 new messages wait for you");
    expect(body).toContain("There is 1 new notification, too.");
    expect(body).toMatch(/ https:\/\/app\.example\.com\/pool\/inbox$/m);
    expect(body).toMatch(new RegExp(`/pool-email/${offKey}$`));
    expect(headers?.["List-Unsubscribe"]).toContain(`/pool-email/${offKey}/one-click>`);
  });

  it("leaves out what is zero, and counts one in the singular", () => {
    const { subject, body } = inbox(1, 0);
    expect(subject).toBe("1 new message in your LinkTrack inbox");
    expect(body).not.toContain("notification");
  });
});
