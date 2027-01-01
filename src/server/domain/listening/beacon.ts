import { z } from "zod";
import { DEPTH_MILESTONES, DEPTH_TOLERANCE_RATIO, reachedDepthMilestones } from "./depth";
import { MAX_HEARD_PASSES, MAX_HEARD_RUNS } from "./heard";
import { countsAsPlay } from "./play";

/**
 * Events a listening page reports. Each counts once per session.
 * `soundcloud_open` is a press on the link to the track on SoundCloud: an
 * open, never a play. LinkTrack cannot see what happens on soundcloud.com.
 */
export const LISTEN_MILESTONES = [
  "page_view",
  "play_start",
  "progress_25",
  "progress_50",
  "progress_75",
  "complete",
  "soundcloud_open",
] as const;
export type ListenMilestone = (typeof LISTEN_MILESTONES)[number];

/** Events that mean a person opened their link: the page, or the SoundCloud link. */
export const OPEN_EVENTS = ["page_view", "soundcloud_open"] as const satisfies ListenMilestone[];

export function isOpenEvent(event: ListenMilestone): boolean {
  return (OPEN_EVENTS as readonly ListenMilestone[]).includes(event);
}

/** A session can never report more listening than a day of wall-clock time. */
const MAX_LISTENED_MS = 24 * 60 * 60 * 1000;
/** Network delay and timer jitter between the page's clock and ours. */
export const WALL_CLOCK_SLACK_MS = 5000;
/** Replays within one session count up to the track's length plus 10 % (ADR-0003 §5). */
export const DURATION_CAP_FACTOR = 1.1;

/**
 * What the page sends: milestones crossed since the last beacon, and the
 * session's total listened time so far. Aggregated in the browser, because
 * the SoundCloud widget reports progress every ~19 ms (PROJECT_CONTEXT §3.1).
 */
export const beaconSchema = z.strictObject({
  /** The signed session id the page received when it rendered. */
  sid: z.string().max(200),
  /** `document.visibilityState === "visible"` when the beacon left. */
  visible: z.boolean(),
  events: z.array(z.enum(LISTEN_MILESTONES)).max(LISTEN_MILESTONES.length * 2),
  listenedMs: z.number().int().min(0).max(MAX_LISTENED_MS),
  /** The visit's heard parts so far, for the heat map (heard.ts); checked by planHeard. */
  heard: z
    .array(
      z.tuple([
        z.number().int().min(0).max(MAX_LISTENED_MS),
        z.number().int().min(0).max(MAX_LISTENED_MS),
        z.number().int().min(1).max(MAX_HEARD_PASSES),
      ]),
    )
    .max(MAX_HEARD_RUNS)
    .optional(),
  /** How long the sound was that `heard` is about, so the heat map can tell edits apart. */
  heardLengthMs: z.number().int().min(1).max(MAX_LISTENED_MS).optional(),
  /**
   * On a release: the track that the play, the depth, the listened time and
   * the heard parts belong to. One batch is about one track at most.
   */
  track: z.uuid().optional(),
  /** Only in the pool's feed: they heard more than 5 seconds of the full track, and not only its short. */
  wentOn: z.literal(true).optional(),
  /** Only in the pool's feed: they went on to something else, so `heard` is where they stopped. */
  stopped: z.literal(true).optional(),
});
export type Beacon = z.infer<typeof beaconSchema>;

export interface BeaconContext {
  sessionExists: boolean;
  /** Milestones the session already has. */
  recorded: ReadonlySet<ListenMilestone>;
  sessionListenedMs: number;
  /**
   * What this visit already listened to on the release's other tracks. One
   * player plays at a time, so all of it together must fit in the visit.
   */
  otherListenedMs?: number;
  /** When the page rendered, from the signed session id. */
  issuedAt: Date;
  now: Date;
  trackDurationMs: number | null;
}

export type BeaconPlan =
  | { accepted: false }
  | {
      accepted: true;
      createSession: boolean;
      /** Milestones to insert, minus repeats and impossible ones. */
      newEvents: ListenMilestone[];
      /** The session's listened time after this beacon. Only ever goes up. */
      listenedMs: number;
      listenedDeltaMs: number;
    };

/** The most a visit can have listened: the time since its page rendered, plus slack. */
export function listeningWallClockMs(issuedAt: Date, now: Date): number {
  return now.getTime() - issuedAt.getTime() + WALL_CLOCK_SLACK_MS;
}

const NEEDS_PLAY: ReadonlySet<ListenMilestone> = new Set(
  DEPTH_MILESTONES.map(([, milestone]) => milestone),
);

/**
 * Decides what a beacon may record (ADR-0002 §4–§6, ADR-0003 §5):
 * - a session starts only with an open (a page view, or a press on the
 *   SoundCloud link) from a visible tab;
 * - milestones count once per session, and progress or completion without a
 *   play start is an impossible sequence and is dropped;
 * - a play start counts only once the session's accepted listened time on
 *   the track is more than 5 seconds (play.ts); before that, the listened
 *   time of a beacon that asks for one is kept, so short listens add up;
 * - listened time only goes up, is refused when it exceeds the wall-clock time
 *   since the page rendered, and is capped at the track's length plus 10 %;
 * - when the track's length is known, a depth milestone counts only if the
 *   session's accepted listened time supports it (depth.ts): a seek to the
 *   end, a buggy page or a forged beacon cannot claim "listened to the end".
 *   Some SoundCloud tracks have no stored length; their milestones are taken
 *   as the page reports them, which the page also derives from listened time.
 */
export function planBeacon(
  beacon: Pick<Beacon, "visible" | "events" | "listenedMs">,
  context: BeaconContext,
): BeaconPlan {
  const requested = new Set(beacon.events);
  const createSession = !context.sessionExists;
  if (createSession && !(beacon.visible && OPEN_EVENTS.some((event) => requested.has(event)))) {
    return { accepted: false };
  }

  const started = context.recorded.has("play_start") || requested.has("play_start");

  let listenedMs = context.sessionListenedMs;
  const wallClockMs = listeningWallClockMs(context.issuedAt, context.now);
  if (started && beacon.listenedMs + (context.otherListenedMs ?? 0) <= wallClockMs) {
    const cap =
      context.trackDurationMs === null
        ? Number.POSITIVE_INFINITY
        : Math.floor(context.trackDurationMs * DURATION_CAP_FACTOR);
    listenedMs = Math.max(listenedMs, Math.min(beacon.listenedMs, cap));
  }

  // The page sends play_start once the play counts; the server re-checks it
  // against the time it accepted.
  const played =
    context.recorded.has("play_start") || (requested.has("play_start") && countsAsPlay(listenedMs));

  const supported: ReadonlySet<ListenMilestone> | null =
    context.trackDurationMs === null || context.trackDurationMs <= 0
      ? null
      : new Set(reachedDepthMilestones(listenedMs, context.trackDurationMs, DEPTH_TOLERANCE_RATIO));
  const allowed = (event: ListenMilestone): boolean =>
    event === "play_start"
      ? played
      : !NEEDS_PLAY.has(event) || (played && (supported === null || supported.has(event)));
  const newEvents = LISTEN_MILESTONES.filter(
    (event) => requested.has(event) && !context.recorded.has(event) && allowed(event),
  );

  return {
    accepted: true,
    createSession,
    newEvents,
    listenedMs,
    listenedDeltaMs: listenedMs - context.sessionListenedMs,
  };
}

/**
 * The furthest milestone reached, in percent. The dashboard shows this or the
 * exact share heard (heardPercent), whichever is higher: the page may report a
 * milestone without the parts, and a short listen reaches no milestone.
 */
export function depthPercent(events: Iterable<ListenMilestone>): number {
  const reached = new Set(events);
  if (reached.has("complete")) return 100;
  if (reached.has("progress_75")) return 75;
  if (reached.has("progress_50")) return 50;
  if (reached.has("progress_25")) return 25;
  return 0;
}
