import type { DeliveryChannel } from "@/server/db/schema/contacts";
import { depthPercent, type ListenMilestone } from "./listening/beacon";
import { heardPercent, type HeardRun } from "./listening/heard";
import { DEPTH_MILESTONES, reachedDepthMilestones } from "./listening/depth";
import { countsAsPlay } from "./listening/play";
import {
  creationRecord,
  transition,
  type MessageState,
  type TransitionRecord,
} from "./message-state";

/*
 * "See it with sample data": a fictional track, contacts and one finished
 * campaign, so a new artist sees the dashboard, the Sent page, a campaign
 * report and contact timelines before adding real people. Pure data and
 * rules only; the repository writes it in one transaction.
 *
 * The listening activity is built from listened time the same way a real
 * listening page earns it: a milestone needs that share of the track really
 * heard (`./listening/depth.ts`), a SoundCloud press is an open and never a
 * play, and an open without a press on play stays an open.
 */

/** Six minutes twenty-four: a believable club track. */
export const SAMPLE_TRACK_DURATION_SECONDS = 384;

export const SAMPLE_EMAIL_DOMAIN = "example.com";

export type SampleContactRole = "dj" | "producer" | "label" | "press";

export interface SampleContact {
  key: string;
  name: string;
  role: SampleContactRole;
  /** ISO 3166-1 alpha-2. */
  country: string;
  genres: string[];
  channel: DeliveryChannel;
  /** The address on the recipient's channel, already in normalized form. */
  address: string;
}

export interface SampleSession {
  /** Hours after the message was sent. */
  afterHours: number;
  uaClass: "desktop" | "mobile";
  /** The page, or only the link to the track on SoundCloud. */
  opened: "page" | "soundcloud";
  /** Audio that really played; zero means they never pressed play. */
  listenedMs: number;
  /** A part they went back to and heard twice; it counts in `listenedMs` both times. */
  replayedMs?: readonly [startMs: number, endMs: number];
}

export type SampleCommentKey = "katrin" | "sanne";

export interface SampleRecipient {
  contactKey: string;
  /** Days before now the message went out. */
  sentDaysAgo: number;
  sessions: SampleSession[];
  feedback?: {
    rating: number;
    willPlay: "yes" | "maybe" | "no";
    comment: SampleCommentKey | null;
    afterHours: number;
  };
  reply?: { afterHours: number };
  /** They opted out from their listening page this many hours after the message. */
  optOutAfterHours?: number;
}

const TRACK_MS = SAMPLE_TRACK_DURATION_SECONDS * 1000;
const share = (ratio: number) => Math.round(TRACK_MS * ratio);
/** The break Katrin writes about in the comment; Sanne goes back to it as well. */
const BREAK_MS = [180_000, 220_000] as const;

/**
 * Fictional people only. Email addresses are on example.com, which can never
 * receive mail (RFC 2606); profile handles carry a "linktrack-sample-"
 * prefix so they do not stand for anyone real.
 */
export const SAMPLE_CONTACTS: readonly SampleContact[] = [
  {
    key: "katrin",
    name: "Katrin Vogel",
    role: "dj",
    country: "DE",
    genres: ["melodic techno"],
    channel: "email",
    address: `katrin.vogel@${SAMPLE_EMAIL_DOMAIN}`,
  },
  {
    key: "sanne",
    name: "Sanne de Wit",
    role: "label",
    country: "NL",
    genres: ["techno"],
    channel: "email",
    address: `sanne.dewit@${SAMPLE_EMAIL_DOMAIN}`,
  },
  {
    key: "henrik",
    name: "Henrik Aas",
    role: "dj",
    country: "NO",
    genres: ["progressive house"],
    channel: "soundcloud",
    address: "https://soundcloud.com/linktrack-sample-henrik",
  },
  {
    key: "johan",
    name: "Johan Ek",
    role: "producer",
    country: "SE",
    genres: ["deep house"],
    channel: "trackstack",
    address: "https://tstack.link/linktrack-sample-johan",
  },
  {
    key: "zsofi",
    name: "Zsófi Kiss",
    role: "press",
    country: "HU",
    genres: ["electronica"],
    channel: "email",
    address: `zsofi.kiss@${SAMPLE_EMAIL_DOMAIN}`,
  },
  {
    key: "javi",
    name: "Javi Moreno",
    role: "dj",
    country: "ES",
    genres: ["tech house"],
    channel: "soundcloud",
    address: "https://soundcloud.com/linktrack-sample-javi",
  },
  {
    key: "wout",
    name: "Wout Claes",
    role: "dj",
    country: "BE",
    genres: ["techno"],
    channel: "email",
    address: `wout.claes@${SAMPLE_EMAIL_DOMAIN}`,
  },
  {
    key: "lucie",
    name: "Lucie Martin",
    role: "label",
    country: "FR",
    genres: ["melodic techno"],
    channel: "email",
    address: `lucie.martin@${SAMPLE_EMAIL_DOMAIN}`,
  },
];

/** One finished campaign: what each person did with their link. */
export const SAMPLE_RECIPIENTS: readonly SampleRecipient[] = [
  {
    // Listened to the end, rated it, wrote a comment and replied.
    contactKey: "katrin",
    sentDaysAgo: 9,
    sessions: [
      {
        afterHours: 3,
        uaClass: "desktop",
        opened: "page",
        listenedMs: share(0.97) + BREAK_MS[1] - BREAK_MS[0],
        replayedMs: BREAK_MS,
      },
    ],
    feedback: { rating: 5, willPlay: "yes", comment: "katrin", afterHours: 3.2 },
    reply: { afterHours: 5 },
  },
  {
    contactKey: "sanne",
    sentDaysAgo: 9,
    sessions: [
      {
        afterHours: 20,
        uaClass: "desktop",
        opened: "page",
        listenedMs: share(0.78) + BREAK_MS[1] - BREAK_MS[0],
        replayedMs: BREAK_MS,
      },
    ],
    feedback: { rating: 4, willPlay: "maybe", comment: "sanne", afterHours: 20.2 },
  },
  {
    contactKey: "henrik",
    sentDaysAgo: 8,
    sessions: [{ afterHours: 6, uaClass: "mobile", opened: "page", listenedMs: share(0.55) }],
  },
  {
    // Came back a day later and heard the rest: two plays.
    contactKey: "johan",
    sentDaysAgo: 8,
    sessions: [
      { afterHours: 2, uaClass: "mobile", opened: "page", listenedMs: share(0.3) },
      { afterHours: 26, uaClass: "desktop", opened: "page", listenedMs: share(0.95) },
    ],
    feedback: { rating: 4, willPlay: "yes", comment: null, afterHours: 26.2 },
  },
  {
    // Opened the page, never pressed play: an open, not a listen.
    contactKey: "zsofi",
    sentDaysAgo: 7,
    sessions: [{ afterHours: 30, uaClass: "mobile", opened: "page", listenedMs: 0 }],
  },
  {
    // Went to SoundCloud: LinkTrack cannot see what happens there.
    contactKey: "javi",
    sentDaysAgo: 7,
    sessions: [{ afterHours: 4, uaClass: "mobile", opened: "soundcloud", listenedMs: 0 }],
  },
  {
    contactKey: "wout",
    sentDaysAgo: 6,
    sessions: [{ afterHours: 12, uaClass: "desktop", opened: "page", listenedMs: share(0.12) }],
    optOutAfterHours: 12.1,
  },
  {
    // Not opened yet.
    contactKey: "lucie",
    sentDaysAgo: 5,
    sessions: [],
  },
];

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** Seconds between opening the page and pressing play. */
const PLAY_DELAY_MS = 6_000;

export function sentAtFor(recipient: SampleRecipient, now: Date): Date {
  // Ten in the morning UTC, so the dates read like real sends.
  const day = new Date(now.getTime() - recipient.sentDaysAgo * DAY_MS);
  return new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), 10, 0, 0));
}

export function hoursAfter(start: Date, hours: number): Date {
  return new Date(start.getTime() + Math.round(hours * HOUR_MS));
}

export interface SampleEvent {
  type: ListenMilestone;
  at: Date;
}

/**
 * The events one session earns, in order. A milestone is reached only by
 * listened time (`reachedDepthMilestones`), and lands when that much had
 * played, so the timeline reads like a real listen.
 */
export function sessionEvents(session: SampleSession, startedAt: Date): SampleEvent[] {
  if (session.opened === "soundcloud") return [{ type: "soundcloud_open", at: startedAt }];
  const events: SampleEvent[] = [{ type: "page_view", at: startedAt }];
  if (!countsAsPlay(session.listenedMs)) return events;
  const playAt = startedAt.getTime() + PLAY_DELAY_MS;
  events.push({ type: "play_start", at: new Date(playAt) });
  const reached = new Set(reachedDepthMilestones(session.listenedMs, TRACK_MS));
  for (const [ratio, milestone] of DEPTH_MILESTONES) {
    if (reached.has(milestone))
      events.push({ type: milestone, at: new Date(playAt + share(ratio)) });
  }
  return events;
}

/**
 * The parts of the track the session heard, for the listening heat map: from
 * the start for as long as it listened, with the replayed part counted twice.
 * Null when it was not a play, as for a real session.
 */
export function sessionHeard(session: SampleSession): HeardRun[] | null {
  if (!countsAsPlay(session.listenedMs)) return null;
  if (!session.replayedMs) return [[0, session.listenedMs, 1]];
  const [start, end] = session.replayedMs;
  return [
    [0, start, 1],
    [start, end, 2],
    [end, session.listenedMs - (end - start), 1],
  ];
}

/** When the session was last heard from: its last event, or the end of what played. */
export function sessionLastSeen(session: SampleSession, startedAt: Date): Date {
  const events = sessionEvents(session, startedAt);
  const last = events.at(-1)?.at ?? startedAt;
  const listenedUntil =
    session.listenedMs > 0 ? startedAt.getTime() + PLAY_DELAY_MS + session.listenedMs : 0;
  return new Date(Math.max(last.getTime(), listenedUntil));
}

export interface SampleLinkTotals {
  sessions: number;
  plays: number;
  maxDepthPercent: number;
  listenedMs: number;
  firstViewedAt: Date | null;
  lastActivityAt: Date | null;
  completedAt: Date | null;
  soundcloudOpenedAt: Date | null;
}

/** The link's aggregates, computed from its sessions as `recordBeacon` would have kept them. */
export function linkTotals(recipient: SampleRecipient, sentAt: Date): SampleLinkTotals {
  let plays = 0;
  let maxDepth = 0;
  let listenedMs = 0;
  let firstViewedAt: Date | null = null;
  let lastActivityAt: Date | null = null;
  let completedAt: Date | null = null;
  let soundcloudOpenedAt: Date | null = null;
  for (const session of recipient.sessions) {
    const startedAt = hoursAfter(sentAt, session.afterHours);
    const events = sessionEvents(session, startedAt);
    const types = events.map((event) => event.type);
    if (types.includes("play_start")) plays += 1;
    maxDepth = Math.max(
      maxDepth,
      depthPercent(types),
      heardPercent(sessionHeard(session), TRACK_MS),
    );
    listenedMs += session.listenedMs;
    firstViewedAt ??= startedAt;
    if (types.includes("soundcloud_open")) soundcloudOpenedAt ??= startedAt;
    const complete = events.find((event) => event.type === "complete");
    if (complete) completedAt ??= complete.at;
    lastActivityAt = sessionLastSeen(session, startedAt);
  }
  return {
    sessions: recipient.sessions.length,
    plays,
    maxDepthPercent: maxDepth,
    listenedMs,
    firstViewedAt,
    lastActivityAt,
    completedAt,
    soundcloudOpenedAt,
  };
}

/**
 * The state history of a message that went out: approved by the artist, then
 * delivered by the worker (email) or sent by hand (SoundCloud, Trackstack, Instagram, WhatsApp).
 * Built with the real state machine, so it can only hold allowed steps.
 */
export function sentTransitions(channel: DeliveryChannel): TransitionRecord[] {
  const records: TransitionRecord[] = [creationRecord("user")];
  const steps =
    channel === "email"
      ? ([
          ["approve", "user"],
          ["queue", "system"],
          ["claim", "worker"],
          ["deliver", "worker"],
        ] as const)
      : ([
          ["approve", "user"],
          ["queue", "system"],
          ["mark_sent", "user"],
        ] as const);
  let state: MessageState = "draft";
  for (const [event, actor] of steps) {
    const result = transition({ from: state, event, channel, actor });
    if (!result.ok) throw new Error(`sample transition ${event} refused: ${result.reason}`);
    records.push(result.record);
    state = result.to;
  }
  return records;
}

/** Minutes between the steps of a message's history, ending at the send time. */
export function transitionTimes(count: number, sentAt: Date): Date[] {
  const stepMs = 60_000;
  return Array.from(
    { length: count },
    (_, index) => new Date(sentAt.getTime() - (count - 1 - index) * stepMs),
  );
}
