import type { DeliveryChannel } from "@/server/db/schema/contacts";

/**
 * Message states (ADR-0003 §4), in the order of the `message_state` Postgres
 * enum. The schema builds the enum from this list, so the two cannot drift.
 * Appending a value is a cheap `ALTER TYPE … ADD VALUE`; reordering or
 * removing one needs a real migration.
 */
export const MESSAGE_STATES = [
  "draft",
  "approved",
  "queued",
  "sending",
  "sent",
  "failed",
  "cancelled",
  "awaiting_manual",
] as const;
export type MessageState = (typeof MESSAGE_STATES)[number];

/**
 * Who caused a transition; the `transition_actor` enum is built from this list.
 * - `user`: the artist, through an explicit action in the UI.
 * - `worker`: a job in the worker process.
 * - `system`: the app acting on its own outside a job, such as the step that
 *   follows an approval or the opt-out check in the assisted queue.
 */
export const TRANSITION_ACTORS = ["user", "worker", "system"] as const;
export type TransitionActor = (typeof TRANSITION_ACTORS)[number];

/**
 * `automatic`: the worker delivers the message (email).
 * `assisted`: the artist delivers it on the platform and marks it as sent,
 * because SoundCloud, Trackstack, Instagram and WhatsApp let no app write to
 * someone first, and automating their websites would break their terms.
 */
export type DeliveryMode = "automatic" | "assisted";

// A Record, so adding a channel to the enum fails the typecheck until it is
// classified here.
const DELIVERY_MODES: Record<DeliveryChannel, DeliveryMode> = {
  email: "automatic",
  soundcloud: "assisted",
  trackstack: "assisted",
  instagram: "assisted",
  whatsapp: "assisted",
};

export function deliveryModeOf(channel: DeliveryChannel): DeliveryMode {
  return DELIVERY_MODES[channel];
}

export const MESSAGE_EVENTS = [
  "approve",
  "queue",
  "claim",
  "deliver",
  "requeue",
  "fail",
  "recover_stuck",
  "suppress",
  "cancel",
  "mark_sent",
  "reopen",
  "hold_for_release",
  "hold_for_audio",
  "hold_for_address",
] as const;
export type MessageEvent = (typeof MESSAGE_EVENTS)[number];

type Targets = Partial<Record<DeliveryMode, MessageState>>;

type EventRule = {
  actors: readonly TransitionActor[];
  from: Partial<Record<MessageState, Targets>>;
  /** Set when the event alone explains the transition; callers cannot replace it. */
  reason?: string;
};

/** Why a message is a draft again: its track, or one on its release, had nothing to play. */
export const NOTHING_TO_PLAY = "nothing_to_play";
/** Why an approved email is a draft again: the contact has another address now. */
export const ADDRESS_CHANGED = "address_changed";

const both = (to: MessageState): Targets => ({ automatic: to, assisted: to });

const RULES: Record<MessageEvent, EventRule> = {
  // The only way into `approved`, and only from `draft`, so every delivery,
  // a retry included, follows the artist's explicit approval of the final
  // text. Nothing is sent without it.
  approve: { actors: ["user"], from: { draft: both("approved") } },
  queue: {
    actors: ["system", "worker"],
    from: { approved: { automatic: "queued", assisted: "awaiting_manual" } },
  },
  // The repository claims with a compare-and-set on `queued`, so exactly one
  // worker wins (ADR-0003 §4).
  claim: { actors: ["worker"], from: { queued: { automatic: "sending" } } },
  deliver: { actors: ["worker"], from: { sending: { automatic: "sent" } } },
  // Only for an attempt that certainly never reached the SMTP server
  // (connection refused, a temporary error before the message was accepted).
  // Anything less certain is `fail` with `delivery_unknown`.
  requeue: { actors: ["worker"], from: { sending: { automatic: "queued" } } },
  fail: { actors: ["worker"], from: { sending: { automatic: "failed" } } },
  // A job that finds `sending` cannot know whether an earlier attempt reached
  // the server. Delivering twice is worse than asking the artist once.
  recover_stuck: {
    actors: ["worker"],
    from: { sending: { automatic: "failed" } },
    reason: "delivery_unknown",
  },
  // The last opt-out check before delivery: in the send job before the claim,
  // and when the artist copies an assisted message. The opt-out itself never
  // changes a state; this check makes sure a message that has not left yet
  // never does (ADR-0003 §6).
  suppress: {
    actors: ["worker", "system"],
    from: { queued: { automatic: "cancelled" }, awaiting_manual: { assisted: "cancelled" } },
    reason: "suppressed",
  },
  // `awaiting_manual` has not been sent yet, so the artist can drop it from
  // the assisted queue, for example when the recipient's inbox is closed.
  cancel: {
    actors: ["user"],
    from: {
      draft: both("cancelled"),
      approved: both("cancelled"),
      queued: { automatic: "cancelled" },
      awaiting_manual: { assisted: "cancelled" },
    },
  },
  // Assisted: the artist sent it on the platform. Email: after a
  // `delivery_unknown` failure, the artist found it in the Sent folder.
  mark_sent: {
    actors: ["user"],
    from: { awaiting_manual: { assisted: "sent" }, failed: { automatic: "sent" } },
  },
  // A retry, or undoing a cancel, goes back to `draft` and needs a new
  // approval. Nothing leaves `failed` or `cancelled` without the artist.
  reopen: {
    actors: ["user"],
    from: { failed: { automatic: "draft" }, cancelled: both("draft") },
  },
  // A release thank-you whose track is no longer out (Not out yet): back to
  // draft, text kept, so it needs a new approval once the track is out
  // again. The artist's undo moves it; the send job and the copy step move
  // one approved in a race with the undo.
  hold_for_release: {
    actors: ["user", "worker", "system"],
    from: {
      approved: both("draft"),
      queued: { automatic: "draft" },
      awaiting_manual: { assisted: "draft" },
    },
    reason: "track_not_out",
  },
  // The audio was taken away after the approval. The last look before
  // delivery, in the send job and at the copy step, puts the message back to
  // draft instead of sending someone an empty page. Only from the two states
  // in which nothing has left yet, so it can never lead to a second delivery.
  hold_for_audio: {
    actors: ["worker", "system"],
    from: { queued: { automatic: "draft" }, awaiting_manual: { assisted: "draft" } },
    reason: NOTHING_TO_PLAY,
  },
  // The artist corrected the contact after approving. The approval was for the
  // old address, so the email needs a new one. The send job looks once more.
  // By-hand channels open the contact's profile of today, so only email.
  hold_for_address: {
    actors: ["user", "worker"],
    from: { approved: { automatic: "draft" }, queued: { automatic: "draft" } },
    reason: ADDRESS_CHANGED,
  },
};

/** What a `message_transition` row needs, apart from the ids. */
export type TransitionRecord = {
  fromState: MessageState | null;
  toState: MessageState;
  actorKind: TransitionActor;
  reason: string | null;
};

export type TransitionRequest = {
  from: MessageState;
  event: MessageEvent;
  channel: DeliveryChannel;
  actor: TransitionActor;
  /**
   * Optional detail code for the log, such as an SMTP error class. It must
   * be a code, never copy or personal data. Events with a fixed reason only
   * accept that reason.
   */
  reason?: string;
};

export type TransitionRejection =
  /** The event never applies to this state. */
  | "invalid_from_state"
  /** The event applies to this state, but not on this channel. */
  | "invalid_for_channel"
  | "actor_not_allowed"
  | "invalid_reason";

export type TransitionResult =
  | { ok: true; to: MessageState; record: TransitionRecord }
  | { ok: false; reason: TransitionRejection };

// Reason codes end up in the timeline; this keeps addresses and free text out.
const REASON_CODE = /^[a-z][a-z0-9_]{0,63}$/;

/**
 * Decides one state change. The caller applies it with a compare-and-set on
 * `from` and writes `record` in the same transaction.
 */
export function transition(request: TransitionRequest): TransitionResult {
  const rule = RULES[request.event];
  const targets = rule.from[request.from];
  if (targets === undefined) return { ok: false, reason: "invalid_from_state" };
  const to = targets[deliveryModeOf(request.channel)];
  if (to === undefined) return { ok: false, reason: "invalid_for_channel" };
  if (!rule.actors.includes(request.actor)) return { ok: false, reason: "actor_not_allowed" };

  const reason = rule.reason ?? request.reason ?? null;
  const reasonIsValid =
    rule.reason === undefined
      ? reason === null || REASON_CODE.test(reason)
      : request.reason === undefined || request.reason === rule.reason;
  if (!reasonIsValid) return { ok: false, reason: "invalid_reason" };

  return {
    ok: true,
    to,
    record: { fromState: request.from, toState: to, actorKind: request.actor, reason },
  };
}

/** Every message starts as a draft; nothing is created already approved. */
export function creationRecord(actor: TransitionActor): TransitionRecord {
  return { fromState: null, toState: "draft", actorKind: actor, reason: null };
}

/**
 * Whether a message in this state has left, may have left, or will leave
 * without another decision by the artist. `failed` counts as a whole: its
 * delivery can be unknown. A Record, so a new state fails the typecheck until
 * it is classified here.
 */
const MAY_HAVE_GONE_OUT: Record<MessageState, boolean> = {
  draft: false,
  approved: true,
  queued: true,
  sending: true,
  sent: true,
  failed: true,
  cancelled: false,
  awaiting_manual: true,
};

/** What decides whether a message may still be deleted. */
export type DeliveryFacts = {
  state: MessageState;
  /**
   * An earlier attempt failed with `delivery_unknown`. The state alone
   * forgets it once the artist reopens the message.
   */
  deliveryWasUnknown: boolean;
  channel: DeliveryChannel;
  /** A listening token was issued for this message. */
  linkWasIssued: boolean;
};

/**
 * On an assisted channel the token is issued when the artist copies the
 * message, and from then on it may be in the person's inbox, whatever its
 * state says later. Email issues one for tries that certainly never left too,
 * so there it proves nothing; `deliveryWasUnknown` covers the uncertain ones.
 */
function wasCopied({ channel, linkWasIssued }: DeliveryFacts): boolean {
  return linkWasIssued && deliveryModeOf(channel) === "assisted";
}

/**
 * Whether this message is, or may be, in the person's inbox, so that they can
 * still use the links in it.
 */
export function mayHaveArrived(facts: DeliveryFacts): boolean {
  return (
    facts.state === "sent" ||
    facts.state === "sending" ||
    facts.deliveryWasUnknown ||
    wasCopied(facts)
  );
}

/**
 * Whether a recipient may be removed from a campaign, given all of their
 * messages. Removing deletes those messages, the listening link and its
 * plays, so not one of them may have reached the person.
 */
export function canRemoveRecipient(messages: readonly DeliveryFacts[]): boolean {
  return (
    messages.length > 0 &&
    messages.every(
      (facts) => !MAY_HAVE_GONE_OUT[facts.state] && !facts.deliveryWasUnknown && !wasCopied(facts),
    )
  );
}
