import { randomUUID } from "node:crypto";
import { readdir, rm } from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createTrack } from "@tests/integration/fixtures";
import { createArtist } from "@tests/integration/pool";
import { db } from "@/server/db/client";
import { artistPagePart, artistProfile, track, trackReleaseLink, user } from "@/server/db/schema";
import {
  pageInputSchema,
  partPictureLimits,
  type PartDraft,
} from "@/server/domain/artist-page/editor";
import type { ArtistPageMode } from "@/server/domain/artist-page/mode";
import { grantPlan, revokeGrant } from "@/server/repositories/billing";
import { workspaceUploadBytes } from "@/server/repositories/storage-usage";
import { addTester, setTesterFeature } from "@/server/repositories/testers";
import {
  askAboutAddress,
  changeAddress,
  hasArtistPages,
  loadPageEditor,
  mayChooseAddress,
  ownPartPicture,
  savePage,
  startPage,
  turnPage,
} from "./artist-page-editor";
import { findArtistPage } from "./artist-pages";

const setting = vi.hoisted(() => ({ mode: "open" as ArtistPageMode, mailer: false }));
vi.mock("@/lib/env", async (original) => {
  const { env } = await original<typeof import("@/lib/env")>();
  const mailer = { SYSTEM_SMTP_HOST: "smtp.example.com", SYSTEM_MAIL_FROM: "app@example.com" };
  return {
    env: () => ({ ...env(), ARTIST_PAGES: setting.mode, ...(setting.mailer ? mailer : {}) }),
  };
});
beforeEach(() => {
  setting.mode = "open";
  setting.mailer = false;
});

const uploads = process.env.UPLOADS_DIR ?? "";
afterAll(() => rm(uploads, { recursive: true, force: true }));
const filesOf = (workspaceId: string) =>
  readdir(path.join(uploads, workspaceId)).catch(() => [] as string[]);

const now = new Date("2026-06-01T12:00:00Z");

/** A WebP whose header says this size, then filler: the server reads no pixels. */
function webp(size: number = partPictureLimits.sizePx, filler = 64): Blob {
  const frame = Buffer.alloc(10 + filler, 7);
  frame.set([0x10, 0x02, 0x00, 0x9d, 0x01, 0x2a], 0);
  frame.writeUInt16LE(size, 6);
  frame.writeUInt16LE(size, 8);
  const head = Buffer.alloc(20);
  head.write("RIFF", 0);
  head.writeUInt32LE(12 + frame.length, 4);
  head.write("WEBPVP8 ", 8);
  head.writeUInt32LE(frame.length, 16);
  return new Blob([head, frame]);
}

async function createPage() {
  const artist = await createArtist();
  await startPage(artist.workspaceId, "Account name", now);
  return artist;
}
async function editorOf(workspaceId: string) {
  const editor = await loadPageEditor(workspaceId, now);
  if (!editor) throw new Error("no page");
  return editor;
}
const every = () => ({ id: randomUUID(), isOn: true, showFrom: "", hideAfter: "" });
const link = (title: string, more: object = {}): PartDraft => ({
  ...every(),
  kind: "link",
  title,
  note: "",
  url: "https://example.com/1",
  standsOut: false,
  picture: "keep",
  ...more,
});
const text = (note: string): PartDraft => ({ ...every(), kind: "text", title: "", note });

/** Saves these parts over the page as it is now. */
async function save(
  workspaceId: string,
  parts: PartDraft[],
  {
    files = {},
    version,
    openShort,
  }: {
    files?: Record<string, Blob>;
    version?: string;
    openShort?: (link: string) => Promise<string>;
  } = {},
) {
  const { page } = await editorOf(workspaceId);
  const { look, accent } = page;
  const input = pageInputSchema.parse({ version: version ?? page.version, look, accent, parts });
  return savePage(workspaceId, input, new Map(Object.entries(files)), openShort);
}

describe("a new page", () => {
  it("is off and empty, with an address made of the artist's name", async () => {
    const { workspaceId } = await createPage();
    const { page, parts, profile } = await editorOf(workspaceId);
    expect(page).toMatchObject({ isOn: false, look: "classic", accent: "#ff5a36" });
    expect(page.address).toMatch(/^nova-lights-\d{4}$/);
    expect(parts).toEqual([]);
    expect(profile).toEqual({
      name: "Nova Lights",
      line: null,
      picture: null,
      pictureId: null,
      profiles: [],
    });
    expect(await findArtistPage(page.address, now)).toBeNull();
  });

  it("is made once, and takes another number when one is taken", async () => {
    const first = await createArtist();
    const second = await createArtist();
    const number = 10 ** 8 + Math.floor(Math.random() * 10 ** 8);
    const pick = (digits: number) => number + digits;
    await startPage(first.workspaceId, "", now, pick);
    await startPage(first.workspaceId, "", now, pick);
    await startPage(second.workspaceId, "", now, pick);
    expect((await editorOf(first.workspaceId)).page.address).toBe(`nova-lights-${number + 4}`);
    expect((await editorOf(second.workspaceId)).page.address).toBe(`nova-lights-${number + 5}`);
  });

  it("has the words and links of the profile as they are now", async () => {
    const { workspaceId } = await createPage();
    await db()
      .update(artistProfile)
      .set({ bio: "Late trains.", links: { website: "https://nova.example.com" } })
      .where(eq(artistProfile.workspaceId, workspaceId));
    expect((await editorOf(workspaceId)).profile).toMatchObject({
      line: "Late trains.",
      profiles: [{ name: "website", url: "https://nova.example.com" }],
    });
  });

  it("is not there before the artist asks for it", async () => {
    const { workspaceId } = await createArtist();
    expect(await loadPageEditor(workspaceId, now)).toBeNull();
  });
});

describe("who has artist pages", () => {
  it("follows the setting", async () => {
    const { workspaceId, userId } = await createArtist();
    expect(await hasArtistPages(workspaceId)).toBe(true);
    setting.mode = "off";
    expect(await hasArtistPages(workspaceId)).toBe(false);
    setting.mode = "testers";
    expect(await hasArtistPages(workspaceId)).toBe(false);
    await db().update(user).set({ platformRole: "admin" }).where(eq(user.id, userId));
    expect(await hasArtistPages(workspaceId)).toBe(true);
  });

  it("is the people on the list who confirmed their address, for this feature", async () => {
    const { workspaceId, userId } = await createArtist();
    const other = await createArtist();
    const change = (values: Partial<typeof user.$inferInsert>) =>
      db().update(user).set(values).where(eq(user.id, userId)).returning({ email: user.email });
    const [account] = await change({ emailVerified: false });
    const { email } = account!;
    const tester = { email, adminUserId: other.userId };
    setting.mode = "testers";

    await addTester({ ...tester, features: ["pool"] });
    await change({ emailVerified: true });
    expect(await hasArtistPages(workspaceId)).toBe(false);
    await setTesterFeature({ ...tester, feature: "artistPages", isOn: true });
    expect(await hasArtistPages(workspaceId)).toBe(true);
    expect(await hasArtistPages(other.workspaceId)).toBe(false);

    await change({ emailVerified: false });
    expect(await hasArtistPages(workspaceId)).toBe(false);
    await change({ emailVerified: true, suspendedAt: new Date() });
    expect(await hasArtistPages(workspaceId)).toBe(false);
    await change({ suspendedAt: null });
    setting.mode = "off";
    expect(await hasArtistPages(workspaceId)).toBe(false);
    setting.mode = "testers";
    await setTesterFeature({ ...tester, feature: "artistPages", isOn: false });
    expect(await hasArtistPages(workspaceId)).toBe(false);
  });
});

describe("saving", () => {
  it("keeps every kind of part in its order, and brings it back as it was typed", async () => {
    const { workspaceId } = await createPage();
    const trackId = await createTrack(workspaceId, "Night Drive");
    const parts: PartDraft[] = [
      { ...every(), kind: "release", trackId, note: "Out now" },
      {
        ...every(),
        kind: "shows",
        title: "Shows",
        shows: [{ date: "2026-07-01", place: "Club Example", city: "", url: "" }],
      },
      { ...link("Shop"), showFrom: "2026-06-01", hideAfter: "2026-06-30" },
      text("Hello\nyou"),
      { ...every(), kind: "booking", title: "Book me", email: "bookings@example.com" },
      { ...every(), kind: "listen", title: "Listen" },
    ];
    expect(await save(workspaceId, parts)).toMatchObject({ ok: true });
    expect((await editorOf(workspaceId)).parts).toEqual(parts);

    // Another order, one changed, one gone, one new.
    const next = [parts[4]!, { ...parts[2]!, title: "New shop" } as PartDraft, text("Third")];
    await save(workspaceId, next);
    expect((await editorOf(workspaceId)).parts).toEqual(next);
  });

  it("moves what stands out from one link to another", async () => {
    const { workspaceId } = await createPage();
    const [a, b] = [link("A", { standsOut: true }), link("B")];
    await save(workspaceId, [a, b]);
    const next = [
      { ...a, standsOut: false },
      { ...b, standsOut: true },
    ] as PartDraft[];
    expect(await save(workspaceId, next)).toMatchObject({ ok: true });
    expect((await editorOf(workspaceId)).parts).toEqual(next);
  });

  it("refuses to write over what another window saved in between", async () => {
    const { workspaceId } = await createPage();
    const { version } = (await editorOf(workspaceId)).page;
    const first = await save(workspaceId, [text("From the phone")], { version });
    expect(first).toMatchObject({ ok: true });
    expect(await save(workspaceId, [text("From the computer")], { version })).toEqual({
      ok: false,
      error: "changed",
    });
    expect((await editorOf(workspaceId)).parts).toMatchObject([{ note: "From the phone" }]);
    if (!first.ok) throw new Error("not saved");
    expect(await save(workspaceId, [], { version: first.version })).toMatchObject({ ok: true });
  });

  it("is still possible after the page was turned on, and never touches another artist", async () => {
    const { workspaceId } = await createPage();
    const other = await createPage();
    const theirs = text("Theirs");
    await save(other.workspaceId, [theirs]);
    const { version } = (await editorOf(workspaceId)).page;
    await turnPage(workspaceId, true, { emailVerified: true });
    await expect(save(workspaceId, [{ ...theirs, id: theirs.id }], { version })).rejects.toThrow();
    expect(await save(workspaceId, [text("Mine")], { version })).toMatchObject({ ok: true });
    expect((await editorOf(other.workspaceId)).parts).toEqual([theirs]);
  });

  it("takes only a track of the artist's own", async () => {
    const { workspaceId } = await createPage();
    const other = await createArtist();
    const trackId = await createTrack(other.workspaceId, "Not mine");
    expect(await save(workspaceId, [{ ...every(), kind: "release", trackId, note: "" }])).toEqual({
      ok: false,
      error: "trackGone",
    });
  });
});

it("a private link from before stays in its field, off the page, until it is changed", async () => {
  const { workspaceId } = await createPage();
  const parts = [link("Secret"), text("Hello")];
  await save(workspaceId, parts);
  await turnPage(workspaceId, true, { emailVerified: true });
  const secret = "https://soundcloud.com/nova/night-drive/s-SeCrEt42";
  await db().update(artistPagePart).set({ url: secret }).where(eq(artistPagePart.id, parts[0]!.id));

  const editor = await editorOf(workspaceId);
  expect(editor.parts).toMatchObject([{ title: "Secret", url: secret }, { note: "Hello" }]);
  expect(await findArtistPage(editor.page.address, now)).toMatchObject({
    view: { parts: [{ text: "Hello" }] },
  });
  const changed = editor.parts.map((part) =>
    part.kind === "link" ? { ...part, url: "https://soundcloud.com/nova" } : part,
  );
  expect(await save(workspaceId, changed)).toMatchObject({ ok: true });
  expect(await findArtistPage(editor.page.address, now)).toMatchObject({
    view: { parts: [{ url: "https://soundcloud.com/nova" }, { text: "Hello" }] },
  });
});

describe("a short SoundCloud link", () => {
  const short = (code: string) => `https://on.soundcloud.com/${code}`;
  const opensTo: Record<string, string> = {
    [short("mix")]: "https://soundcloud.com/nova/mix?si=abc&utm_source=clipboard",
    [short("tickets")]: "https://soundcloud.com/nova",
    [short("secret")]: "https://soundcloud.com/nova/night-drive/s-SeCrEt42?si=abc",
  };
  const openShort = vi.fn((link: string) => Promise.resolve(opensTo[link] ?? link));
  beforeEach(() => openShort.mockClear());
  const shows = (url: string): PartDraft => ({
    ...every(),
    kind: "shows",
    title: "Shows",
    shows: [
      { date: "2026-07-01", place: "Club Example", city: "", url: "" },
      { date: "2026-07-02", place: "Club Example", city: "", url },
    ],
  });

  it("is stored as the full address, without what says who shared it", async () => {
    const { workspaceId } = await createPage();
    const parts = [
      link("Mix", { url: short("mix") }),
      shows(short("tickets")),
      link("Shop", { url: "https://shop.example.com/?item=1" }),
    ];
    expect(await save(workspaceId, parts, { openShort })).toMatchObject({
      ok: true,
      opened: {
        [short("mix")]: "https://soundcloud.com/nova/mix",
        [short("tickets")]: "https://soundcloud.com/nova",
      },
    });
    expect((await editorOf(workspaceId)).parts).toMatchObject([
      { url: "https://soundcloud.com/nova/mix" },
      { shows: [{ url: "" }, { url: "https://soundcloud.com/nova" }] },
      { url: "https://shop.example.com/?item=1" },
    ]);
    expect(openShort).toHaveBeenCalledTimes(2);
  });

  it("is refused when it opens something private, or nothing, and nothing is saved", async () => {
    const { workspaceId } = await createPage();
    const before = text("Before");
    await save(workspaceId, [before]);
    const secret = link("Secret", { url: short("secret"), picture: "new" });
    const gone = shows(short("gone"));
    const answer = await save(workspaceId, [link("Mix", { url: short("mix") }), secret, gone], {
      files: { [secret.id]: webp() },
      openShort,
    });
    expect(answer).toEqual({
      ok: false,
      error: "links",
      parts: {
        [secret.id]: { url: "privateLink" },
        [gone.id]: { "shows.1.url": "shortLink" },
      },
    });
    expect((await editorOf(workspaceId)).parts).toEqual([before]);
    expect(await filesOf(workspaceId)).toEqual([]);
  });

  it("is opened once however often it is on the page, and with a few others at a time", async () => {
    const { workspaceId } = await createPage();
    let open = 0;
    let most = 0;
    const slowly = vi.fn(async (link: string) => {
      most = Math.max(most, ++open);
      await new Promise((done) => setTimeout(done, 1));
      open -= 1;
      return link.replace("on.soundcloud.com", "soundcloud.com/nova");
    });
    const codes = Array.from({ length: 30 }, (_, index) => `mix-${index}`);
    const parts = [
      ...codes.map((code) => link(code, { url: short(code) })),
      shows(short("mix-1")),
      shows(short("mix-1")),
    ];
    expect(await save(workspaceId, parts, { openShort: slowly })).toMatchObject({ ok: true });
    expect(slowly).toHaveBeenCalledTimes(codes.length);
    expect(most).toBeLessThanOrEqual(8);
    const full = (code: string) => `https://soundcloud.com/nova/${code}`;
    expect((await editorOf(workspaceId)).parts).toMatchObject([
      ...codes.map((code) => ({ url: full(code) })),
      { shows: [{ url: "" }, { url: full("mix-1") }] },
      { shows: [{ url: "" }, { url: full("mix-1") }] },
    ]);
  });
});

describe("the picture of a link", () => {
  it("is kept until it is changed, removed or deleted with its link", async () => {
    const { workspaceId } = await createPage();
    const part = link("Shop", { picture: "new" }) as PartDraft & { kind: "link" };
    const saved = await save(workspaceId, [part], { files: { [part.id]: webp() } });
    if (!saved.ok) throw new Error(saved.error);
    const pictureId = saved.pictures[part.id]!;
    expect((await editorOf(workspaceId)).pictures).toEqual({ [part.id]: pictureId });
    expect(await filesOf(workspaceId)).toHaveLength(1);
    expect(await workspaceUploadBytes(workspaceId)).toBeGreaterThan(0);

    // For the artist, and for nobody else by this address.
    expect((await ownPartPicture(workspaceId, pictureId)).status).toBe(200);
    const other = await createPage();
    expect((await ownPartPicture(other.workspaceId, pictureId)).status).toBe(404);
    expect((await ownPartPicture(workspaceId, "nothing")).status).toBe(404);

    await save(workspaceId, [{ ...part, title: "Other words", picture: "keep" }]);
    expect((await editorOf(workspaceId)).pictures).toEqual({ [part.id]: pictureId });
    await save(workspaceId, [part], { files: { [part.id]: webp(256, 90) } });
    expect((await editorOf(workspaceId)).pictures[part.id]).not.toBe(pictureId);
    expect(await filesOf(workspaceId)).toHaveLength(1);
    await save(workspaceId, [{ ...part, picture: "remove" }]);
    expect((await editorOf(workspaceId)).pictures).toEqual({});
    expect(await filesOf(workspaceId)).toEqual([]);

    await save(workspaceId, [part], { files: { [part.id]: webp() } });
    await save(workspaceId, []);
    expect(await filesOf(workspaceId)).toEqual([]);
    expect(await workspaceUploadBytes(workspaceId)).toBe(0);
  });

  it("is refused when it is missing, no picture, too large or not the small square", async () => {
    const { workspaceId } = await createPage();
    const good = link("Good", { picture: "new" });
    const bad = link("Bad", { picture: "new" });
    const files: (Blob | null)[] = [
      null,
      new Blob(["<svg/>"]),
      webp(512),
      webp(256, partPictureLimits.maxBytes),
    ];
    for (const file of files) {
      const sent = { [good.id]: webp(), ...(file ? { [bad.id]: file } : {}) };
      expect(await save(workspaceId, [good, bad], { files: sent })).toEqual({
        ok: false,
        error: "picture",
      });
    }
    // Nothing of a refused save is left behind, also not of one for an old state of the page.
    await save(workspaceId, [good], { files: { [good.id]: webp() }, version: "old" });
    expect(await filesOf(workspaceId)).toEqual([]);
    expect((await editorOf(workspaceId)).parts).toEqual([]);
  });
});

describe("the tracks to choose from", () => {
  it("are the ones that are out, with their shops, and the one that is on the page", async () => {
    const { workspaceId } = await createPage();
    const ids = {
      out: await createTrack(workspaceId, "Out"),
      later: await createTrack(workspaceId, "Later"),
      onPage: await createTrack(workspaceId, "On the page"),
    };
    await db().update(track).set({ status: "released" }).where(eq(track.id, ids.out));
    await db()
      .update(track)
      .set({ status: "released", releaseDate: "2026-06-02" })
      .where(eq(track.id, ids.later));
    await db().insert(trackReleaseLink).values({
      workspaceId,
      trackId: ids.out,
      position: 1,
      url: "https://nova.bandcamp.com/track/out",
    });
    await save(workspaceId, [{ ...every(), kind: "release", trackId: ids.onPage, note: "" }]);
    const { tracks } = await editorOf(workspaceId);
    expect(tracks).toHaveLength(2);
    expect(tracks.find((one) => one.trackId === ids.out)).toEqual({
      trackId: ids.out,
      title: "Out",
      isOut: true,
      artworkUrl: null,
      stores: [{ name: "Bandcamp", url: "https://nova.bandcamp.com/track/out" }],
    });
    expect(tracks.find((one) => one.trackId === ids.onPage)).toMatchObject({ isOut: false });
  });
});

describe("turning the page on and off", () => {
  it("shows it and hides it", async () => {
    const { workspaceId } = await createPage();
    await save(workspaceId, [text("Hello")]);
    const { address } = (await editorOf(workspaceId)).page;
    expect(await turnPage(workspaceId, true, { emailVerified: true })).toEqual({ ok: true });
    expect(await findArtistPage(address, now)).toMatchObject({
      kind: "page",
      view: { parts: [{ text: "Hello" }] },
    });
    await turnPage(workspaceId, false, { emailVerified: true });
    expect(await findArtistPage(address, now)).toBeNull();
  });

  it("needs a confirmed email address where the server can ask for one", async () => {
    const { workspaceId } = await createPage();
    setting.mailer = true;
    expect(await turnPage(workspaceId, true, { emailVerified: false })).toEqual({
      ok: false,
      error: "confirmEmail",
    });
    expect((await editorOf(workspaceId)).page.isOn).toBe(false);
    expect(await turnPage(workspaceId, false, { emailVerified: false })).toEqual({ ok: true });
    setting.mailer = false;
    expect(await turnPage(workspaceId, true, { emailVerified: false })).toEqual({ ok: true });
  });
});

describe("the artist's own choice of an address", () => {
  const fresh = () => `n${randomUUID().slice(0, 12)}`;

  it("is answered while it is typed", async () => {
    const { workspaceId } = await createPage();
    const other = await createPage();
    const { address } = (await editorOf(workspaceId)).page;
    const theirs = (await editorOf(other.workspaceId)).page.address;
    const ask = (typed: string) => askAboutAddress(workspaceId, typed, now);
    expect(await ask(` @${address.toUpperCase()}`)).toBe("yours");
    expect(await ask(theirs)).toBe("taken");
    expect(await ask(fresh())).toBe("free");
    expect(await ask("no spaces")).toBe("characters");
    expect(await ask("linktrack")).toBe("refused");
  });

  it("leads from the old address to the new one", async () => {
    const { workspaceId } = await createPage();
    await turnPage(workspaceId, true, { emailVerified: true });
    const before = (await editorOf(workspaceId)).page.address;
    const next = fresh();
    expect(await changeAddress(workspaceId, `https://linktrack.app/@${next}`, { now })).toEqual({
      ok: true,
      address: next,
    });
    expect((await editorOf(workspaceId)).page.address).toBe(next);
    expect(await findArtistPage(before, now)).toEqual({ kind: "moved", address: next });
    expect(await changeAddress(workspaceId, "ab", { now })).toEqual({ ok: false, error: "length" });

    const other = await createPage();
    expect(await changeAddress(other.workspaceId, next, { now })).toEqual({
      ok: false,
      error: "taken",
    });
  });

  it("of one's own choice comes with Pro, and stays when Pro ends", async () => {
    const plans = { now, plansOn: true };
    const { workspaceId } = await createPage();
    const made = (await editorOf(workspaceId)).page.address;
    expect(made).toMatch(/-\d{4}$/);
    expect(await mayChooseAddress(workspaceId, plans)).toBe(false);
    expect(await changeAddress(workspaceId, fresh(), plans)).toEqual({
      ok: false,
      error: "planNeeded",
    });
    expect((await editorOf(workspaceId)).page.address).toBe(made);

    await grantPlan({ workspaceId, plan: "pro", endsAt: null, note: "test", grantedBy: null });
    const chosen = fresh();
    expect(await mayChooseAddress(workspaceId, plans)).toBe(true);
    expect(await changeAddress(workspaceId, chosen, plans)).toEqual({ ok: true, address: chosen });
    await turnPage(workspaceId, true, { emailVerified: true });

    await revokeGrant(workspaceId);
    expect(await findArtistPage(chosen, now)).toMatchObject({ kind: "page" });
    for (const other of [fresh(), made]) {
      expect(await changeAddress(workspaceId, other, plans)).toEqual({
        ok: false,
        error: "planNeeded",
      });
    }
    expect((await editorOf(workspaceId)).page.address).toBe(chosen);
  });
});
