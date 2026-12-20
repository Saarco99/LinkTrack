import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  createChannelAccount,
  createSubscription,
  createTrack,
  createWorkspace,
} from "@tests/integration/fixtures";
import { db } from "@/server/db/client";
import { channelAccount, trackAudio, user, workspaceMember } from "@/server/db/schema";
import {
  accountsWithSameMailbox,
  workspacesWithSameMailbox,
} from "@/server/repositories/same-mailbox";
import { storageUsage, uploadTrackAudio, workspaceUploadLimit } from "./track-audio";

const GB = 1024 ** 3;
const now = new Date();
const unique = () => randomUUID().replaceAll("-", "");

async function artist(email: string, emailVerified = true): Promise<string> {
  const workspaceId = await createWorkspace();
  const [owner] = await db()
    .insert(user)
    .values({ name: "Nova Lights", email, emailVerified })
    .returning({ id: user.id });
  await db().insert(workspaceMember).values({ workspaceId, userId: owner!.id, role: "owner" });
  return workspaceId;
}

/** Only the row: its size is what counts towards the limit. */
async function store(workspaceId: string, sizeBytes: number): Promise<void> {
  await db()
    .insert(trackAudio)
    .values({
      workspaceId,
      trackId: await createTrack(workspaceId),
      storageKey: `${workspaceId}/${unique()}.wav`,
      originalName: "night-drive.wav",
      contentType: "audio/wav",
      sizeBytes,
    });
}

async function sendsFrom(
  workspaceId: string,
  values: { smtpHost: string; smtpUsername: string; lastVerifiedAt: Date | null },
): Promise<void> {
  const id = await createChannelAccount(workspaceId, "not-read-here");
  await db().update(channelAccount).set(values).where(eq(channelAccount.id, id));
}

describe("Basic storage across accounts with the same mailbox", () => {
  it("is shared between spellings of one Gmail address", async () => {
    const name = unique();
    const first = await artist(`${name}@gmail.com`);
    const second = await artist(`${name.slice(0, 5)}.${name.slice(5)}+two@googlemail.com`);
    await store(first, GB / 4);
    await store(second, GB / 2);

    expect(await storageUsage(second, now, true)).toEqual({
      usedBytes: (GB / 4) * 3,
      elsewhereBytes: GB / 4,
      limitBytes: GB,
    });
    expect(await workspaceUploadLimit(second, now, true)).toBe((GB / 4) * 3);
    expect((await accountsWithSameMailbox(first)).map((account) => account.email)).toEqual([
      `${name.slice(0, 5)}.${name.slice(5)}+two@googlemail.com`,
    ]);
  });

  it("is shared when two accounts send from one proven mailbox", async () => {
    const mailbox = `${unique()}@example.com`;
    const [first, second, unproven, otherServer] = await Promise.all(
      [1, 2, 3, 4].map(() => artist(`${unique()}@example.com`)),
    );
    const at = { smtpHost: "smtp.example.com", smtpUsername: mailbox, lastVerifiedAt: now };
    await sendsFrom(first!, at);
    await sendsFrom(second!, { ...at, smtpHost: "SMTP.example.com" });
    await sendsFrom(unproven!, { ...at, lastVerifiedAt: null });
    await sendsFrom(otherServer!, { ...at, smtpHost: "smtp.example.org" });

    expect(await workspacesWithSameMailbox(first!)).toEqual([second]);
  });

  it("leaves alone an address nobody confirmed, and people at the same company", async () => {
    const name = unique();
    const first = await artist(`${name}@gmail.com`);
    await artist(`${name}+typed@gmail.com`, false);
    const colleague = await artist(`${name}@example.com`);
    // Only some companies ignore what follows a plus.
    await artist(`${name}+label@example.com`);

    expect(await workspacesWithSameMailbox(first)).toEqual([]);
    expect(await workspacesWithSameMailbox(colleague)).toEqual([]);
  });

  it("never mixes a paid plan with the free accounts", async () => {
    const name = unique();
    const paid = await artist(`${name}@gmail.com`);
    const free = await artist(`${name}+free@gmail.com`);
    await createSubscription(paid, { plan: "pro", status: "active" });
    await store(paid, GB * 1.5);
    await store(free, GB / 2);

    expect(await storageUsage(free, now, true)).toMatchObject({ elsewhereBytes: 0 });
    expect(await storageUsage(paid, now, true)).toEqual({
      usedBytes: GB * 1.5,
      elsewhereBytes: 0,
      limitBytes: 10 * GB,
    });
  });

  it("refuses an upload once the other accounts used it up, and nothing while plans are off", async () => {
    const name = unique();
    const first = await artist(`${name}@gmail.com`);
    const second = await artist(`${name}+two@gmail.com`);
    await store(first, GB);
    const trackId = await createTrack(second);
    const upload = async (plansOn: boolean) => {
      const bytes = Buffer.alloc(108, 1);
      bytes.write("RIFF", 0);
      bytes.writeUInt32LE(100, 4);
      bytes.write("WAVE", 8);
      return uploadTrackAudio(
        second,
        trackId,
        { fileName: "a.wav", body: new Blob([bytes]).stream() },
        await workspaceUploadLimit(second, now, plansOn),
      );
    };

    expect(await upload(true)).toEqual({ ok: false, error: "storage_full" });
    expect(await storageUsage(second, now, false)).toMatchObject({ elsewhereBytes: 0 });
    expect(await upload(false)).toMatchObject({ ok: true });
  });
});
