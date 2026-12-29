import { describe, expect, it } from "vitest";
import {
  addressesByLink,
  addressesForCatalog,
  contactSuppressionIdentifiers,
  deliveredIdentifier,
  deliveredIdentifiers,
  suppressionIndexInput,
  uniqueIdentifiers,
} from "./suppression";

const workspaceId = "6f1c1c1e-0000-4000-8000-000000000001";

describe("suppressionIndexInput", () => {
  it("separates workspace, channel and value so they cannot run together", () => {
    expect(suppressionIndexInput({ workspaceId, channel: "email", value: "dj@example.com" })).toBe(
      `${workspaceId}\u001femail\u001fdj@example.com`,
    );
  });

  it("differs per workspace and per channel", () => {
    const base = { workspaceId, channel: "email" as const, value: "dj@example.com" };
    const inputs = new Set([
      suppressionIndexInput(base),
      suppressionIndexInput({ ...base, workspaceId: "6f1c1c1e-0000-4000-8000-000000000002" }),
      suppressionIndexInput({ ...base, channel: "soundcloud" }),
    ]);
    expect(inputs.size).toBe(3);
  });
});

describe("contactSuppressionIdentifiers", () => {
  it("lists every identifier the contact has, on its own channel", () => {
    expect(
      contactSuppressionIdentifiers({
        emailNormalized: "dj.nova@example.com",
        soundcloudUrlNormalized: "https://soundcloud.com/dj-nova",
        trackstackInboxUrl: "https://tstack.link/djnova",
        instagramHandle: "dj.nova",
        whatsappNumber: "+447700900123",
      }),
    ).toEqual([
      { channel: "email", value: "dj.nova@example.com" },
      { channel: "soundcloud", value: "https://soundcloud.com/dj-nova" },
      { channel: "trackstack", value: "https://tstack.link/djnova" },
      { channel: "instagram", value: "dj.nova" },
      { channel: "whatsapp", value: "+447700900123" },
    ]);
  });

  it("skips identifiers the contact does not have", () => {
    expect(
      contactSuppressionIdentifiers({
        emailNormalized: null,
        soundcloudUrlNormalized: "https://soundcloud.com/dj-nova",
        trackstackInboxUrl: null,
        instagramHandle: "",
        whatsappNumber: null,
      }),
    ).toEqual([{ channel: "soundcloud", value: "https://soundcloud.com/dj-nova" }]);
  });
});

describe("deliveredIdentifiers", () => {
  const written = "https://soundcloud.com/old-name";

  it("takes the address written on an email", () => {
    expect(
      deliveredIdentifiers("email", { toAddress: "avery@example.com", openedAddresses: null }),
    ).toEqual([{ channel: "email", value: "avery@example.com" }]);
    expect(deliveredIdentifiers("email", { toAddress: null, openedAddresses: null })).toEqual([]);
  });

  it("adds an address that an earlier try of an email may have reached", () => {
    expect(
      deliveredIdentifiers("email", {
        toAddress: "avery@example.com",
        openedAddresses: ["avrey@example.com"],
      }),
    ).toEqual([
      { channel: "email", value: "avery@example.com" },
      { channel: "email", value: "avrey@example.com" },
    ]);
  });

  it("takes only the opened profiles of an assisted message", () => {
    expect(
      deliveredIdentifiers("soundcloud", {
        toAddress: written,
        openedAddresses: ["https://soundcloud.com/Avery/tracks"],
      }),
    ).toEqual([{ channel: "soundcloud", value: "https://soundcloud.com/avery" }]);
    expect(
      deliveredIdentifiers("soundcloud", { toAddress: written, openedAddresses: null }),
    ).toEqual([]);
  });
});

describe("deliveredIdentifier", () => {
  it("normalizes the address a message went to, the way contacts are stored", () => {
    expect(deliveredIdentifier("email", "Avery Example <Avery@Example.com>")).toEqual({
      channel: "email",
      value: "avery@example.com",
    });
    expect(deliveredIdentifier("soundcloud", "https://m.soundcloud.com/DJ-Nova/tracks")).toEqual({
      channel: "soundcloud",
      value: "https://soundcloud.com/dj-nova",
    });
    expect(deliveredIdentifier("trackstack", "https://djnova.tstack.link")).toEqual({
      channel: "trackstack",
      value: "https://tstack.link/djnova",
    });
    expect(deliveredIdentifier("instagram", "https://www.instagram.com/DJ.Nova/")).toEqual({
      channel: "instagram",
      value: "dj.nova",
    });
    expect(deliveredIdentifier("whatsapp", "+447700900123")).toEqual({
      channel: "whatsapp",
      value: "+447700900123",
    });
  });

  it("returns null for an address that cannot be delivered to", () => {
    expect(deliveredIdentifier("email", "not an address")).toBeNull();
    expect(deliveredIdentifier("soundcloud", "https://example.com/dj-nova")).toBeNull();
    expect(deliveredIdentifier("instagram", "https://example.com/dj.nova")).toBeNull();
    expect(deliveredIdentifier("whatsapp", "07700 900123")).toBeNull();
  });
});

describe("uniqueIdentifiers", () => {
  it("keeps one of each channel and value", () => {
    expect(
      uniqueIdentifiers([
        { channel: "email", value: "dj@example.com" },
        { channel: "email", value: "dj@example.com" },
        { channel: "instagram", value: "dj@example.com" },
      ]),
    ).toEqual([
      { channel: "email", value: "dj@example.com" },
      { channel: "instagram", value: "dj@example.com" },
    ]);
  });
});

describe("addressesByLink", () => {
  const email = { channel: "email", value: "dj@example.com" } as const;
  const former = { channel: "email", value: "former@example.com" } as const;
  const profile = { channel: "soundcloud", value: "https://soundcloud.com/dj-nova" } as const;
  const handle = { channel: "instagram", value: "dj.nova" } as const;

  it("gives each link its own addresses and the contact's delivered ones", () => {
    expect(
      addressesByLink(
        [
          { listenLinkId: "a", identifier: email },
          { listenLinkId: "b", identifier: profile },
          { listenLinkId: "c", identifier: former },
        ],
        [email, profile, handle],
      ),
    ).toEqual([
      { listenLinkId: "a", identifier: email },
      { listenLinkId: "a", identifier: profile },
      { listenLinkId: "b", identifier: profile },
      { listenLinkId: "b", identifier: email },
      { listenLinkId: "c", identifier: former },
      { listenLinkId: "c", identifier: email },
      { listenLinkId: "c", identifier: profile },
    ]);
  });

  it("gives nothing when nothing was delivered", () => {
    expect(addressesByLink([], [email])).toEqual([]);
  });
});

describe("addressesForCatalog", () => {
  const current = { channel: "email", value: "dj@example.com" } as const;
  const former = { channel: "email", value: "former@example.com" } as const;
  const delivered = [
    { listenLinkId: "a", identifier: former },
    { listenLinkId: "b", identifier: current },
    { listenLinkId: "c", identifier: current },
  ];

  it("gives each catalog link every delivered address once", () => {
    expect(addressesForCatalog(delivered, ["old", "new"])).toEqual([
      { catalogTokenHash: "old", identifier: former },
      { catalogTokenHash: "old", identifier: current },
      { catalogTokenHash: "new", identifier: former },
      { catalogTokenHash: "new", identifier: current },
    ]);
  });

  it("gives nothing when nobody has a catalog address", () => {
    expect(addressesForCatalog(delivered, [])).toEqual([]);
  });
});
