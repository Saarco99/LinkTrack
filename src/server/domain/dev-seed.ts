import { LISTEN_MILESTONES, type ListenMilestone } from "./listening/beacon";
import { DEPTH_TOLERANCE_RATIO, reachedDepthMilestones } from "./listening/depth";
import { HEARD_SLOT_MS, type HeardRun } from "./listening/heard";

/*
 * `pnpm db:seed`: a development database with one fictional artist, a few
 * tracks, contacts and one campaign part way through, for contributors who
 * want to see the screens with data. Pure data and rules only; the service
 * (`services/dev-seed.ts`) writes it through the repositories and services
 * the app uses, so every rule holds for it.
 *
 * Unlike the in-app sample data (`sample-data.ts`), these rows are ordinary
 * rows: the app treats them like the artist's own. So nothing here may reach
 * a real person: email addresses are on example.com (RFC 2606), which can
 * never receive mail, and Trackstack and Instagram handles start with
 * "linktrack-seed" or "linktrack_seed". No SoundCloud contact is seeded,
 * because the worker looks up their pictures on SoundCloud.
 */

export type SeedRefusal = "production" | "not_local";

/** Host names of this computer, as `URL.hostname` writes them. */
const LOCAL_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * The seed writes made-up people and activity: never on a live site. NODE_ENV
 * falls back to "development" when it is unset, so it cannot tell a server
 * apart on its own; the app's address must also be on this computer.
 */
export function seedRefusal(input: {
  nodeEnv: string | undefined;
  appUrl: string;
}): SeedRefusal | null {
  if (input.nodeEnv === "production") return "production";
  let host: string;
  try {
    host = new URL(input.appUrl).hostname;
  } catch {
    return "not_local";
  }
  return LOCAL_HOSTS.has(host) ? null : "not_local";
}

export const SEED_EMAIL_DOMAIN = "example.com";

export const SEED_ARTIST = {
  name: "Juno Seed",
  email: `seed-artist@${SEED_EMAIL_DOMAIN}`,
  displayName: "Juno Seed",
  signature: "Juno",
} as const;

/** Form values, as the track form sends them (`trackInputSchema`). */
export const SEED_TRACKS = [
  {
    key: "harbour",
    title: "Glass Harbour",
    version: "Original Mix",
    bpm: "124",
    musicalKey: "A minor",
    genre: "Melodic techno",
    durationSeconds: "6:24",
    highlightSeconds: "2:10",
    notes: "Made-up track for development.",
  },
  {
    key: "tide",
    title: "Low Tide Signals",
    bpm: "122",
    musicalKey: "F minor",
    genre: "Deep house",
    durationSeconds: "5:48",
  },
  {
    key: "satellites",
    title: "Paper Satellites",
    version: "Extended Mix",
    bpm: "128",
    musicalKey: "D minor",
    genre: "Progressive house",
    durationSeconds: "7:02",
  },
] as const;

/** The track the campaign is about. */
export const SEED_CAMPAIGN_TRACK = "harbour";

/** Form values, as the contact form sends them (`contactInputSchema`). */
export const SEED_CONTACTS = [
  {
    key: "ada",
    name: "Ada Example",
    role: "dj",
    email: `ada.example@${SEED_EMAIL_DOMAIN}`,
    country: "DE",
    genres: "melodic techno",
    tags: "radio",
  },
  {
    key: "ben",
    name: "Ben Placeholder",
    role: "label",
    email: `ben.placeholder@${SEED_EMAIL_DOMAIN}`,
    country: "NL",
    genres: "techno",
  },
  {
    key: "cleo",
    name: "Cleo Sample",
    role: "dj",
    trackstackInboxUrl: "https://tstack.link/linktrack-seed-cleo",
    country: "SE",
    genres: "melodic techno",
    tags: "radio",
  },
  {
    key: "dex",
    name: "Dex Fictional",
    role: "producer",
    trackstackInboxUrl: "https://tstack.link/linktrack-seed-dex",
    country: "FR",
    genres: "deep house",
  },
  {
    key: "eli",
    name: "Eli Madeup",
    role: "dj",
    trackstackInboxUrl: "https://tstack.link/linktrack-seed-eli",
    country: "ES",
    genres: "progressive house",
  },
  {
    key: "faye",
    name: "Faye Testperson",
    role: "label",
    instagramHandle: "linktrack_seed_faye",
    country: "BE",
    genres: "techno",
  },
  {
    key: "gus",
    name: "Gus Notreal",
    role: "dj",
    instagramHandle: "linktrack_seed_gus",
    country: "IT",
    genres: "melodic techno",
  },
  {
    key: "hana",
    name: "Hana Pretend",
    role: "press",
    email: `hana.pretend@${SEED_EMAIL_DOMAIN}`,
    country: "JP",
    genres: "electronica",
  },
] as const;

export type SeedContactKey = (typeof SEED_CONTACTS)[number]["key"];

export const SEED_CAMPAIGN = {
  name: "Glass Harbour: first listeners",
  linkExpiryDays: "30",
  subject: "New track for {{first_name}}: {{track}}",
  body: "Hi {{first_name}},\n\nI finished {{track}} and would love you to hear it first:\n{{listen_link}}\n\nThanks,\n{{artist}}",
} as const;

/** Where a recipient's message stands at the end of the seed. */
export type SeedOutcome = "draft" | "approved" | "sent";

export interface SeedVisit {
  /** Hours after the message was marked as sent. */
  afterHours: number;
  mobile: boolean;
  /** Audio that really played; zero means they opened the page only. */
  listenedMs: number;
}

export interface SeedRecipient {
  contactKey: SeedContactKey;
  outcome: SeedOutcome;
  visits: SeedVisit[];
  feedback?: {
    afterHours: number;
    rating: string;
    willPlay: "yes" | "maybe" | "no";
    comment?: string;
  };
}

const HARBOUR_MS = (6 * 60 + 24) * 1000;

/**
 * Email stays in draft: an approved email would join the send queue, and the
 * seed sends nothing. Trackstack and Instagram are sent by hand, so they can
 * be approved and marked as sent without anything leaving the computer.
 */
export const SEED_RECIPIENTS: readonly SeedRecipient[] = [
  { contactKey: "ada", outcome: "draft", visits: [] },
  { contactKey: "ben", outcome: "draft", visits: [] },
  {
    // Heard it to the end and answered.
    contactKey: "cleo",
    outcome: "sent",
    visits: [{ afterHours: 3, mobile: false, listenedMs: HARBOUR_MS - 2_000 }],
    feedback: {
      afterHours: 3.2,
      rating: "5",
      willPlay: "yes",
      comment: "Made-up comment: the break works.",
    },
  },
  {
    // Half of it on the phone, then opened it again a day later.
    contactKey: "dex",
    outcome: "sent",
    visits: [
      { afterHours: 20, mobile: true, listenedMs: Math.round(HARBOUR_MS * 0.55) },
      { afterHours: 46, mobile: false, listenedMs: 0 },
    ],
  },
  {
    // Opened the page, never pressed play.
    contactKey: "eli",
    outcome: "sent",
    visits: [{ afterHours: 30, mobile: false, listenedMs: 0 }],
  },
  { contactKey: "faye", outcome: "sent", visits: [] },
  { contactKey: "gus", outcome: "approved", visits: [] },
];

/** The campaign went out this long before the seed runs. */
export const SEED_STORY_DAYS = 4;

/** What one visit's beacons report, built like a listening page earns them. */
export interface SeedVisitBeacons {
  events: ListenMilestone[];
  listenedMs: number;
  heard: HeardRun[];
}

/**
 * A visit as the page reports it: an open, then a play once more than five
 * seconds were heard, and the depth milestones the listened time supports
 * (`./listening/depth.ts`). Nothing claims more than was heard.
 */
export function visitBeacons(visit: SeedVisit, durationMs: number): SeedVisitBeacons {
  if (visit.listenedMs === 0) return { events: ["page_view"], listenedMs: 0, heard: [] };
  const reached = new Set<ListenMilestone>(
    reachedDepthMilestones(visit.listenedMs, durationMs, DEPTH_TOLERANCE_RATIO),
  );
  reached.add("page_view").add("play_start");
  const heardEnd = Math.min(
    Math.floor(visit.listenedMs / HEARD_SLOT_MS) * HEARD_SLOT_MS,
    durationMs,
  );
  return {
    events: LISTEN_MILESTONES.filter((event) => reached.has(event)),
    listenedMs: visit.listenedMs,
    heard: heardEnd > 0 ? [[0, heardEnd, 1]] : [],
  };
}

/** Plain browser user agents, so the bot filter lets the visits through. */
export const SEED_USER_AGENTS = {
  desktop:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
  mobile:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1",
} as const;
