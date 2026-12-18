import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { getAuth } from "@/server/auth/auth";
import { db } from "@/server/db/client";
import { account, user } from "@/server/db/schema";
import { createFirstPassword, hasPassword } from "./first-password";

// Fictional data only (CLAUDE.md §9).
const PASSWORD = "correct horse battery staple";
const now = new Date();
const minutesAgo = (minutes: number) => new Date(now.getTime() - minutes * 60_000);

/** Someone who signed up with Google: a confirmed address and no password. */
async function googleArtist() {
  const email = `artist-${randomUUID()}@example.com`;
  const [created] = await db()
    .insert(user)
    .values({ name: "Nova Lights", email, emailVerified: true })
    .returning({ id: user.id });
  if (!created) throw new Error("user insert returned no row");
  await db()
    .insert(account)
    .values({ userId: created.id, accountId: randomUUID(), providerId: "google" });
  return { userId: created.id, email };
}

describe("createFirstPassword", () => {
  it("gives a Google account a password it can sign in with", async () => {
    const artist = await googleArtist();
    expect(await hasPassword(artist.userId)).toBe(false);

    expect(
      await createFirstPassword({
        userId: artist.userId,
        password: PASSWORD,
        signedInAt: minutesAgo(5),
        now,
      }),
    ).toEqual({ ok: true });

    expect(await hasPassword(artist.userId)).toBe(true);
    const signedIn = await getAuth().api.signInEmail({
      body: { email: artist.email, password: PASSWORD },
    });
    expect(signedIn).toMatchObject({ user: { id: artist.userId } });
    const providers = await db()
      .select({ provider: account.providerId })
      .from(account)
      .where(eq(account.userId, artist.userId));
    expect(providers.map((row) => row.provider).sort()).toEqual(["credential", "google"]);
  });

  it("never replaces a password that exists", async () => {
    const artist = await googleArtist();
    const create = (password: string) =>
      createFirstPassword({
        userId: artist.userId,
        password,
        signedInAt: minutesAgo(5),
        now,
      });
    await create(PASSWORD);
    expect(await create("a different long password")).toEqual({ ok: false, code: "already_set" });
    await expect(
      getAuth().api.signInEmail({ body: { email: artist.email, password: PASSWORD } }),
    ).resolves.toMatchObject({ user: { id: artist.userId } });
  });

  it("asks for a new sign-in when the session is more than a day old", async () => {
    const artist = await googleArtist();
    expect(
      await createFirstPassword({
        userId: artist.userId,
        password: PASSWORD,
        signedInAt: minutesAgo(24 * 60 + 1),
        now,
      }),
    ).toEqual({ ok: false, code: "sign_in_again" });
    expect(await hasPassword(artist.userId)).toBe(false);
  });
});
