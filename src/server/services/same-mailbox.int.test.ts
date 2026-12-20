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
import { disconnectGmailAccount, saveGmailAccount } from "@/server/repositories/channel-accounts";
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

async function ownerOf(workspaceId: string): Promise<string> {
  const [owner] = await db()
    .select({ userId: workspaceMember.userId })
    .from(workspaceMember)
    .where(eq(workspaceMember.workspaceId, workspaceId));
  return owner!.userId;
}

async function connectsGmail(workspaceId: string, fromEmail: string): Promise<void> {
  await saveGmailAccount(workspaceId, await ownerOf(workspaceId), {
    fromName: "Nova Lights",
    fromEmail,
    refreshToken: `refresh-${unique()}`,
  });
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

  it("counts a Gmail connected with Google as the mailbox an app password opens", async () => {
    const name = unique();
    const spelled = `${name.slice(0, 5)}.${name.slice(5)}`;
    const [appPassword, connected, connectedToo, otherGmail, otherServer] = await Promise.all(
      [1, 2, 3, 4, 5].map(() => artist(`${unique()}@example.com`)),
    );
    const at = { smtpUsername: `${name}@gmail.com`, lastVerifiedAt: now };
    await sendsFrom(appPassword!, { ...at, smtpHost: "smtp.gmail.com" });
    await connectsGmail(connected!, `${spelled}@gmail.com`);
    await connectsGmail(connectedToo!, `${name}@googlemail.com`);
    await connectsGmail(otherGmail!, `${unique()}@gmail.com`);
    await sendsFrom(otherServer!, { ...at, smtpHost: "smtp.example.com" });
    await store(appPassword!, GB / 2);

    const others = async (workspaceId: string) =>
      (await workspacesWithSameMailbox(workspaceId)).toSorted();
    expect(await others(appPassword!)).toEqual([connected, connectedToo].toSorted());
    expect(await others(connected!)).toEqual([appPassword, connectedToo].toSorted());
    expect(await others(otherGmail!)).toEqual([]);
    expect(await storageUsage(connected!, now, true)).toMatchObject({ elsewhereBytes: GB / 2 });
  });

  it("recognises a Google Workspace address on its own domain", async () => {
    const mailbox = `${unique()}@example.com`;
    const [appPassword, connected, colleague] = await Promise.all(
      [1, 2, 3].map(() => artist(`${unique()}@example.com`)),
    );
    await sendsFrom(appPassword!, {
      smtpHost: "smtp.gmail.com",
      smtpUsername: mailbox,
      lastVerifiedAt: now,
    });
    await connectsGmail(connected!, mailbox);
    await connectsGmail(colleague!, `${unique()}@example.com`);

    expect(await workspacesWithSameMailbox(connected!)).toEqual([appPassword]);
  });

  it("does not count a Gmail that is no longer connected", async () => {
    const mailbox = `${unique()}@gmail.com`;
    const [first, second] = await Promise.all([1, 2].map(() => artist(`${unique()}@example.com`)));
    await connectsGmail(first!, mailbox);
    await connectsGmail(second!, mailbox);
    expect(await workspacesWithSameMailbox(first!)).toEqual([second]);

    await disconnectGmailAccount(second!, await ownerOf(second!));
    expect(await workspacesWithSameMailbox(first!)).toEqual([]);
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
    // Under 1 GB: tests running alongside count workspaces above a 1 GB Pro limit.
    await store(paid, GB * 0.75);
    await store(free, GB / 2);

    expect(await storageUsage(free, now, true)).toMatchObject({ elsewhereBytes: 0 });
    expect(await storageUsage(paid, now, true)).toEqual({
      usedBytes: GB * 0.75,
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
