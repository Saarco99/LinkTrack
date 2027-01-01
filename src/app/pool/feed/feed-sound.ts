/*
 * The sound of the feed (ADR-0008, sections 1 and 2). Two players take turns:
 * one is heard while the other has the next sound ready, so a swipe or a press
 * on "Full track" is heard at once. Without React, so that it can be tested.
 */

export interface FeedSoundTrack {
  entryId: string;
  /** Its short, and what `clip` is in the address of its sound: `cut` when there is no such file. */
  clip: { startSeconds: number; seconds: number; version: string; cut: string };
  /** `full` in the address of the whole track. */
  fullVersion: string;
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
  /** The whole track was asked for, and did not come: refused, or it has another file now. */
  onRefused?(entryId: string): void;
  /** Its short did not come: what the page knows of it may be old. */
  onStale?(entryId: string): void;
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

/** A player that is started at its very end begins again at 0, so nobody gets closer to it than this. */
const BEFORE_END_SECONDS = 0.2;
const place = (audio: HTMLAudioElement, seconds: number) => {
  const { duration } = audio;
  audio.currentTime = Number.isFinite(duration)
    ? Math.min(seconds, Math.max(0, duration - BEFORE_END_SECONDS))
    : seconds;
};

/**
 * A moment of silence as a WAV: 8,000 numbers a second of two bytes each. An
 * address of its own, so that playing it takes nothing from the line.
 */
const silence = (): string => {
  const [rate, bytes] = [8000, 800];
  const word = (value: number) => String.fromCharCode(value & 255, (value >> 8) & 255);
  const long = (value: number) => word(value) + word(value >> 16);
  const format = long(16) + word(1) + word(1) + long(rate) + long(rate * 2) + word(2) + word(16);
  const sound = `data${long(bytes)}${"\0".repeat(bytes)}`;
  return `data:audio/wav;base64,${btoa(`RIFF${long(36 + bytes)}WAVEfmt ${format}${sound}`)}`;
};

/** Each file of a track has its own version here: a browser asks for one piece by piece. */
const address = ({ entryId }: FeedSoundTrack, part: "clip" | "full", version: string) =>
  `/pool/tracks/${entryId}/audio?${part}=${version}`;
const wholeAddress = (track: FeedSoundTrack) => address(track, "full", track.fullVersion);
/** Of the short that the server cuts for this request, whether it has a file or not. */
const cutAddress = (track: FeedSoundTrack) => address(track, "clip", track.clip.cut);

export class FeedSound {
  readonly #events: FeedSoundEvents;
  readonly #listeners = new Set<() => void>();
  #front: Deck;
  #back: Deck;
  /** What is made ready once the present sound is heard: two at once would make the first one late. */
  #next: FeedSoundTrack | null = null;
  /** The sound in `#back` that takes over as soon as it can play. */
  #takingOver: "in-step" | "from-start" | null = null;
  /** Somebody jumped in it already, and hears the other one until it can play. */
  #jumpedAhead = false;
  /** The short failed while somebody wanted to hear it, and nothing else was pressed since. */
  #wanted = false;
  /** The address of the whole track that did not come last. */
  #refused: string | null = null;
  /** Silent only because somebody is swiping: the same track goes on if they stay at it. */
  #swiping = false;
  /** Somebody paused, or something outside did, and nothing was played since. */
  #paused = false;
  /** The page was left, and the feed has not stood still at a track since. */
  #away = false;
  /** Where each track was left. */
  readonly #left = new Map<string, { seconds: number; full: boolean }>();
  /** Shorts whose file did not play, so the server cuts them anew. */
  readonly #cutAnew = new Set<string>();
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
    if (this.#front.track?.entryId === track.entryId) {
      return this.#at(this.#jumpedAhead ? this.#back : this.#front);
    }
    return this.#left.get(track.entryId)?.seconds ?? track.clip.startSeconds;
  }
  isFull(track: FeedSoundTrack): boolean {
    if (this.#state.entryId === track.entryId) return this.#state.full;
    return this.#left.get(track.entryId)?.full ?? false;
  }

  /**
   * The feed stands still at this track, with `next` after it. What played
   * before stops at once; after the first press, the new one starts by itself.
   * Somebody who paused, looked at another page and came back did not ask for it.
   */
  select(track: FeedSoundTrack | null, next: FeedSoundTrack | null): void {
    this.#next = next;
    const mayStart = this.#state.started && !(this.#away && this.#paused);
    this.#away = false;
    const swiped = this.#swiping;
    this.#swiping = false;
    this.#wanted = false;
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
      if (mayStart) this.play();
      return;
    }
    this.#leave();
    const kept = this.#left.get(track.entryId);
    const full = kept?.full ?? false;
    const ready = this.#back.track?.entryId === track.entryId && this.#back.full === full;
    if (!ready || kept) this.#load(this.#back, track, full, this.positionOf(track));
    this.#swap();
    this.#set({ entryId: track.entryId, full, playing: false, waiting: false, failed: false });
    if (mayStart) this.play();
  }

  play(): void {
    const { track, audio } = this.#front;
    // Without a track on the screen, the player still holds the one before.
    if (track === null || this.#state.entryId === null) return;
    if (this.#state.playing && !audio.paused) return;
    const first = !this.#state.started;
    this.#paused = false;
    this.#set({ started: true, waiting: true, failed: false });
    if (audio.error) this.#load(this.#front, track, this.#state.full, this.#at(this.#front), true);
    this.#start(this.#front);
    if (first) this.#unlock(this.#back);
  }

  pause(): void {
    this.#paused = true;
    this.#stop();
  }

  /** The connection is back: what was waited for when it went is tried again. */
  online(): void {
    if (this.#wanted && this.#state.failed) this.play();
  }

  /** Somebody swipes: what they leave stops at once, before the feed stands still somewhere. */
  quiet(): void {
    this.#wanted = false;
    if (!this.#state.playing && !this.#state.waiting) return;
    this.#stop();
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
      this.#jumpedAhead = true;
      this.#jump(this.#back, seconds);
      this.#set({ waiting: true });
    } else this.#jump(this.#front, seconds);
    this.#events.onSeek?.(track.entryId, seconds);
    if (this.#state.started) this.play();
  }

  /**
   * The page asked again after `onStale` or `onRefused`: the artist may have
   * moved the short or have a new upload, or the whole track has another file.
   * True when what failed is tried again.
   */
  renew(track: FeedSoundTrack): boolean {
    const { track: before, full, audio } = this.#front;
    if (before?.entryId !== track.entryId) return false;
    const { version, cut } = before.clip;
    const clipIsNew = version !== track.clip.version || cut !== track.clip.cut;
    const fullIsNew = this.#refused !== null && this.#refused !== wholeAddress(track);
    this.#front.track = track;
    if (clipIsNew) this.#cutAnew.delete(track.entryId);
    if (!this.#state.failed) return false;
    if (audio.error === null) {
      // The short plays on without the whole track that was asked for.
      if (full || !fullIsNew || !this.#state.playing) return false;
      this.hear(true);
      return true;
    }
    if (!(full ? fullIsNew : clipIsNew)) return false;
    this.#load(this.#front, track, full, full ? this.#at(this.#front) : track.clip.startSeconds);
    if (this.#wanted) this.play();
    else this.#set({ failed: false });
    return true;
  }

  /** Called while a sound plays, as often as the page is drawn. */
  tick(): void {
    const { track, full, audio } = this.#front;
    if (track === null || audio.paused || this.#front.pending !== null) return;
    const now = this.#at(this.#front);
    if (!full && now < this.#front.last - LAP_SECONDS) this.#events.onLap?.(track.entryId);
    this.#front.last = now;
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
    this.#away = true;
    this.#set({ entryId: null, playing: false, waiting: false });
  }

  #addressOf(track: FeedSoundTrack, full: boolean): string {
    if (full) return wholeAddress(track);
    if (this.#cutAnew.has(track.entryId)) return cutAddress(track);
    return address(track, "clip", track.clip.version);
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

  #stop(): void {
    this.#wanted = false;
    this.#rest();
    this.#set({ playing: false, waiting: false });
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
    const wanted = Math.max(0, seconds - deck.offset);
    if (deck.audio.readyState >= HAVE_METADATA) {
      deck.pending = null;
      place(deck.audio, wanted);
    } else deck.pending = wanted;
    deck.last = seconds;
  }

  #load(deck: Deck, track: FeedSoundTrack, full: boolean, at: number, again = false): void {
    const src = this.#addressOf(track, full);
    const { startSeconds, seconds } = track.clip;
    deck.track = track;
    deck.full = full;
    deck.offset = full ? 0 : startSeconds;
    deck.audio.loop = !full;
    // With an error in it, the browser loads the same address only when it is told to.
    if (again || deck.audio.error || deck.audio.getAttribute("src") !== src) {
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

  #prepareNext(): void {
    const next = this.#next;
    if (next === null || this.#takingOver !== null) return;
    if (this.#back.track?.entryId === next.entryId || this.#state.entryId === next.entryId) return;
    const full = this.#left.get(next.entryId)?.full ?? false;
    this.#load(this.#back, next, full, this.positionOf(next));
  }

  /**
   * iPhones let an element start by itself only after a press played something
   * in it, so the first press does that for the second player too. What it had
   * before is loaded again when its turn comes.
   */
  #unlock(deck: Deck): void {
    deck.track = null;
    deck.pending = null;
    deck.audio.loop = false;
    deck.audio.src = silence();
    deck.audio.load();
    // Refused, or the next short took its place: nobody waits for it.
    deck.audio.play().catch(() => undefined);
  }

  #stopTakingOver(): void {
    if (this.#takingOver === null) return;
    this.#takingOver = null;
    this.#back.audio.pause();
    this.#landed();
  }

  /** From here on, what is heard is where somebody jumped to, or the jump is off. */
  #landed(): void {
    if (!this.#jumpedAhead) return;
    this.#jumpedAhead = false;
    this.#set({ waiting: false });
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
      place(audio, deck.pending);
      deck.pending = null;
    });
    on("canplay", () => {
      if (deck === this.#back && audio.paused) this.#takeOver();
    });
    on("playing", () => {
      if (deck === this.#back) {
        if (this.#takingOver === null) return audio.pause();
        this.#takingOver = null;
        this.#landed();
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
      if (deck !== this.#front) return;
      this.#paused = true;
      this.#set({ playing: false, waiting: false });
    });
    // Goes on while the phone is locked, where nothing is drawn.
    on("timeupdate", () => {
      if (deck === this.#front) this.tick();
    });
    on("ended", () => {
      const { track } = deck;
      if (deck !== this.#front || track === null) return;
      this.#set({ playing: false, waiting: false });
      this.#events.onEnd?.(track.entryId);
    });
    on("error", () => this.#onError(deck));
  }

  #onError(deck: Deck): void {
    const { track, audio } = deck;
    if (track === null || !audio.getAttribute("src")) return;
    if (!deck.full && this.#addressOf(track, false) !== cutAddress(track)) {
      // Its file is gone, or another one took its place.
      this.#cutAnew.add(track.entryId);
      this.#load(deck, track, false, this.#at(deck));
      if (deck === this.#front && (this.#state.playing || this.#state.waiting)) this.#start(deck);
      return;
    }
    const { entryId } = track;
    if (deck.full) this.#refused = audio.getAttribute("src");
    if (deck === this.#front) {
      // The next press tries the short's own file again.
      if (!deck.full) this.#cutAnew.delete(entryId);
      this.#wanted = this.#state.playing || this.#state.waiting;
      this.#set({ playing: false, waiting: false, failed: true });
      if (deck.full) this.#events.onRefused?.(entryId);
      else this.#events.onStale?.(entryId);
      return;
    }
    const gaveUp = this.#takingOver !== null;
    this.#takingOver = null;
    this.#landed();
    deck.track = null;
    if (!gaveUp) return;
    // What was heard plays on; only the other one cannot be heard.
    this.#set({ full: this.#front.full, failed: true });
    if (deck.full) this.#events.onRefused?.(entryId);
    else this.#events.onStale?.(entryId);
  }
}
