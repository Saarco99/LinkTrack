/*
 * The sound of the feed (ADR-0008, sections 1 and 2). Two players take turns:
 * one is heard while the other has the next sound ready, so a swipe or a press
 * on "Full track" is heard at once. Without React, so that it can be tested.
 */

export interface FeedSoundTrack {
  entryId: string;
  /** Its short: `version` names the small file, or null while there is none. */
  clip: { startSeconds: number; seconds: number; version: string | null };
}

export interface FeedSoundState {
  /** The track whose sound is in front, playing or not. */
  entryId: string | null;
  /** The whole track instead of its short. */
  full: boolean;
  playing: boolean;
  /** Asked for, and the browser is still loading it. */
  waiting: boolean;
  /** Somebody pressed Play once. Until then no browser lets a page make a sound. */
  started: boolean;
  failed: boolean;
}

/** Positions are seconds in the whole track, whichever file they come from. */
export interface FeedSoundEvents {
  onPlay?(entryId: string, seconds: number): void;
  /** `full`: heard from the whole track, and not from its short. */
  onProgress?(entryId: string, seconds: number, full: boolean): void;
  onSeek?(entryId: string, seconds: number): void;
  onPause?(entryId: string): void;
  /** The short was heard to its end and begins again. */
  onLap?(entryId: string): void;
  /** The whole track is over. */
  onEnd?(entryId: string): void;
  /** The whole track was asked for, and did not come. */
  onRefused?(entryId: string): void;
}

/** One of the two players, and what is in it. */
interface Deck {
  audio: HTMLAudioElement;
  track: FeedSoundTrack | null;
  full: boolean;
  /** Where the file begins in the track. */
  offset: number;
  /** A place asked for before the file was known, in seconds of the file. */
  pending: number | null;
  last: number;
  /** The track it was last said to play, until it is said to pause. */
  heard: string | null;
}

const HAVE_METADATA = 1;
const HAVE_FUTURE_DATA = 3;
/** A jump back of this much can only be the short beginning again. */
const LAP_SECONDS = 1;
/** Closer than this, two players sound as one. */
const IN_STEP_SECONDS = 0.08;

const addressOf = (track: FeedSoundTrack, full: boolean) => {
  const whole = `/pool/tracks/${track.entryId}/audio`;
  const { version } = track.clip;
  return full || version === null ? whole : `${whole}?clip=${version}`;
};

export class FeedSound {
  readonly #events: FeedSoundEvents;
  readonly #listeners = new Set<() => void>();
  #front: Deck;
  #back: Deck;
  /** What is made ready once the present sound runs. */
  #next: FeedSoundTrack | null = null;
  /** The sound in `#back` that takes over as soon as it can play. */
  #takingOver: "in-step" | "from-start" | null = null;
  /** Silent only because somebody is swiping: the same track goes on if they stay at it. */
  #swiping = false;
  /** Where each track was left. */
  readonly #left = new Map<string, { seconds: number; full: boolean }>();
  /** A short whose file did not play, so the whole track's file stands in for it. */
  readonly #withoutClip = new Set<string>();
  #state: FeedSoundState = {
    entryId: null,
    full: false,
    playing: false,
    waiting: false,
    started: false,
    failed: false,
  };

  constructor(players: readonly [HTMLAudioElement, HTMLAudioElement], events: FeedSoundEvents) {
    this.#events = events;
    const deck = (audio: HTMLAudioElement): Deck => {
      const made = {
        audio,
        track: null,
        full: false,
        offset: 0,
        pending: null,
        last: 0,
        heard: null,
      };
      this.#listen(made);
      return made;
    };
    this.#front = deck(players[0]);
    this.#back = deck(players[1]);
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };
  readonly state = (): FeedSoundState => this.#state;

  /** Where a track is, or would go on, in seconds of the whole track. */
  positionOf(track: FeedSoundTrack): number {
    if (this.#front.track?.entryId === track.entryId) return this.#at(this.#front);
    return this.#left.get(track.entryId)?.seconds ?? track.clip.startSeconds;
  }
  isFull(track: FeedSoundTrack): boolean {
    if (this.#state.entryId === track.entryId) return this.#state.full;
    return this.#left.get(track.entryId)?.full ?? false;
  }

  /**
   * The feed stands still at this track, with `next` after it. What played
   * before stops at once; after the first press, the new one starts by itself.
   */
  select(track: FeedSoundTrack | null, next: FeedSoundTrack | null): void {
    this.#next = next;
    const swiped = this.#swiping;
    this.#swiping = false;
    if (track !== null && this.#state.entryId === track.entryId) {
      if (swiped) this.play();
      return;
    }
    if (track === null) {
      this.#rest();
      return this.#set({ entryId: null, playing: false, waiting: false });
    }
    if (this.#front.track?.entryId === track.entryId) {
      // Back from the end of the feed, and its sound is still here.
      this.#set({ entryId: track.entryId });
      if (this.#state.started) this.play();
      return;
    }
    this.#leave();
    const kept = this.#left.get(track.entryId);
    const full = kept?.full ?? false;
    const ready = this.#back.track?.entryId === track.entryId && this.#back.full === full;
    if (!ready || kept) this.#load(this.#back, track, full, this.positionOf(track));
    this.#swap();
    this.#set({ entryId: track.entryId, full, playing: false, waiting: false, failed: false });
    if (this.#state.started) this.play();
  }

  play(): void {
    const { track, audio } = this.#front;
    // Without a track on the screen, the player still holds the one before.
    if (track === null || this.#state.entryId === null) return;
    if (this.#state.playing && !audio.paused) return;
    const first = !this.#state.started;
    this.#set({ started: true, waiting: true, failed: false });
    if (audio.error) this.#load(this.#front, track, this.#state.full, this.#at(this.#front), true);
    this.#start(this.#front);
    if (!first) return;
    // iPhones let an element start by itself only after a press loaded or
    // played something in it, so this press does that for the second one too.
    if (!this.#prepareNext()) this.#loadAgain(this.#back);
  }

  pause(): void {
    this.#rest();
    this.#set({ playing: false, waiting: false });
  }

  /** Somebody swipes: what they leave stops at once, before the feed stands still somewhere. */
  quiet(): void {
    if (!this.#state.playing && !this.#state.waiting) return;
    this.pause();
    this.#swiping = true;
  }

  toggle(): void {
    if (this.#state.playing || this.#state.waiting) this.pause();
    else this.play();
  }

  /** From the short on to the whole track at the same moment, or back to where the short begins. */
  hear(full: boolean): void {
    const { track } = this.#front;
    if (track === null) return;
    if (this.#state.full === full) {
      if (this.#state.playing) this.#set({ failed: false });
      return;
    }
    this.#stopTakingOver();
    this.#set({ full });
    // Asked for by mistake: what is heard is still the right one.
    if (this.#front.full === full) return;
    const { startSeconds } = track.clip;
    if (this.#addressOf(track, full) === this.#addressOf(track, !full)) {
      this.#front.full = full;
      if (!full) this.#jump(this.#front, startSeconds);
      return this.play();
    }
    this.#load(this.#back, track, full, full ? this.#at(this.#front) : startSeconds);
    if (this.#state.playing) {
      // The old one plays on until the new one is heard.
      this.#takingOver = full ? "in-step" : "from-start";
      if (this.#back.audio.readyState >= HAVE_FUTURE_DATA) this.#takeOver();
      return;
    }
    this.#hush(this.#front);
    this.#swap();
    this.play();
  }

  seek(seconds: number): void {
    const { track } = this.#front;
    if (track === null) return;
    if (this.#takingOver !== null) {
      // The place is meant for the sound that is about to be heard.
      this.#takingOver = "from-start";
      this.#jump(this.#back, seconds);
    } else this.#jump(this.#front, seconds);
    this.#events.onSeek?.(track.entryId, seconds);
    if (this.#state.started) this.play();
  }

  /** Called while a sound plays, as often as the page is drawn: a short without its own file ends here. */
  tick(): void {
    const { track, full, audio } = this.#front;
    if (track === null || audio.paused || this.#front.pending !== null) return;
    const now = this.#at(this.#front);
    const { startSeconds, seconds } = track.clip;
    if (!full && !audio.loop && now >= startSeconds + seconds) {
      this.#jump(this.#front, startSeconds);
      this.#lap(track.entryId);
    } else if (!full && now < this.#front.last - LAP_SECONDS) {
      this.#lap(track.entryId);
    }
    this.#front.last = this.#at(this.#front);
    this.#events.onProgress?.(track.entryId, this.#front.last, full);
  }

  /** The page goes: no sound stays behind, and nothing goes on loading. The feed may come back. */
  leave(): void {
    this.#leave();
    for (const deck of [this.#front, this.#back]) {
      deck.audio.removeAttribute("src");
      deck.audio.load();
      deck.track = null;
    }
    this.#set({ entryId: null, playing: false, waiting: false });
  }

  #lap(entryId: string): void {
    this.#events.onLap?.(entryId);
  }

  #addressOf(track: FeedSoundTrack, full: boolean): string {
    return addressOf(track, full || this.#withoutClip.has(track.entryId));
  }

  #at(deck: Deck): number {
    return deck.offset + (deck.pending ?? deck.audio.currentTime);
  }

  #set(change: Partial<FeedSoundState>): void {
    const changed = Object.entries(change).some(
      ([key, value]) => this.#state[key as keyof FeedSoundState] !== value,
    );
    if (!changed) return;
    this.#state = { ...this.#state, ...change };
    for (const listener of this.#listeners) listener();
  }

  /** Pauses a player, and says so at once: loading another file drops the browser's own event. */
  #hush(deck: Deck): void {
    deck.audio.pause();
    const { heard } = deck;
    deck.heard = null;
    if (heard !== null) this.#events.onPause?.(heard);
  }

  /** Silence, with everything as it was asked for: a sound about to take over is the one in front now. */
  #rest(): void {
    this.#hush(this.#front);
    if (this.#takingOver === null) return;
    if (this.#takingOver === "in-step") this.#jump(this.#back, this.#at(this.#front));
    this.#stopTakingOver();
    this.#swap();
  }

  #leave(): void {
    this.#rest();
    const { track, audio } = this.#front;
    if (track === null) return;
    // A whole track that was heard to its end begins with its short the next time.
    if (audio.ended) this.#left.delete(track.entryId);
    else this.#left.set(track.entryId, { seconds: this.#at(this.#front), full: this.#state.full });
  }

  #swap(): void {
    [this.#front, this.#back] = [this.#back, this.#front];
    this.#front.last = this.#at(this.#front);
  }

  #jump(deck: Deck, seconds: number): void {
    const place = Math.max(0, seconds - deck.offset);
    if (deck.audio.readyState >= HAVE_METADATA) {
      deck.pending = null;
      deck.audio.currentTime = place;
    } else deck.pending = place;
    deck.last = seconds;
  }

  #load(deck: Deck, track: FeedSoundTrack, full: boolean, at: number, again = false): void {
    const src = this.#addressOf(track, full);
    const own = src.includes("?clip=");
    const { startSeconds, seconds } = track.clip;
    deck.track = track;
    deck.full = full;
    deck.offset = own ? startSeconds : 0;
    deck.audio.loop = own;
    if (again || deck.audio.getAttribute("src") !== src) {
      deck.audio.preload = "auto";
      deck.audio.src = src;
      deck.audio.load();
    }
    // A place past its end, such as one kept from the whole track, begins the short.
    const inside = full || (at >= startSeconds && at < startSeconds + seconds);
    this.#jump(deck, inside ? at : startSeconds);
  }

  #start(deck: Deck): void {
    deck.audio.play().catch((error: unknown) => {
      const name = error instanceof DOMException ? error.name : "";
      // Another sound took its place, or a pause came first.
      if (name === "AbortError" || deck !== this.#front) return;
      if (name === "NotAllowedError") {
        // The browser wants a press for this one too.
        this.#set({ started: false, playing: false, waiting: false });
      }
      // Everything else arrives as an "error" event as well.
    });
  }

  /** True when it loaded something. */
  #prepareNext(): boolean {
    const next = this.#next;
    if (next === null || this.#takingOver !== null) return false;
    if (this.#back.track?.entryId === next.entryId || this.#state.entryId === next.entryId) {
      return false;
    }
    const full = this.#left.get(next.entryId)?.full ?? false;
    this.#load(this.#back, next, full, this.positionOf(next));
    return true;
  }

  #loadAgain(deck: Deck): void {
    const at = this.#at(deck);
    deck.audio.load();
    if (deck.track !== null) this.#jump(deck, at);
  }

  #stopTakingOver(): void {
    if (this.#takingOver === null) return;
    this.#takingOver = null;
    this.#back.audio.pause();
  }

  #takeOver(): void {
    const how = this.#takingOver;
    if (how === null) return;
    const now = this.#at(this.#front);
    if (how === "in-step" && Math.abs(this.#at(this.#back) - now) > IN_STEP_SECONDS) {
      this.#jump(this.#back, now);
    }
    this.#start(this.#back);
  }

  #listen(deck: Deck): void {
    const { audio } = deck;
    const on = (event: string, heard: () => void) => audio.addEventListener(event, heard);
    on("loadedmetadata", () => {
      if (deck.pending === null) return;
      audio.currentTime = deck.pending;
      deck.pending = null;
    });
    on("canplay", () => {
      if (deck === this.#back && audio.paused) this.#takeOver();
    });
    on("playing", () => {
      if (deck === this.#back) {
        if (this.#takingOver === null) return audio.pause();
        this.#takingOver = null;
        // The same track goes on, so nobody hears of a pause.
        this.#front.heard = null;
        this.#front.audio.pause();
        this.#swap();
      }
      const { track } = this.#front;
      deck.heard = track?.entryId ?? null;
      this.#set({ playing: true, waiting: false, failed: false });
      if (track) this.#events.onPlay?.(track.entryId, this.#at(this.#front));
      this.#prepareNext();
    });
    on("waiting", () => {
      if (deck === this.#front && !audio.paused) this.#set({ waiting: true });
    });
    // From outside, such as a phone call or another app: `#hush` has said it otherwise.
    on("pause", () => {
      if (deck.heard === null) return;
      this.#hush(deck);
      if (deck === this.#front) this.#set({ playing: false, waiting: false });
    });
    // Goes on while the phone is locked, where nothing is drawn.
    on("timeupdate", () => {
      if (deck === this.#front) this.tick();
    });
    on("ended", () => {
      const { track } = deck;
      if (deck !== this.#front || track === null) return;
      if (!deck.full) {
        // The file ended a moment before the short did.
        this.#jump(deck, track.clip.startSeconds);
        this.#lap(track.entryId);
        return this.#start(deck);
      }
      this.#set({ playing: false, waiting: false });
      this.#events.onEnd?.(track.entryId);
    });
    on("error", () => this.#onError(deck));
  }

  #onError(deck: Deck): void {
    const { track, audio } = deck;
    if (track === null || !audio.getAttribute("src")) return;
    if (!deck.full && !this.#withoutClip.has(track.entryId) && track.clip.version !== null) {
      // The artist moved the short, or its file is not there yet.
      this.#withoutClip.add(track.entryId);
      this.#load(deck, track, false, this.#at(deck));
      if (deck === this.#front && (this.#state.playing || this.#state.waiting)) this.#start(deck);
      return;
    }
    const { entryId } = track;
    if (deck === this.#front) {
      // The next press tries the short's own file again.
      if (!deck.full) this.#withoutClip.delete(entryId);
      this.#set({ playing: false, waiting: false, failed: true });
      if (deck.full) this.#events.onRefused?.(entryId);
      return;
    }
    const gaveUp = this.#takingOver !== null;
    this.#takingOver = null;
    deck.track = null;
    if (!gaveUp) return;
    // The short plays on; only the whole track cannot be heard.
    this.#set({ full: this.#front.full, failed: true });
    if (deck.full) this.#events.onRefused?.(entryId);
  }
}
