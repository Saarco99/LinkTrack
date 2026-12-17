/**
 * Turns player events into beacon batches in the browser. The SoundCloud
 * widget reports progress about every 19 ms (PROJECT_CONTEXT §3.1), so the
 * page aggregates and sends a few small batches instead of one request per
 * event. The server re-checks everything (planBeacon); this only collects.
 *
 * Mirrors the event names of server/domain/listening/beacon.ts without
 * importing it, so the browser bundle stays free of server code. The depth
 * rules come from the import-free domain/listening/depth.ts, which the
 * server applies too.
 */
import { reachedDepthMilestones } from "@/server/domain/listening/depth";

export type ListenMilestone =
  | "page_view"
  | "play_start"
  | "progress_25"
  | "progress_50"
  | "progress_75"
  | "complete"
  | "soundcloud_open";

export interface BeaconBatch {
  sid: string;
  visible: boolean;
  events: ListenMilestone[];
  listenedMs: number;
}

// A position may run ahead of the wall clock by buffering jitter; anything
// beyond this is a seek, and skipped audio is not listening time.
const PLAYBACK_RATE_TOLERANCE = 1.5;
const JITTER_MS = 1000;
/**
 * Depth counts each part of the track once: the track is split into slots
 * this long, and a slot counts as heard once audio played through it.
 * Replaying the first half twice is listening time, not "listened to the end".
 */
const HEARD_SLOT_MS = 250;

export class ListenTracker {
  readonly #sid: string;
  readonly #confirmed = new Set<ListenMilestone>();
  readonly #pending = new Set<ListenMilestone>();
  #listenedMs = 0;
  #heardSlots: Uint8Array = new Uint8Array(0);
  #heardSlotCount = 0;
  #confirmedListenedMs = 0;
  #playing = false;
  #lastPositionMs: number | null = null;
  #lastTickAt = 0;

  constructor(sid: string) {
    this.#sid = sid;
  }

  /** The tab is visible: the page counts as viewed (ADR-0002 §4). */
  pageVisible(): void {
    this.#queue("page_view");
  }

  play(positionMs: number, now: number): void {
    this.#queue("play_start");
    this.#playing = true;
    this.#lastPositionMs = positionMs;
    this.#lastTickAt = now;
  }

  progress(positionMs: number, durationMs: number, now: number): void {
    if (!this.#playing) return;
    if (this.#lastPositionMs !== null) {
      const advanced = positionMs - this.#lastPositionMs;
      const elapsed = now - this.#lastTickAt;
      if (advanced > 0 && advanced <= elapsed * PLAYBACK_RATE_TOLERANCE + JITTER_MS) {
        this.#listenedMs += advanced;
        this.#markHeard(this.#lastPositionMs, positionMs, durationMs);
      }
    }
    this.#lastPositionMs = positionMs;
    this.#lastTickAt = now;
    // Depth follows the distinct parts actually heard, not where the playhead
    // is, and not replays.
    const heardMs = Math.min(this.#heardSlotCount * HEARD_SLOT_MS, durationMs);
    for (const milestone of reachedDepthMilestones(heardMs, durationMs)) {
      this.#queue(milestone);
    }
  }

  /** A seek moves the baseline without counting the jump. */
  seek(positionMs: number, now: number): void {
    this.#lastPositionMs = positionMs;
    this.#lastTickAt = now;
  }

  pause(): void {
    this.#playing = false;
    this.#lastPositionMs = null;
  }

  /**
   * The player reached the end. That alone is not "listened to the end": the
   * listener may have dragged the playhead there, so completion comes only
   * from listened time in `progress`.
   */
  finish(): void {
    this.pause();
  }

  /** What is new since the last confirmed batch, or null when nothing is. */
  takeBatch(visible: boolean): BeaconBatch | null {
    const listenedMs = Math.round(this.#listenedMs);
    if (this.#pending.size === 0 && listenedMs <= this.#confirmedListenedMs) return null;
    return { sid: this.#sid, visible, events: [...this.#pending], listenedMs };
  }

  /** The server received the batch; failed batches are sent again with the next one. */
  confirm(batch: BeaconBatch): void {
    for (const event of batch.events) {
      this.#pending.delete(event);
      this.#confirmed.add(event);
    }
    this.#confirmedListenedMs = Math.max(this.#confirmedListenedMs, batch.listenedMs);
  }

  #markHeard(fromMs: number, toMs: number, durationMs: number): void {
    if (durationMs <= 0) return;
    const slots = Math.ceil(durationMs / HEARD_SLOT_MS);
    if (this.#heardSlots.length !== slots) {
      // The player may learn the length late; keep what was heard so far.
      const resized = new Uint8Array(slots);
      resized.set(this.#heardSlots.subarray(0, slots));
      this.#heardSlots = resized;
      this.#heardSlotCount = resized.reduce((sum, slot) => sum + slot, 0);
    }
    const first = Math.max(0, Math.floor(fromMs / HEARD_SLOT_MS));
    const last = Math.min(slots - 1, Math.floor((toMs - 1) / HEARD_SLOT_MS));
    for (let slot = first; slot <= last; slot += 1) {
      if (this.#heardSlots[slot] === 0) {
        this.#heardSlots[slot] = 1;
        this.#heardSlotCount += 1;
      }
    }
  }

  #queue(event: ListenMilestone): void {
    if (!this.#confirmed.has(event)) this.#pending.add(event);
  }
}
