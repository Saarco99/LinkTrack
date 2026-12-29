import { expect, it } from "vitest";
import { composePoolEmail, type PoolEmail } from "./pool-emails";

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
      [
        "reported",
        "decidedTakenOut",
        "decidedKept",
        "back",
        "mayReturn",
        "newReport",
        "commentReported",
        "commentGone",
        "commentStays",
        "newCommentReport",
      ] as const
    ).map((kind) => ({ kind, track: "Night\r\nBcc: x" })),
    { kind: "takenOut", track: "Night\r\nBcc: x", reason: "Because." },
    { kind: "blocked", reason: "Because." },
    { kind: "commentDeleted", track: "Night\r\nBcc: x", reason: "Because." },
  ];
  for (const email of all) {
    const { subject, body } = compose(email);
    expect(subject).not.toMatch(/[\r\n{}]/);
    expect(body).not.toMatch(/[{}\r]|\nBcc/);
    expect(body).toContain("Hi Nova Lights,");
  }
});
