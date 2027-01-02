import type { AbstractIntlMessages } from "next-intl";

/**
 * The one text every page sends to the browser: an error page has to be there
 * before something fails. An area below has a provider of its own, so it lists
 * this again when it has an `error.tsx`.
 */
export const ROOT_MESSAGES = ["errorPage"] as const;

/**
 * The messages each area sends to the browser: only what its client
 * components read. Server Components read the full catalog on the server and
 * need no entry here. A path covers everything below it.
 *
 * The app's texts reach the browser as a file (components/app-texts.tsx), the
 * others in the page (components/client-messages.tsx).
 *
 * client-messages.test.ts follows the imports of every page, and fails when a
 * client component needs a path that is missing, or a path is not needed.
 */
export const CLIENT_MESSAGES = {
  /** Recipients' listening pages, `/l/[token]`. */
  listen: [
    "errorPage",
    "forms.errors",
    "listen.feedback",
    "listen.outNow",
    "listen.ownQuestions",
    "listen.player",
    "listen.release",
    "listen.soundcloud",
    "listen.willPlay",
    "optOut",
    "ownAnswers.answers",
    "player",
  ],
  /** Recipients' catalogs, `/c/[token]`. */
  catalog: [
    "errorPage",
    "catalog.page",
    "listen.outNow",
    "listen.player",
    "listen.release",
    "listen.willPlay",
    "optOut",
    "player",
  ],
  /** Signing in and up. */
  auth: ["auth", "pool.emailOff"],
  /** An invitation to a private pool, `/join/[token]`. */
  join: ["errorPage", "forms.errors", "join", "pool.profile", "pool.roles"],
  /** The listener side, `/pool`. */
  pool: [
    "addToHome",
    "appearance.themes",
    "auth.code",
    "auth.errors",
    "auth.fields",
    "auth.resetPassword",
    "campaigns.leave",
    "errorPage",
    "forms",
    "genres",
    "nav",
    "notifications",
    "listen.artistLinks",
    "listen.player",
    "player",
    "pool.artist",
    "pool.becomeArtist",
    "pool.chat",
    "pool.inbox",
    "pool.inboxEmail",
    "pool.browse",
    "pool.chart",
    "pool.feed",
    "pool.forYou",
    "pool.leave",
    "pool.nav",
    "pool.private.add",
    "pool.private.downloads",
    "pool.private.invite",
    "pool.private.make",
    "pool.private.track",
    "pool.profile",
    "pool.report",
    "pool.sent",
    "pool.roles",
    "pool.takeBack",
    "pool.track",
    "security",
    "uploads.signOut",
  ],
  /** Everything behind the sign-in. */
  app: [
    "addToHome",
    "admin.health.alerts",
    "admin.legal",
    "admin.payments",
    "admin.plan",
    "admin.plans",
    "admin.pool",
    "admin.testers",
    "admin.tabs",
    "admin.tickets",
    "admin.user",
    "appearance",
    "artistPage",
    "auth.code",
    "auth.errors",
    "auth.fields",
    "auth.resetPassword",
    "campaigns.fields",
    "campaigns.leave",
    "campaigns.message",
    "campaigns.notice",
    "campaigns.presets.form",
    "campaigns.problems",
    "campaigns.recipients",
    "campaigns.review",
    "campaigns.runAgain",
    "campaigns.settings",
    "campaigns.steps",
    "campaigns.tags",
    "campaigns.templates",
    "catalog",
    "common.pages",
    "contacts",
    "dashboard.squares",
    "deliverability",
    "emailAccount",
    "errorPage",
    "forms",
    "genres",
    "heatMap",
    "leaks",
    "listen",
    "look",
    "nav",
    "notifications",
    "ownAnswers.answers",
    "personalCopy",
    "phonePreview",
    "planSettings",
    "plans",
    "player",
    // The number on the Feed button.
    "pool.inbox",
    "pool.private.downloads",
    "pool.takeBack",
    "profile",
    "queue",
    "releases.form",
    "sampleData",
    "security",
    "sent.channels",
    "sent.tiles",
    "soundcloud",
    "tickets",
    "tracks.assets",
    "tracks.audio",
    "tracks.form",
    "tracks.import",
    "tracks.pool",
    "tracks.releaseDay.form",
    "tracks.reports",
    "tracks.status",
    "tracks.support",
    "uploads",
  ],
} as const satisfies Record<string, readonly string[]>;

export type ClientMessageArea = keyof typeof CLIENT_MESSAGES;

interface MessageTree {
  [key: string]: unknown;
}

const isTree = (value: unknown): value is MessageTree =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The parts of a catalog at these paths, in the same shape. */
export function pickMessages(messages: object, paths: readonly string[]): AbstractIntlMessages {
  const picked: MessageTree = {};
  for (const path of paths) {
    const keys = path.split(".");
    const last = keys.pop() ?? "";
    let from: unknown = messages;
    let into = picked;
    for (const key of keys) {
      from = isTree(from) ? from[key] : undefined;
      const existing = into[key];
      const next = isTree(existing) ? existing : {};
      into[key] = next;
      into = next;
    }
    const found = isTree(from) ? from[last] : undefined;
    if (found === undefined) throw new Error(`no messages at "${path}"`);
    into[last] = found;
  }
  return picked as AbstractIntlMessages;
}
