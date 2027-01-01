import { beforeEach, describe, expect, it } from "vitest";
import { FeedSound, type FeedSoundTrack } from "./feed-sound";

const settle = () => new Promise((done) => setTimeout(done, 0));

/** What the engine uses of an audio element, with its events in the order a browser gives them. */
class FakeAudio extends EventTarget {
  paused = true;
  ended = false;
  loop = false;
  preload = "";
  readyState = 0;
  error: object | null = null;
  loads = 0;
  plays = 0;
  duration = Number.NaN;
  /** The name of the error `play()` is refused with. */
  refuse: string | null = null;
  #src: string | null = null;
  #time = 0;

  get src(): string {
    return this.#src ?? "";
  }
  set src(value: string) {
    this.#src = value;
  }
  get currentTime(): number {
    return this.#time;
  }
  set currentTime(value: number) {
    this.#time = value;
    this.ended = false;
  }
  getAttribute(): string | null {
    return this.#src;
  }
  removeAttribute(): void {
    this.#src = null;
  }
  load(): void {
    this.loads += 1;
    this.paused = true;
    this.ended = false;
    this.error = null;
    this.readyState = 0;
    this.#time = 0;
  }
  play(): Promise<void> {
    this.plays += 1;
    if (this.refuse !== null) return Promise.reject(new DOMException("no", this.refuse));
    // As a browser does it: at its very end, a sound begins again.
    if (!this.loop && this.#time >= this.duration) this.#time = 0;
    if (this.paused) {
      this.paused = false;
      if (this.readyState >= 3) this.#later("playing");
    }
    return Promise.resolve();
  }
  pause(): void {
    if (this.paused) return;
    this.paused = true;
    this.#later("pause");
  }

  #later(event: string): void {
    void Promise.resolve().then(() => this.dispatchEvent(new Event(event)));
  }
  /** Enough of the file has arrived. */
  async arrive(): Promise<void> {
    this.readyState = 4;
    this.dispatchEvent(new Event("loadedmetadata"));
    this.dispatchEvent(new Event("canplay"));
    if (!this.paused) this.#later("playing");
    await settle();
  }
  playTo(seconds: number): void {
    this.#time = seconds;
    this.dispatchEvent(new Event("timeupdate"));
  }
  async end(seconds: number): Promise<void> {
    this.#time = seconds;
    this.ended = true;
    this.pause();
    await settle();
    this.dispatchEvent(new Event("ended"));
    await settle();
  }
  async fail(): Promise<void> {
    this.error = {};
    this.dispatchEvent(new Event("error"));
    await settle();
  }
}

const track = (entryId: string, version = `${entryId}-v1`): FeedSoundTrack => ({
  entryId,
  clip: { startSeconds: 60, seconds: 45, version, cut: "cut-60" },
  fullVersion: "f1",
});
const ONE = track("one");
const TWO = track("two");
/** Its short has no file yet. */
const BARE = track("bare", "cut-60");
const clip = (entryId: string, version: string) => `/pool/tracks/${entryId}/audio?clip=${version}`;
const short = (entryId: string) => clip(entryId, `${entryId}-v1`);
const cut = (entryId: string) => clip(entryId, "cut-60");
const whole = (entryId: string, version = "f1") => `/pool/tracks/${entryId}/audio?full=${version}`;

let players: [FakeAudio, FakeAudio];
let heard: string[];
let sound: FeedSound;
const holding = (src: string) => {
  const found = players.find((player) => player.src === src);
  if (!found) throw new Error(`Nothing loaded ${src}`);
  return found;
};
const isSilence = ({ src }: FakeAudio) => src.startsWith("data:");
const audible = () =>
  players.filter((player) => !player.paused && !isSilence(player)).map((player) => player.src);

beforeEach(() => {
  players = [new FakeAudio(), new FakeAudio()];
  heard = [];
  const say = (what: string) => (entryId: string, seconds?: number) => {
    heard.push([what, entryId, ...(seconds === undefined ? [] : [Math.round(seconds)])].join(" "));
  };
  sound = new FeedSound(players as unknown as [HTMLAudioElement, HTMLAudioElement], {
    onPlay: say("play"),
    onSeek: say("seek"),
    onPause: say("pause"),
    onLap: say("lap"),
    onEnd: say("end"),
    onRefused: say("refused"),
    onStale: say("stale"),
  });
});

async function playing(first: FeedSoundTrack, next: FeedSoundTrack | null): Promise<FakeAudio> {
  sound.select(first, next);
  sound.play();
  const player = holding(clip(first.entryId, first.clip.version));
  await player.arrive();
  return player;
}

describe("the first press", () => {
  it("makes no sound before it, and plays the short after it", async () => {
    sound.select(ONE, TWO);
    expect(audible()).toEqual([]);
    expect(sound.state()).toMatchObject({ entryId: "one", started: false, playing: false });

    sound.play();
    expect(sound.state()).toMatchObject({ started: true, waiting: true, playing: false });
    await holding(short("one")).arrive();
    expect(sound.state()).toMatchObject({ waiting: false, playing: true, full: false });
    expect(heard).toEqual(["play one 60"]);
    expect(holding(short("one")).loop).toBe(true);
  });

  it("starts both players, and loads the next short only when the first one is heard", async () => {
    sound.select(ONE, TWO);
    sound.play();
    expect(players.every((player) => player.plays > 0)).toBe(true);
    // Something tiny in the code itself, so that nothing shares the line with the first sound.
    expect(players.filter(isSilence)).toHaveLength(1);
    expect(holding(short("one")).paused).toBe(false);
    await settle();
    expect(players.map(({ src }) => src)).not.toContain(short("two"));

    await holding(short("one")).arrive();
    expect(holding(short("two")).loads).toBeGreaterThan(0);
    expect(audible()).toEqual([short("one")]);
    expect(heard).toEqual(["play one 60"]);
  });

  it("starts both players when nothing follows", () => {
    sound.select(ONE, null);
    sound.play();
    expect(players.every((player) => player.plays > 0)).toBe(true);
  });

  it("says nothing of the tiny sound, also when the browser refuses it", async () => {
    sound.select(ONE, null);
    sound.play();
    const tiny = players.find(isSilence)!;
    await tiny.arrive();
    expect(tiny.paused).toBe(true);
    await tiny.end(0);
    await tiny.fail();
    expect(heard).toEqual([]);
    expect(sound.state()).toMatchObject({ entryId: "one", waiting: true, failed: false });
  });

  it("keeps the place of a track that the second player had before the press", async () => {
    sound.select(ONE, TWO);
    await holding(short("one")).arrive();
    sound.seek(67);
    sound.pause();
    sound.select(TWO, ONE);
    sound.play();
    await holding(short("two")).arrive();
    await holding(short("one")).arrive();
    expect(holding(short("one")).currentTime).toBe(7);
    expect(audible()).toEqual([short("two")]);
  });

  it("asks for a press again when the browser refuses", async () => {
    sound.select(ONE, TWO);
    for (const player of players) player.refuse = "NotAllowedError";
    sound.play();
    await settle();
    expect(sound.state()).toMatchObject({ started: false, waiting: false, playing: false });
  });

  it("does not wait for a sound that already plays", async () => {
    await playing(ONE, TWO);
    sound.play();
    expect(sound.state()).toMatchObject({ waiting: false, playing: true });
  });
});

describe("moving on", () => {
  it("plays nothing where no track is on the screen", async () => {
    await playing(ONE, null);
    sound.select(null, null);
    sound.toggle();
    await settle();
    expect(audible()).toEqual([]);
    expect(sound.state()).toMatchObject({ playing: false, waiting: false });

    // Back at the track, the feed goes on as before.
    sound.select(ONE, null);
    expect(audible()).toEqual([short("one")]);
  });

  it("says which of the two is heard, also while the full track is still loading", async () => {
    const parts: string[] = [];
    players = [new FakeAudio(), new FakeAudio()];
    sound = new FeedSound(players as unknown as [HTMLAudioElement, HTMLAudioElement], {
      onProgress: (_, seconds, full) => parts.push(`${full ? "full" : "short"} ${seconds}`),
    });
    const player = await playing(ONE, null);
    player.playTo(2);
    sound.hear(true);
    player.playTo(3);
    await holding(whole("one")).arrive();
    holding(whole("one")).playTo(64);
    expect(parts).toEqual(["short 62", "short 63", "full 64"]);
  });

  it("plays the next track from the other player, which has it ready", async () => {
    await playing(ONE, TWO);
    const next = holding(short("two"));
    await next.arrive();
    expect(next.paused).toBe(true);
    const { loads } = next;

    sound.select(TWO, null);
    expect(audible()).toEqual([short("two")]);
    expect(next.loads).toBe(loads);
    await settle();
    expect(heard).toEqual(["play one 60", "pause one", "play two 60"]);
    expect(sound.state()).toMatchObject({ entryId: "two", playing: true });
  });

  it("goes on where a track was left", async () => {
    const player = await playing(ONE, TWO);
    player.playTo(12);
    sound.select(TWO, ONE);
    expect(sound.positionOf(ONE)).toBe(72);
    sound.select(ONE, TWO);
    await holding(short("one")).arrive();
    expect(holding(short("one")).currentTime).toBe(12);
  });

  it("is silent past the last track, and goes on when somebody comes back", async () => {
    await playing(ONE, null);
    sound.select(null, null);
    await settle();
    expect(audible()).toEqual([]);
    expect(sound.state()).toMatchObject({ entryId: null, playing: false });
    sound.select(ONE, null);
    await settle();
    expect(audible()).toEqual([short("one")]);
  });

  it("is silent while somebody swipes, and goes on by itself if they stay", async () => {
    const first = await playing(ONE, TWO);
    first.playTo(10);
    sound.quiet();
    await settle();
    expect(audible()).toEqual([]);
    sound.select(ONE, TWO);
    await settle();
    expect(audible()).toEqual([short("one")]);
    expect(sound.state()).toMatchObject({ entryId: "one", playing: true });
    expect(heard).toEqual(["play one 60", "pause one", "play one 70"]);
  });

  it("stays silent after a swipe that began in a pause", async () => {
    await playing(ONE, TWO);
    sound.pause();
    sound.quiet();
    sound.select(ONE, TWO);
    await settle();
    expect(audible()).toEqual([]);
  });

  it("tells of a pause from outside, such as a phone call", async () => {
    const player = await playing(ONE, TWO);
    player.pause();
    await settle();
    expect(heard.at(-1)).toBe("pause one");
    expect(sound.state().playing).toBe(false);
  });
});

describe("the short", () => {
  it("says when it begins again", async () => {
    const player = await playing(ONE, TWO);
    player.playTo(44.8);
    player.playTo(0.1);
    expect(heard.at(-1)).toBe("lap one");
    player.playTo(1);
    expect(heard.filter((line) => line === "lap one")).toHaveLength(1);
  });

  it("is the same when it has no file yet", async () => {
    const player = await playing(BARE, null);
    expect(player.loop).toBe(true);
    expect(player.currentTime).toBe(0);
    expect(sound.positionOf(BARE)).toBe(60);
    sound.hear(true);
    expect(holding(whole("bare")).loop).toBe(false);
  });

  it("is cut anew when its file is gone, and never asks for the whole track", async () => {
    sound.select(ONE, TWO);
    sound.play();
    await holding(short("one")).fail();
    const player = holding(cut("one"));
    await player.arrive();
    expect(sound.positionOf(ONE)).toBe(60);
    expect(players.map(({ src }) => src)).not.toContain(whole("one"));
    expect(player.paused).toBe(false);
    expect(sound.state()).toMatchObject({ playing: true, failed: false, full: false });
  });

  it("does not start by itself when its file fails while nobody listens", async () => {
    await playing(ONE, TWO);
    sound.pause();
    await settle();
    await holding(short("one")).fail();
    await holding(cut("one")).arrive();
    expect(audible()).toEqual([]);
  });
});

describe("a short that the artist moved while the page is open", () => {
  const MOVED = { ...ONE, clip: { ...ONE.clip, startSeconds: 100, version: "v2", cut: "cut-100" } };

  it("plays from its new place once the page asked again", async () => {
    sound.select(ONE, null);
    sound.play();
    await holding(short("one")).fail();
    await holding(cut("one")).fail();
    expect(heard).toEqual(["stale one"]);
    expect(sound.state()).toMatchObject({ playing: false, failed: true });

    sound.renew(MOVED);
    await holding(clip("one", "v2")).arrive();
    expect(sound.positionOf(ONE)).toBe(100);
    expect(sound.state()).toMatchObject({ playing: true, failed: false });
  });

  it("takes the file that was made meanwhile, also for the same part", async () => {
    sound.select(BARE, null);
    sound.play();
    await holding(cut("bare")).fail();
    sound.renew({ ...BARE, clip: { ...BARE.clip, version: "v2" } });
    await holding(clip("bare", "v2")).arrive();
    expect(sound.state()).toMatchObject({ playing: true, failed: false });
  });

  it.each(["before the first press", "after a pause", "in the middle of a swipe"])(
    "makes no sound %s",
    async (when) => {
      sound.select(ONE, TWO);
      if (when !== "before the first press") sound.play();
      await holding(short("one")).fail();
      if (when === "after a pause") sound.pause();
      await holding(cut("one")).fail();
      if (when === "in the middle of a swipe") sound.quiet();
      sound.renew(MOVED);
      await holding(clip("one", "v2")).arrive();
      expect(audible()).toEqual([]);
      // The next press has the new part.
      sound.select(ONE, TWO);
      sound.play();
      await settle();
      expect(audible()).toEqual([clip("one", "v2")]);
    },
  );

  it("stays silent when nothing is new", async () => {
    sound.select(BARE, null);
    sound.play();
    const player = holding(cut("bare"));
    await player.fail();
    const { loads } = player;
    sound.renew({ ...BARE });
    expect(player.loads).toBe(loads);
    expect(sound.state()).toMatchObject({ playing: false, failed: true });
  });

  it("leaves the full track playing, and is there with the next press on Short", async () => {
    await playing(ONE, null);
    sound.hear(true);
    await holding(whole("one")).arrive();
    sound.renew(MOVED);
    expect(audible()).toEqual([whole("one")]);
    sound.hear(false);
    await holding(clip("one", "v2")).arrive();
    expect(sound.positionOf(ONE)).toBe(100);
  });
});

describe("the whole track", () => {
  it("takes over at the same moment, and the short plays until then", async () => {
    const player = await playing(ONE, TWO);
    player.playTo(20);
    sound.hear(true);
    expect(sound.state()).toMatchObject({ full: true, playing: true });
    expect(audible()).toEqual([short("one")]);

    const full = holding(whole("one"));
    player.playTo(21);
    await full.arrive();
    expect(full.currentTime).toBe(81);
    expect(audible()).toEqual([whole("one")]);
    await settle();
    // The same track goes on: nobody paused it.
    expect(heard).not.toContain("pause one");
    expect(full.loop).toBe(false);
  });

  it("goes back to the beginning of the short", async () => {
    await playing(ONE, TWO);
    sound.hear(true);
    await holding(whole("one")).arrive();
    holding(whole("one")).playTo(150);
    sound.hear(false);
    await holding(short("one")).arrive();
    expect(holding(short("one")).currentTime).toBe(0);
    expect(audible()).toEqual([short("one")]);
    expect(sound.positionOf(ONE)).toBe(60);
  });

  it("just plays on when it was only asked for by mistake", async () => {
    const player = await playing(ONE, TWO);
    player.playTo(20);
    sound.hear(true);
    sound.hear(false);
    expect(player.currentTime).toBe(20);
    expect(sound.state()).toMatchObject({ full: false, playing: true, waiting: false });
    await holding(whole("one")).arrive();
    expect(audible()).toEqual([short("one")]);
  });

  it("starts by itself when it was asked for in a pause", async () => {
    await playing(ONE, TWO);
    sound.pause();
    await settle();
    sound.hear(true);
    await holding(whole("one")).arrive();
    expect(audible()).toEqual([whole("one")]);
  });

  it("stays the whole track after a pause while it loads", async () => {
    const player = await playing(ONE, TWO);
    player.playTo(20);
    sound.hear(true);
    sound.pause();
    await settle();
    expect(audible()).toEqual([]);
    expect(sound.state()).toMatchObject({ full: true, playing: false });
    await holding(whole("one")).arrive();
    expect(audible()).toEqual([]);
    sound.play();
    await settle();
    expect(audible()).toEqual([whole("one")]);
    expect(holding(whole("one")).currentTime).toBe(80);
  });

  it("begins where somebody pressed while it was loading", async () => {
    await playing(ONE, TWO);
    sound.hear(true);
    sound.seek(200);
    const full = holding(whole("one"));
    await full.arrive();
    expect(full.currentTime).toBe(200);
    expect(audible()).toEqual([whole("one")]);
    expect(heard).toContain("seek one 200");
  });

  it("ends when somebody pressed at its end while it was loading, and does not begin again", async () => {
    await playing(ONE, TWO);
    sound.hear(true);
    sound.seek(240);
    const full = holding(whole("one"));
    full.duration = 240;
    await full.arrive();
    expect(full.currentTime).toBeCloseTo(239.8);
    expect(audible()).toEqual([whole("one")]);
    await full.end(240);
    expect(heard.at(-1)).toBe("end one");
  });

  it.each([240, 500])("ends when somebody presses at its end (%s) while it plays", async (end) => {
    await playing(ONE, TWO);
    sound.hear(true);
    const full = holding(whole("one"));
    full.duration = 240;
    await full.arrive();
    sound.seek(end);
    expect(full.currentTime).toBeCloseTo(239.8);
  });

  it("shows a jump at once, and that it loads, while the short is still heard", async () => {
    const player = await playing(ONE, TWO);
    sound.hear(true);
    sound.seek(200);
    player.playTo(3);
    expect(sound.positionOf(ONE)).toBe(200);
    // The next step counts from there.
    sound.seek(sound.positionOf(ONE) + 5);
    expect(sound.state()).toMatchObject({ playing: true, waiting: true });
    await holding(whole("one")).arrive();
    expect(sound.positionOf(ONE)).toBe(205);
    expect(sound.state()).toMatchObject({ playing: true, waiting: false });
  });

  it.each(["a press on Short", "a full track that does not come"])(
    "forgets such a jump after %s",
    async (what) => {
      const player = await playing(ONE, TWO);
      player.playTo(3);
      sound.hear(true);
      sound.seek(200);
      if (what === "a press on Short") sound.hear(false);
      else await holding(whole("one")).fail();
      expect(sound.positionOf(ONE)).toBe(63);
      expect(sound.state()).toMatchObject({ full: false, playing: true, waiting: false });
    },
  );

  it("is loaded again by the next press after it failed", async () => {
    await playing(ONE, TWO);
    sound.hear(true);
    await holding(whole("one")).fail();
    sound.hear(true);
    await holding(whole("one")).arrive();
    expect(audible()).toEqual([whole("one")]);
    expect(sound.state()).toMatchObject({ full: true, failed: false });

    sound.hear(false);
    await holding(short("one")).fail();
    await holding(cut("one")).fail();
    expect(audible()).toEqual([whole("one")]);
    expect(heard.at(-1)).toBe("stale one");
    sound.hear(false);
    await holding(cut("one")).arrive();
    expect(audible()).toEqual([cut("one")]);
  });

  it("leaves the short playing when it cannot be loaded", async () => {
    await playing(ONE, TWO);
    sound.hear(true);
    await holding(whole("one")).fail();
    expect(audible()).toEqual([short("one")]);
    expect(sound.state()).toMatchObject({ full: false, playing: true, failed: true });
  });

  it("is over once, and begins with the short the next time", async () => {
    await playing(ONE, TWO);
    sound.hear(true);
    await holding(whole("one")).arrive();
    await holding(whole("one")).end(240);
    expect(heard.slice(-2)).toEqual(["pause one", "end one"]);
    sound.select(TWO, ONE);
    expect(sound.isFull(ONE)).toBe(false);
    expect(sound.positionOf(ONE)).toBe(60);
  });
});

it("tries again after an error", async () => {
  sound.select(BARE, null);
  sound.play();
  await holding(cut("bare")).fail();
  expect(sound.state()).toMatchObject({ failed: true, waiting: false });
  sound.play();
  await holding(cut("bare")).arrive();
  expect(sound.state()).toMatchObject({ failed: false, playing: true });
  expect(sound.positionOf(BARE)).toBe(60);
});

it("leaves no sound and no loading behind", async () => {
  await playing(ONE, TWO);
  sound.leave();
  expect(audible()).toEqual([]);
  expect(players.map((player) => player.src)).toEqual(["", ""]);
  expect(heard.at(-1)).toBe("pause one");
});

describe("coming back to the page", () => {
  it("leaves a track silent that was paused, and plays the next one", async () => {
    const player = await playing(ONE, TWO);
    player.playTo(12);
    sound.pause();
    sound.leave();
    sound.select(ONE, TWO);
    const again = holding(short("one"));
    await again.arrive();
    expect(audible()).toEqual([]);
    expect(sound.state()).toMatchObject({ entryId: "one", playing: false, waiting: false });
    expect(again.currentTime).toBe(12);

    sound.select(TWO, ONE);
    expect(audible()).toEqual([short("two")]);
  });

  it("leaves it silent after a pause from outside, such as a phone call", async () => {
    const player = await playing(ONE, TWO);
    player.pause();
    await settle();
    sound.leave();
    sound.select(ONE, TWO);
    expect(audible()).toEqual([]);
  });

  it("leaves it silent while the page is not done with its first look", async () => {
    await playing(ONE, TWO);
    sound.pause();
    sound.leave();
    // The track is there a moment before the one after it.
    sound.select(ONE, null);
    sound.select(ONE, TWO);
    expect(audible()).toEqual([]);
  });

  it.each(["in the middle of a track", "in the middle of a swipe"])(
    "plays on when it was left %s",
    async (when) => {
      await playing(ONE, TWO);
      if (when === "in the middle of a swipe") sound.quiet();
      sound.leave();
      sound.select(ONE, TWO);
      expect(audible()).toEqual([short("one")]);
    },
  );

  it("plays the next track when a pause was long ago", async () => {
    await playing(ONE, TWO);
    sound.pause();
    sound.play();
    await settle();
    sound.leave();
    sound.select(ONE, TWO);
    expect(audible()).toEqual([short("one")]);
  });
});

describe("the connection is back", () => {
  /** Without a connection, neither address of the short comes. */
  const lose = async (entryId: string) => {
    await holding(short(entryId)).fail();
    await holding(cut(entryId)).fail();
  };

  it("plays the track that was waited for", async () => {
    await playing(ONE, null);
    sound.select(TWO, null);
    await lose("two");
    expect(sound.state()).toMatchObject({ playing: false, failed: true });
    sound.online();
    await holding(short("two")).arrive();
    expect(audible()).toEqual([short("two")]);
    expect(sound.state()).toMatchObject({ playing: true, failed: false });
  });

  it("stays silent before the first press, and after a pause", async () => {
    sound.select(ONE, null);
    await lose("one");
    sound.online();
    await settle();
    expect(audible()).toEqual([]);

    sound.play();
    await lose("one");
    sound.pause();
    sound.online();
    await settle();
    expect(audible()).toEqual([]);
  });

  it("leaves alone what plays", async () => {
    const player = await playing(ONE, TWO);
    const { loads } = player;
    player.playTo(9);
    sound.online();
    expect(player.loads).toBe(loads);
    expect(audible()).toEqual([short("one")]);
  });
});

describe("a full track that is refused", () => {
  it("says so while the short plays on, and forgets it with a press on Short", async () => {
    const player = await playing(ONE, null);
    sound.hear(true);
    await holding(whole("one")).fail();
    expect(heard).toEqual(["play one 60", "refused one"]);
    expect(sound.state()).toMatchObject({ full: false, playing: true, failed: true });
    expect(player.paused).toBe(false);
    sound.hear(false);
    expect(sound.state()).toMatchObject({ playing: true, failed: false });
  });

  it("says so in the middle of it, and the short takes over when asked", async () => {
    await playing(ONE, null);
    sound.hear(true);
    await holding(whole("one")).arrive();
    await holding(whole("one")).fail();
    expect(heard.at(-1)).toBe("refused one");
    expect(sound.state()).toMatchObject({ full: true, playing: false, failed: true });
    sound.hear(false);
    await holding(short("one")).arrive();
    expect(sound.state()).toMatchObject({ full: false, playing: true, failed: false });
  });

  it("does not speak of a short that did not load", async () => {
    sound.select(BARE, null);
    sound.play();
    await holding(cut("bare")).fail();
    expect(sound.state().failed).toBe(true);
    expect(heard).toEqual(["stale bare"]);
  });

  it("tries the short's own file again after both files failed", async () => {
    sound.select(ONE, null);
    sound.play();
    await holding(short("one")).fail();
    await holding(cut("one")).fail();
    expect(sound.state()).toMatchObject({ playing: false, failed: true });
    sound.play();
    await holding(short("one")).arrive();
    expect(sound.state()).toMatchObject({ playing: true, failed: false });
  });
});

describe("a full track that has another file now", () => {
  const LIGHTER = { ...ONE, fullVersion: "f2" };

  it("goes on in it at the same moment", async () => {
    await playing(ONE, TWO);
    sound.hear(true);
    await holding(whole("one")).arrive();
    holding(whole("one")).playTo(150);
    await holding(whole("one")).fail();
    expect(heard.at(-1)).toBe("refused one");

    expect(sound.renew(LIGHTER)).toBe(true);
    const lighter = holding(whole("one", "f2"));
    await lighter.arrive();
    expect(lighter.currentTime).toBe(150);
    expect(audible()).toEqual([whole("one", "f2")]);
    expect(sound.state()).toMatchObject({ full: true, playing: true, failed: false });
  });

  it("takes over from the short that played on when the old one did not come", async () => {
    const player = await playing(ONE, TWO);
    sound.hear(true);
    await holding(whole("one")).fail();
    player.playTo(20);
    expect(sound.renew(LIGHTER)).toBe(true);
    player.playTo(21);
    await holding(whole("one", "f2")).arrive();
    expect(holding(whole("one", "f2")).currentTime).toBe(81);
    expect(audible()).toEqual([whole("one", "f2")]);
    expect(sound.state()).toMatchObject({ full: true, playing: true, failed: false });
  });

  it("is not started over somebody who paused, or went back to the short", async () => {
    for (const meanwhile of [() => sound.pause(), () => sound.hear(false)]) {
      players = [new FakeAudio(), new FakeAudio()];
      sound = new FeedSound(players as unknown as [HTMLAudioElement, HTMLAudioElement], {});
      await playing(ONE, null);
      sound.hear(true);
      await holding(whole("one")).fail();
      meanwhile();
      await settle();
      const before = audible();
      expect(sound.renew(LIGHTER)).toBe(false);
      await settle();
      expect(audible()).toEqual(before);
      // The next press on Full track has the new file.
      sound.hear(true);
      await holding(whole("one", "f2")).arrive();
      expect(audible()).toEqual([whole("one", "f2")]);
    }
  });

  it("stays silent, at its place, when somebody paused before it failed", async () => {
    await playing(ONE, null);
    sound.hear(true);
    const old = holding(whole("one"));
    await old.arrive();
    old.playTo(150);
    sound.pause();
    await settle();
    await old.fail();
    expect(sound.renew(LIGHTER)).toBe(true);
    await holding(whole("one", "f2")).arrive();
    expect(audible()).toEqual([]);
    expect(sound.state().failed).toBe(false);
    sound.play();
    await settle();
    expect(holding(whole("one", "f2")).currentTime).toBe(150);
  });

  it("is not asked for again when nothing is new: it was refused", async () => {
    await playing(ONE, null);
    sound.hear(true);
    await holding(whole("one")).fail();
    const loads = players.map((player) => player.loads);
    expect(sound.renew({ ...ONE })).toBe(false);
    // A short that moved meanwhile is no reason either, and does not stop the one that plays.
    expect(sound.renew({ ...ONE, clip: { ...ONE.clip, version: "v2" } })).toBe(false);
    expect(players.map((player) => player.loads)).toEqual(loads);
    expect(audible()).toEqual([short("one")]);
  });

  it("never disturbs a full track that plays", async () => {
    await playing(ONE, null);
    sound.hear(true);
    await holding(whole("one")).arrive();
    expect(sound.renew(LIGHTER)).toBe(false);
    expect(audible()).toEqual([whole("one")]);
  });
});
