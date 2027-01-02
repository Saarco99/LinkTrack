import { describe, expect, it } from "vitest";
import {
  CHATS_A_DAY,
  isUnread,
  linkParts,
  mergeMessages,
  namesTheProfile,
  withNewest,
  type Side,
  whyNotStart,
  whyNotWrite,
  type WriteFacts,
} from "./pool-chat";

const fine: WriteFacts = {
  side: "listener",
  poolOpen: true,
  shutOut: false,
  otherShutOut: false,
  blockedBy: { artist: false, listener: false },
  newest: [],
};
const wrote = (...newest: Side[]) => ({ ...fine, newest });

describe("who may write in a chat", () => {
  it("both sides, while nothing is in the way", () => {
    expect(whyNotWrite(fine)).toBeNull();
    expect(whyNotWrite({ ...fine, side: "artist" })).toBeNull();
  });

  it("three messages in a row, and more after an answer", () => {
    expect(whyNotWrite(wrote("listener", "listener"))).toBeNull();
    expect(whyNotWrite(wrote("listener", "listener", "listener"))).toBe("wait");
    expect(whyNotWrite(wrote("listener", "listener", "listener", "artist"))).toBe("wait");
    expect(whyNotWrite(wrote("artist", "listener", "listener", "listener"))).toBeNull();
    // The same for the artist, who may answer all three.
    const artist = { side: "artist" } as const;
    expect(whyNotWrite({ ...wrote("listener", "listener", "listener"), ...artist })).toBeNull();
    expect(whyNotWrite({ ...wrote("artist", "artist", "artist"), ...artist })).toBe("wait");
  });

  it("nobody after a block, and only whoever blocked reads about it", () => {
    const blocked = { ...fine, blockedBy: { artist: true, listener: false } };
    expect(whyNotWrite({ ...blocked, side: "artist" })).toBe("you_blocked");
    expect(whyNotWrite(blocked)).toBe("over");
    const both = { ...fine, blockedBy: { artist: true, listener: true } };
    expect(whyNotWrite(both)).toBe("you_blocked");
  });

  it("nobody whom an admin shut out, and nobody to them", () => {
    expect(whyNotWrite({ ...fine, shutOut: true })).toBe("shut_out");
    // The same words as after a block: the decision is not for the other side.
    expect(whyNotWrite({ ...fine, otherShutOut: true })).toBe("over");
    expect(whyNotWrite({ ...fine, poolOpen: false })).toBe("closed");
  });
});

describe("a new chat", () => {
  it("starts from a track that takes messages, a number of times a day", () => {
    expect(whyNotStart({ takesMessages: true, startedToday: CHATS_A_DAY - 1 })).toBeNull();
    expect(whyNotStart({ takesMessages: true, startedToday: CHATS_A_DAY })).toBe("too_many_chats");
    expect(whyNotStart({ takesMessages: false, startedToday: 0 })).toBe("messages_off");
  });
});

describe("a track that leads to a chat with the name of the profile", () => {
  it("has that name, or none of its own", () => {
    for (const [onTrack, profile] of [
      [null, "Nova Lights"],
      [" ", "Nova Lights"],
      [null, null],
      ["Nova Lights", "Nova Lights"],
      ["NOVA  LIGHTS", "Nova Lights"],
      ["Nova Lights & Kyo", "Nova Lights"],
      ["Kyo (feat. Nova Lights)", "Nova Lights"],
      ["Kyo x Nova Lights", "Nova Lights"],
      ["Juno, Kyo, and Nova Lights", "Nova Lights"],
      ["Salt & Nova", "Salt & Nova"],
      ["△", "△"],
      ["נועה & אורי", "נועה"],
    ] as const) {
      expect([onTrack, profile, namesTheProfile(onTrack, profile)]).toEqual([
        onTrack,
        profile,
        true,
      ]);
    }
  });

  it("is not one under another name, also when it looks a little like it", () => {
    for (const [onTrack, profile] of [
      ["Kyo", "Nova Lights"],
      ["Nova", "Nova Lights"],
      ["Supernova Lights", "Nova Lights"],
      ["Lights Nova", "Nova Lights"],
      ["Novalights", "Nova Lights"],
      // The whole name as a part of a longer one.
      ["Nova Dark", "Nova"],
      ["DJ Nova", "Nova"],
      ["X Nova", "Nova"],
      ["Malcolm X", "Malcolm"],
      ["Kyo (Nova Remix)", "Nova"],
      // The same letters with other vowel signs, and the same words with another sign.
      ["रीमा", "राम"],
      ["Nova △", "Nova"],
      ["Kyo", null],
      ["Kyo", ""],
      ["Kyo", "!!!"],
    ] as const) {
      expect([onTrack, profile, namesTheProfile(onTrack, profile)]).toEqual([
        onTrack,
        profile,
        false,
      ]);
    }
  });
});

describe("what is new", () => {
  const at = (minute: number) => new Date(Date.UTC(2026, 11, 31, 12, minute));
  const artist = { side: "artist", readAt: at(10), blocked: false } as const;
  const message = { from: "listener", at: at(11), removed: false } as const;

  it("is what the other side wrote after the last look", () => {
    expect(isUnread(message, artist)).toBe(true);
    expect(isUnread(message, { ...artist, readAt: null })).toBe(true);
    expect(isUnread({ ...message, at: at(10) }, artist)).toBe(false);
    expect(isUnread(message, { ...artist, side: "listener" })).toBe(false);
  });

  it("is nothing an admin deleted, and nothing in a blocked chat", () => {
    expect(isUnread({ ...message, removed: true }, artist)).toBe(false);
    expect(isUnread(message, { ...artist, blocked: true })).toBe(false);
  });
});

describe("links in a message", () => {
  const SITE = "https://linktrack.example";
  const linked = (text: string) =>
    linkParts(text, SITE).flatMap((part) => (part.href ? [part.href] : []));

  it("can be pressed when they lead to this site", () => {
    expect(linkParts(`Hear ${SITE}/pool?track=1. Bye`, SITE)).toEqual([
      { text: "Hear " },
      { text: `${SITE}/pool?track=1`, href: `${SITE}/pool?track=1` },
      { text: ". Bye" },
    ]);
    expect(linked(`(${SITE}/l/abc)`)).toEqual([`${SITE}/l/abc`]);
    expect(linked(`${SITE}\n${SITE}/a`)).toEqual([`${SITE}/`, `${SITE}/a`]);
  });

  it("stay plain text when they lead anywhere else", () => {
    for (const other of [
      "https://example.com/x",
      `${SITE}.evil.example/x`,
      `${SITE}@evil.example/x`,
      `${SITE}:8443/x`,
      "http://linktrack.example/x",
      "javascript:alert(1)",
      "linktrack.example/pool",
      `https://evil.example/?next=${SITE}/x`,
    ]) {
      expect(linked(other), other).toEqual([]);
      expect(
        linkParts(other, SITE)
          .map((part) => part.text)
          .join(""),
      ).toBe(other);
    }
  });
});

describe("messages that come in while a chat is open", () => {
  const message = (id: string, second: number, body: string | null = id) => ({
    id,
    at: new Date(Date.UTC(2026, 11, 31, 12, 0, second)).toISOString(),
    body,
  });

  it("join the ones on the page once, in their order", () => {
    const known = [message("a", 1), message("b", 2)];
    const all = mergeMessages(known, [message("b", 2), message("c", 3)]);
    expect(all.map(({ id }) => id)).toEqual(["a", "b", "c"]);
    expect(mergeMessages(all, [message("0", 0)]).map(({ id }) => id)).toEqual(["0", "a", "b", "c"]);
  });

  it("replace what an admin deleted since", () => {
    const all = mergeMessages([message("a", 1), message("b", 2)], [message("a", 1, null)]);
    expect(all.map(({ body }) => body)).toEqual([null, "b"]);
  });

  it("keep what was read further back, and leave no gap after a long time away", () => {
    const shown = (stretch: ReturnType<typeof withNewest>) => [
      stretch.messages.map(({ id }) => id).join(""),
      stretch.hasOlder,
    ];
    const known = { messages: [message("a", 1), message("b", 2)], hasOlder: false };
    const newest = (messages: ReturnType<typeof message>[]) => ({ messages, hasOlder: true });
    expect(shown(withNewest(null, newest([message("b", 2)])))).toEqual(["b", true]);
    expect(shown(withNewest(known, newest([message("b", 2), message("c", 3)])))).toEqual([
      "abc",
      false,
    ]);
    expect(shown(withNewest(known, newest([message("x", 8), message("y", 9)])))).toEqual([
      "xy",
      true,
    ]);
  });
});
