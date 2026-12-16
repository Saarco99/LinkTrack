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
  "page_view" | "play_start" | "progress_25" | "progress_50" | "progress_75" | "complete";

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

export class ListenTracker {
  readonly #sid: string;
  readonly #confirmed = new Set<ListenMilestone>();
  readonly #pending = new Set<ListenMilestone>();
  #listenedMs = 0;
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
      }
    }
    this.#lastPositionMs = positionMs;
    this.#lastTickAt = now;
    // Depth follows the audio actually heard, not where the playhead is.
    for (const milestone of reachedDepthMilestones(this.#listenedMs, durationMs)) {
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

  #queue(event: ListenMilestone): void {
    if (!this.#confirmed.has(event)) this.#pending.add(event);
  }
}
