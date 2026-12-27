import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  createContact,
  createPlayableTrack,
  createTrack,
  createWorkspace,
} from "@tests/integration/fixtures";
import { createListenFixture } from "@tests/integration/listening-fixtures";
import {
  createContactWith,
  createDeliveredRecipient,
  createUser,
  newIdentifiers,
  optOutAudit,
  suppressionRows,
} from "@tests/integration/opt-out-fixtures";
import { encrypt } from "@/server/crypto/encryption";
import { hashListenToken } from "@/server/crypto/tokens";
import { db } from "@/server/db/client";
import {
  catalogFormerToken,
  catalogLink,
  contact,
  erasedAddress,
  message,
  track,
  trackAsset,
  trackAudio,
  trackReleaseLink,
} from "@/server/db/schema";
import type { CatalogSettingsInput } from "@/server/domain/catalog";
import { grantPlan, revokeGrant } from "@/server/repositories/billing";
import { getCatalog, listCatalogCandidates } from "@/server/repositories/catalog";
import { getCatalogPageContent } from "@/server/repositories/catalog-activity";
import { eraseContact } from "@/server/repositories/contacts";
import { mergeContacts } from "./contact-merge";
import { catalogOptOutSenderName, hasOptedOut, optOutByCatalogToken } from "./opt-out";
import { contactOptedOutAt, findNotContactable, recordOptOut } from "./suppression";
import {
  catalogLinkForDelivery,
  catalogLinesFor,
  catalogOnListenPage,
  catalogUrlForListenLink,
  newCatalogLink,
  openCatalogLink,
  saveCatalogSettings,
  setCatalogEnd,
  setCatalogTurnedOff,
} from "./catalog";

// Fictional data only (CLAUDE.md §9).

const plans = { plansOn: true };

async function proWorkspace(): Promise<{ workspaceId: string; tracks: string[] }> {
  const workspaceId = await createWorkspace("Nova Lights");
  await grantPlan({ workspaceId, plan: "pro", endsAt: null, note: "test", grantedBy: null });
  const tracks = [
    await createPlayableTrack(workspaceId, "Night Drive"),
    await createPlayableTrack(workspaceId, "Harbour Lights"),
  ];
  return { workspaceId, tracks };
}

function settings(
  tracks: string[],
  change: Partial<CatalogSettingsInput> = {},
): CatalogSettingsInput {
  return {
    inEmails: true,
    audience: "everyone",
    lists: [],
    tiers: [],
    words: {},
    tracks: tracks.map((trackId) => ({ trackId, download: "off" })),
    ...change,
  };
}

async function readyCatalog(change: Partial<CatalogSettingsInput> = {}) {
  const { workspaceId, tracks } = await proWorkspace();
  expect(await saveCatalogSettings(workspaceId, settings(tracks, change), plans)).toEqual({
    ok: true,
  });
  const contactId = await createContact(workspaceId);
  const delivered = await catalogLinkForDelivery(workspaceId, contactId, plans);
  if (!delivered) throw new Error("expected a catalog link");
  const token = delivered.url.split("/c/")[1] ?? "";
  return { workspaceId, tracks, contactId, token, url: delivered.url };
}

describe("saveCatalogSettings", () => {
  it("is part of Pro: a Basic workspace can try it but not save it", async () => {
    const workspaceId = await createWorkspace();
    const track = await createTrack(workspaceId);
    expect(await saveCatalogSettings(workspaceId, settings([track]), plans)).toEqual({
      ok: false,
      error: "plan_needed",
    });
    expect((await getCatalog(workspaceId)).tracks).toEqual([]);
  });

  it("keeps the tracks in the artist's order", async () => {
    const { workspaceId, tracks } = await proWorkspace();
    const reversed = [...tracks].reverse();
    expect(await saveCatalogSettings(workspaceId, settings(reversed), plans)).toEqual({ ok: true });
    expect((await getCatalog(workspaceId)).tracks.map((track) => track.trackId)).toEqual(reversed);
  });

  it("refuses a track of another workspace", async () => {
    const { workspaceId } = await proWorkspace();
    const other = await createTrack(await createWorkspace());
    expect(await saveCatalogSettings(workspaceId, settings([other]), plans)).toEqual({
      ok: false,
      error: "track_unavailable",
    });
  });
  it("refuses a new track nobody can hear, and keeps one that was in already", async () => {
    const { workspaceId, tracks } = await proWorkspace();
    const silent = await createTrack(workspaceId, "Slow Tide");
    expect(await saveCatalogSettings(workspaceId, settings([...tracks, silent]), plans)).toEqual({
      ok: false,
      error: "track_unavailable",
    });
    expect(await saveCatalogSettings(workspaceId, settings(tracks), plans)).toEqual({ ok: true });
    await db().delete(trackAsset).where(eq(trackAsset.trackId, tracks[0]!));
    expect(await saveCatalogSettings(workspaceId, settings(tracks), plans)).toEqual({ ok: true });
  });
});

describe("the catalog link", () => {
  it("opens for the person, with one lasting address", async () => {
    const { workspaceId, contactId, token, url } = await readyCatalog();
    expect(await openCatalogLink(token, plans)).toMatchObject({ workspaceId, contactId });
    expect(await catalogLinkForDelivery(workspaceId, contactId, plans)).toEqual({
      line: "More of my music:",
      url,
    });
  });

  it("closes for a malformed or unknown token", async () => {
    expect(await openCatalogLink("nope", plans)).toBeNull();
    expect(await openCatalogLink("A".repeat(22), plans)).toBeNull();
  });

  it("closes for opted-out contacts", async () => {
    const { workspaceId, contactId, token } = await readyCatalog();
    await recordOptOut(workspaceId, contactId, {
      source: "listening_page",
      actor: { kind: "recipient" },
    });
    expect(await openCatalogLink(token, plans)).toBeNull();
    expect(await catalogLinkForDelivery(workspaceId, contactId, plans)).toBeNull();
  });

  it("closes for do-not-contact and archived contacts", async () => {
    const { contactId, token } = await readyCatalog();
    await db().update(contact).set({ doNotContact: true }).where(eq(contact.id, contactId));
    expect(await openCatalogLink(token, plans)).toBeNull();
    await db()
      .update(contact)
      .set({ doNotContact: false, archivedAt: new Date() })
      .where(eq(contact.id, contactId));
    expect(await openCatalogLink(token, plans)).toBeNull();
  });

  it("closes while turned off for the person, and opens again with the same address", async () => {
    const { workspaceId, contactId, token } = await readyCatalog();
    await setCatalogTurnedOff(workspaceId, contactId, true);
    expect(await openCatalogLink(token, plans)).toBeNull();
    expect(await catalogLinkForDelivery(workspaceId, contactId, plans)).toBeNull();
    await setCatalogTurnedOff(workspaceId, contactId, false);
    expect(await openCatalogLink(token, plans)).not.toBeNull();
  });

  it("closes after its end date", async () => {
    const { workspaceId, contactId, token } = await readyCatalog();
    await setCatalogEnd(workspaceId, contactId, new Date(Date.now() - 1000));
    expect(await openCatalogLink(token, plans)).toBeNull();
    await setCatalogEnd(workspaceId, contactId, null);
    expect(await openCatalogLink(token, plans)).not.toBeNull();
  });

  it("closes when the plan ends", async () => {
    const { workspaceId, contactId, token } = await readyCatalog();
    await revokeGrant(workspaceId);
    expect(await openCatalogLink(token, plans)).toBeNull();
    expect(await catalogLinkForDelivery(workspaceId, contactId, plans)).toBeNull();
  });

  it("closes for good when the artist makes a new link", async () => {
    const { workspaceId, contactId, token, url } = await readyCatalog();
    await newCatalogLink(workspaceId, contactId);
    expect(await openCatalogLink(token, plans)).toBeNull();
    const next = await catalogLinkForDelivery(workspaceId, contactId, plans);
    expect(next?.url).not.toBe(url);
  });

  it("closes when the contact is erased", async () => {
    const { contactId, token } = await readyCatalog();
    await db().delete(contact).where(eq(contact.id, contactId));
    expect(await openCatalogLink(token, plans)).toBeNull();
  });
});

describe("who gets the link in emails", () => {
  it("nobody while the artist has not turned it on", async () => {
    const { workspaceId, tracks } = await proWorkspace();
    await saveCatalogSettings(workspaceId, settings(tracks, { inEmails: false }), plans);
    const contactId = await createContact(workspaceId);
    expect(await catalogLinkForDelivery(workspaceId, contactId, plans)).toBeNull();
  });

  it("only people on the chosen lists or tiers, with the artist's own line", async () => {
    const { workspaceId, tracks } = await proWorkspace();
    await saveCatalogSettings(
      workspaceId,
      settings(tracks, {
        audience: "chosen",
        lists: ["Radio"],
        tiers: ["A"],
        words: { emailLine: "All my music:" },
      }),
      plans,
    );
    const onList = await createContact(workspaceId);
    await db()
      .update(contact)
      .set({ tags: ["Radio"] })
      .where(eq(contact.id, onList));
    const withTier = await createContact(workspaceId);
    await db().update(contact).set({ tier: "A" }).where(eq(contact.id, withTier));
    const other = await createContact(workspaceId);
    const lines = await catalogLinesFor(workspaceId, [onList, withTier, other], plans);
    expect(lines).toEqual(
      new Map([
        [onList, "All my music:"],
        [withTier, "All my music:"],
      ]),
    );
    expect(await catalogLinkForDelivery(workspaceId, other, plans)).toBeNull();
  });

  it("never a sample contact, and a sample contact's page stays closed", async () => {
    const { workspaceId, contactId, token } = await readyCatalog();
    await db().update(contact).set({ isSample: true }).where(eq(contact.id, contactId));
    expect(await catalogLinesFor(workspaceId, [contactId], plans)).toEqual(new Map());
    expect(await catalogLinkForDelivery(workspaceId, contactId, plans)).toBeNull();
    expect(await openCatalogLink(token, plans)).toBeNull();
  });
});

describe("the catalog from a listening page", () => {
  async function listenerWithCatalog() {
    const { workspaceId, tracks } = await proWorkspace();
    expect(await saveCatalogSettings(workspaceId, settings(tracks), plans)).toEqual({ ok: true });
    const fixture = await createListenFixture({ workspaceId });
    return { workspaceId, fixture, link: { id: fixture.linkId, workspaceId } };
  }

  it("opens the catalog of the person the listening link went to", async () => {
    const { fixture, link } = await listenerWithCatalog();
    expect(await catalogOnListenPage(link, plans)).toBe(true);
    const url = await catalogUrlForListenLink(link, plans);
    expect(url).toMatch(/\/c\/[A-Za-z0-9_-]{22}$/);
    const opened = await openCatalogLink(url?.split("/c/")[1] ?? "", plans);
    expect(opened?.contactId).toBe(fixture.contactId);
  });

  it("leaves the catalog out for a person it is turned off for", async () => {
    const { workspaceId, fixture, link } = await listenerWithCatalog();
    await setCatalogTurnedOff(workspaceId, fixture.contactId, true);
    expect(await catalogOnListenPage(link, plans)).toBe(false);
    expect(await catalogUrlForListenLink(link, plans)).toBeNull();
  });
});

describe("opting out from the catalog page", () => {
  it("closes the page and leaves the line out of every later email", async () => {
    const { workspaceId, contactId, token } = await readyCatalog();
    await optOutByCatalogToken(token);
    expect(await openCatalogLink(token, plans)).toBeNull();
    expect((await catalogLinesFor(workspaceId, [contactId], plans)).size).toBe(0);
  });

  it("shows to the artist as the person's own opt-out, with its date", async () => {
    const { workspaceId, contactId, token } = await readyCatalog();
    const before = Date.now();
    expect(await contactOptedOutAt(workspaceId, contactId)).toBeNull();
    await optOutByCatalogToken(token);
    expect((await findNotContactable(workspaceId, [contactId])).get(contactId)).toBe("opted_out");
    const at = await contactOptedOutAt(workspaceId, contactId);
    // The database's clock may run a little behind this one.
    expect(at?.getTime()).toBeGreaterThan(before - 60_000);
  });

  it("ignores a token that was never issued", async () => {
    await expect(optOutByCatalogToken("AbCdEfGhIjKlMnOpQrStUv")).resolves.toBeUndefined();
  });
});

describe("opting out from a catalog link that no longer opens", () => {
  const reason = async (workspaceId: string, contactId: string) =>
    (await findNotContactable(workspaceId, [contactId])).get(contactId);

  it("blocks the person when the artist made a new link, twice", async () => {
    const { workspaceId, contactId, token } = await readyCatalog();
    await newCatalogLink(workspaceId, contactId);
    await catalogLinkForDelivery(workspaceId, contactId, plans);
    await newCatalogLink(workspaceId, contactId);
    expect(await openCatalogLink(token, plans)).toBeNull();
    expect(await catalogOptOutSenderName(token)).toBeNull();
    expect(await reason(workspaceId, contactId)).toBeUndefined();

    await optOutByCatalogToken(token);

    expect(await reason(workspaceId, contactId)).toBe("opted_out");
  });

  it("keeps nothing when there was no link to replace", async () => {
    const { workspaceId } = await proWorkspace();
    const contactId = await createContact(workspaceId);
    await newCatalogLink(workspaceId, contactId);
    expect(
      await db().$count(catalogFormerToken, eq(catalogFormerToken.workspaceId, workspaceId)),
    ).toBe(0);
  });

  it.each(["current", "replaced"] as const)(
    "blocks the kept contact after a merge, from the other one's %s link",
    async (which) => {
      const { workspaceId, contactId: otherId, token } = await readyCatalog();
      if (which === "replaced") await newCatalogLink(workspaceId, otherId);
      const keepId = await createContact(workspaceId);
      const own = await catalogLinkForDelivery(workspaceId, keepId, plans);
      await mergeContacts(workspaceId, keepId, otherId, await createUser());
      expect(await openCatalogLink(token, plans)).toBeNull();
      expect(await openCatalogLink(own?.url.split("/c/")[1] ?? "", plans)).not.toBeNull();

      await optOutByCatalogToken(token);

      expect(await reason(workspaceId, keepId)).toBe("opted_out");
    },
  );

  it("covers the addresses their messages went to, like after a deletion", async () => {
    const { workspaceId, contactId: otherId, token } = await readyCatalog();
    const [former, merged, unsent] = [newIdentifiers(), newIdentifiers(), newIdentifiers()];
    // They got a message, changed their address, got one more and were merged.
    await createDeliveredRecipient(workspaceId, otherId, { toAddress: former.email });
    await createDeliveredRecipient(workspaceId, otherId, { toAddress: merged.email });
    const draft = await createDeliveredRecipient(workspaceId, otherId, { toAddress: unsent.email });
    await db()
      .update(message)
      .set({ state: "draft", sentAt: null })
      .where(eq(message.campaignRecipientId, draft.recipientId));
    const keepId = await createContact(workspaceId);
    await mergeContacts(workspaceId, keepId, otherId, await createUser());

    await optOutByCatalogToken(token);

    expect(await reason(workspaceId, keepId)).toBe("opted_out");
    for (const { email } of [former, merged]) {
      const again = await createContactWith(workspaceId, { email });
      expect(await reason(workspaceId, again)).toBe("opted_out");
    }
    // Nothing reached that one: a typing mistake must not block a stranger.
    const stranger = await createContactWith(workspaceId, { email: unsent.email });
    expect(await reason(workspaceId, stranger)).toBeUndefined();
  });

  it("stays in its own workspace", async () => {
    const one = await readyCatalog();
    const two = await readyCatalog();
    await newCatalogLink(one.workspaceId, one.contactId);
    await optOutByCatalogToken(one.token);
    expect(await reason(one.workspaceId, one.contactId)).toBe("opted_out");
    expect(await reason(two.workspaceId, two.contactId)).toBeUndefined();
  });
});

describe("opting out from the catalog page after the contact was erased", () => {
  const keptFor = (token: string) =>
    db()
      .select()
      .from(erasedAddress)
      .where(eq(erasedAddress.catalogTokenHash, hashListenToken(token)));

  /** Someone with a catalog link who got an email at each address; the contact has the last one. */
  async function personWithCatalog(addresses: string[]) {
    const { workspaceId, tracks } = await proWorkspace();
    await saveCatalogSettings(workspaceId, settings(tracks), plans);
    const email = addresses.at(-1) ?? newIdentifiers().email;
    const contactId = await createContactWith(workspaceId, { email });
    for (const toAddress of addresses) {
      await createDeliveredRecipient(workspaceId, contactId, { toAddress });
    }
    const delivered = await catalogLinkForDelivery(workspaceId, contactId, plans);
    const token = delivered?.url.split("/c/")[1] ?? "";
    expect(await openCatalogLink(token, plans)).not.toBeNull();
    const erase = async () =>
      expect(await eraseContact(workspaceId, contactId, await createUser())).toBe(true);
    return { workspaceId, contactId, token, erase };
  }

  const newEmail = () => newIdentifiers().email!;

  it("blocks the address, also for whoever is added with it later", async () => {
    const email = newEmail();
    const { workspaceId, token, erase } = await personWithCatalog([email]);
    await erase();
    const already = await createContactWith(workspaceId, { email });

    await optOutByCatalogToken(token);

    expect((await findNotContactable(workspaceId, [already])).get(already)).toBe("opted_out");
    expect(await suppressionRows(workspaceId)).toEqual([
      {
        channel: "email",
        source: "listening_page",
        valueEncrypted: null,
        valueHmac: expect.stringMatching(/^stable\./),
      },
    ]);
    expect(await optOutAudit(workspaceId)).toMatchObject([
      {
        actorKind: "recipient",
        entity: "catalog_link",
        entityId: null,
        meta: { source: "listening_page", channels: ["email"], added: 1 },
      },
    ]);
    // Nothing is left of the link, nor of the same address with the email's own link.
    expect(await db().$count(erasedAddress, eq(erasedAddress.workspaceId, workspaceId))).toBe(0);
    await optOutByCatalogToken(token);
    expect(await optOutAudit(workspaceId)).toHaveLength(1);
  });

  it("closes the catalog at once and keeps only codes, which block nobody", async () => {
    const email = newEmail();
    const { workspaceId, token, erase } = await personWithCatalog([email]);
    await erase();

    expect(await openCatalogLink(token, plans)).toBeNull();
    expect(await catalogOptOutSenderName(token)).toBeNull();
    expect(await db().$count(catalogLink, eq(catalogLink.workspaceId, workspaceId))).toBe(0);
    const kept = await keptFor(token);
    expect(kept).toEqual([
      {
        id: expect.any(String),
        workspaceId,
        listenLinkId: null,
        catalogTokenHash: hashListenToken(token),
        channel: "email",
        valueHmac: expect.stringMatching(/^stable\./),
      },
    ]);
    expect(JSON.stringify(kept)).not.toContain(token);
    const again = await createContactWith(workspaceId, { email });
    expect(await findNotContactable(workspaceId, [again])).toEqual(new Map());
  });

  it("covers every address their messages went to: all of them led to this one page", async () => {
    const [former, current] = [newEmail(), newEmail()];
    const { workspaceId, token, erase } = await personWithCatalog([former, current]);
    await erase();

    await optOutByCatalogToken(token);

    const ids = [
      await createContactWith(workspaceId, { email: former }),
      await createContactWith(workspaceId, { email: current }),
    ];
    expect([...(await findNotContactable(workspaceId, ids)).keys()].sort()).toEqual(ids.sort());
  });

  it("works from a replaced link too", async () => {
    const email = newEmail();
    const { workspaceId, contactId, token, erase } = await personWithCatalog([email]);
    await newCatalogLink(workspaceId, contactId);
    const current = await catalogLinkForDelivery(workspaceId, contactId, plans);
    await erase();
    expect(await keptFor(token)).toHaveLength(1);
    expect(await keptFor(current?.url.split("/c/")[1] ?? "")).toHaveLength(1);

    await optOutByCatalogToken(token);

    const again = await createContactWith(workspaceId, { email });
    expect((await findNotContactable(workspaceId, [again])).get(again)).toBe("opted_out");
    expect(await db().$count(erasedAddress, eq(erasedAddress.workspaceId, workspaceId))).toBe(0);
  });

  it("keeps an earlier opt-out from the catalog on their listening pages", async () => {
    const email = newEmail();
    const { workspaceId, contactId, token, erase } = await personWithCatalog([email]);
    const listening = await createDeliveredRecipient(workspaceId, contactId, { toAddress: email });
    await optOutByCatalogToken(token);
    expect(await hasOptedOut(listening.token)).toBe(true);
    await erase();
    expect(await hasOptedOut(listening.token)).toBe(true);
  });

  it("keeps nothing for a link that was only copied, or a listed opt-out", async () => {
    const copied = await personWithCatalog([]);
    await copied.erase();
    expect(await keptFor(copied.token)).toEqual([]);

    const optedOut = await personWithCatalog([newEmail()]);
    await optOutByCatalogToken(optedOut.token);
    await optedOut.erase();
    expect(await keptFor(optedOut.token)).toEqual([]);
  });

  it("goes when the person, added again, opts out with a newer link", async () => {
    const email = newEmail();
    const { workspaceId, token, erase } = await personWithCatalog([email]);
    await erase();
    const again = await createContactWith(workspaceId, { email });
    await recordOptOut(workspaceId, again, {
      source: "listening_page",
      actor: { kind: "recipient" },
    });
    expect(await keptFor(token)).toEqual([]);
  });
});

describe("listCatalogCandidates", () => {
  it("says which tracks have audio, and leaves out archived ones", async () => {
    const fixture = await createListenFixture();
    const silent = await createTrack(fixture.workspaceId, "Slow Tide");
    const archived = await createTrack(fixture.workspaceId, "Old Demo");
    await db().update(track).set({ archivedAt: new Date() }).where(eq(track.id, archived));
    const candidates = await listCatalogCandidates(fixture.workspaceId);
    expect(candidates.map((candidate) => [candidate.trackId, candidate.hasAudio])).toEqual(
      expect.arrayContaining([
        [fixture.trackId, true],
        [silent, false],
      ]),
    );
    expect(candidates.map((candidate) => candidate.trackId)).not.toContain(archived);
  });

  it("says which tracks have a file to download, which are out, and which have store buttons", async () => {
    const { workspaceId, tracks } = await proWorkspace();
    const [streamOnly = "", withLink = ""] = tracks;
    await db()
      .insert(trackAsset)
      .values({
        workspaceId,
        trackId: withLink,
        kind: "dropbox",
        purpose: "download",
        urlEncrypted: encrypt("asset-url", "https://www.dropbox.com/scl/fi/example/master.wav"),
        urlDisplay: "dropbox.com/…/master.wav",
      });
    const uploaded = await createTrack(workspaceId, "Low Tide");
    await db()
      .insert(trackAudio)
      .values({
        workspaceId,
        trackId: uploaded,
        storageKey: `${workspaceId}/${randomUUID()}.wav`,
        originalName: "low-tide.wav",
        contentType: "audio/wav",
        sizeBytes: 44,
      });
    const day = new Date();
    await db()
      .update(track)
      .set({ releaseDaySetAt: day, releasedAt: day })
      .where(eq(track.id, uploaded));
    const flags = (
      rows: { trackId: string; hasDownloadFile: boolean; out: boolean; hasStoreLinks: boolean }[],
    ) =>
      Object.fromEntries(
        rows.map((row) => [row.trackId, [row.hasDownloadFile, row.out, row.hasStoreLinks]]),
      );
    // Out, but no store buttons yet: the page keeps its answer buttons.
    expect(flags(await listCatalogCandidates(workspaceId))[uploaded]).toEqual([true, true, false]);
    await db().insert(trackReleaseLink).values({
      workspaceId,
      trackId: uploaded,
      position: 1,
      url: "https://open.example.com/track/low-tide",
    });
    const expected = {
      [streamOnly]: [false, false, false],
      [withLink]: [true, false, false],
      [uploaded]: [true, true, true],
    };
    expect(flags(await listCatalogCandidates(workspaceId))).toEqual(expected);
    // The editor's rows for tracks already in say the same.
    expect(
      await saveCatalogSettings(workspaceId, settings([streamOnly, withLink, uploaded]), plans),
    ).toEqual({ ok: true });
    expect(flags((await getCatalog(workspaceId)).tracks)).toEqual(expected);
  });
});

describe("the editor's catalog rows", () => {
  it("say which tracks the person's page shows, and how long an uploaded file is", async () => {
    const { workspaceId, tracks } = await proWorkspace();
    const [stays = "", archived = ""] = tracks;
    const silent = await createPlayableTrack(workspaceId, "Slow Tide");
    const uploaded = await createTrack(workspaceId, "Low Tide");
    await db()
      .insert(trackAudio)
      .values({
        workspaceId,
        trackId: uploaded,
        storageKey: `${workspaceId}/${randomUUID()}.wav`,
        originalName: "low-tide.wav",
        contentType: "audio/wav",
        sizeBytes: 44,
        durationMs: 300_000,
      });
    expect(
      await saveCatalogSettings(workspaceId, settings([stays, archived, silent, uploaded]), plans),
    ).toEqual({ ok: true });
    await db().update(track).set({ archivedAt: new Date() }).where(eq(track.id, archived));
    await db().delete(trackAsset).where(eq(trackAsset.trackId, silent));

    const rows = (await getCatalog(workspaceId)).tracks;
    expect(rows.map((row) => [row.trackId, row.onPage, row.fileDurationMs])).toEqual([
      [stays, true, null],
      [archived, false, null],
      [silent, false, null],
      [uploaded, true, 300_000],
    ]);
    const page = await getCatalogPageContent(workspaceId, await createContact(workspaceId));
    expect(page.tracks.map((row) => row.trackId)).toEqual(
      rows.filter((row) => row.onPage).map((row) => row.trackId),
    );
  });
});
