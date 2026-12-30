import { describe, expect, it } from "vitest";
import { messageState, transitionActor } from "@/server/db/schema/campaigns";
import { type DeliveryChannel, deliveryChannel } from "@/server/db/schema/contacts";
import {
  type DeliveryFacts,
  MESSAGE_EVENTS,
  MESSAGE_STATES,
  type MessageEvent,
  type MessageState,
  TRANSITION_ACTORS,
  type TransitionActor,
  canRemoveRecipient,
  creationRecord,
  deliveryModeOf,
  mayHaveArrived,
  transition,
} from "./message-state";

const X = "invalid_from_state";
const C = "invalid_for_channel";
type Expected = MessageState | typeof X | typeof C;

/**
 * The full transition table, written out by hand: [email, assisted]. The
 * Record types make the typecheck fail when a state or event is added
 * without a row or column here, and the tests below fail at runtime too.
 */
const TABLE: Record<MessageState, Record<MessageEvent, readonly [Expected, Expected]>> = {
  draft: {
    approve: ["approved", "approved"],
    queue: [X, X],
    claim: [X, X],
    deliver: [X, X],
    requeue: [X, X],
    fail: [X, X],
    recover_stuck: [X, X],
    suppress: [X, X],
    cancel: ["cancelled", "cancelled"],
    mark_sent: [X, X],
    reopen: [X, X],
    hold_for_release: [X, X],
    hold_for_audio: [X, X],
    hold_for_address: [X, X],
  },
  approved: {
    approve: [X, X],
    queue: ["queued", "awaiting_manual"],
    claim: [X, X],
    deliver: [X, X],
    requeue: [X, X],
    fail: [X, X],
    recover_stuck: [X, X],
    suppress: [X, X],
    cancel: ["cancelled", "cancelled"],
    mark_sent: [X, X],
    reopen: [X, X],
    hold_for_release: ["draft", "draft"],
    hold_for_audio: [X, X],
    hold_for_address: ["draft", C],
  },
  queued: {
    approve: [X, X],
    queue: [X, X],
    claim: ["sending", C],
    deliver: [X, X],
    requeue: [X, X],
    fail: [X, X],
    recover_stuck: [X, X],
    suppress: ["cancelled", C],
    cancel: ["cancelled", C],
    mark_sent: [X, X],
    reopen: [X, X],
    hold_for_release: ["draft", C],
    hold_for_audio: ["draft", C],
    hold_for_address: ["draft", C],
  },
  sending: {
    approve: [X, X],
    queue: [X, X],
    claim: [X, X],
    deliver: ["sent", C],
    requeue: ["queued", C],
    fail: ["failed", C],
    recover_stuck: ["failed", C],
    suppress: [X, X],
    cancel: [X, X],
    mark_sent: [X, X],
    reopen: [X, X],
    hold_for_release: [X, X],
    hold_for_audio: [X, X],
    hold_for_address: [X, X],
  },
  sent: {
    approve: [X, X],
    queue: [X, X],
    claim: [X, X],
    deliver: [X, X],
    requeue: [X, X],
    fail: [X, X],
    recover_stuck: [X, X],
    suppress: [X, X],
    cancel: [X, X],
    mark_sent: [X, X],
    reopen: [X, X],
    hold_for_release: [X, X],
    hold_for_audio: [X, X],
    hold_for_address: [X, X],
  },
  failed: {
    approve: [X, X],
    queue: [X, X],
    claim: [X, X],
    deliver: [X, X],
    requeue: [X, X],
    fail: [X, X],
    recover_stuck: [X, X],
    suppress: [X, X],
    cancel: [X, X],
    mark_sent: ["sent", C],
    reopen: ["draft", C],
    hold_for_release: [X, X],
    hold_for_audio: [X, X],
    hold_for_address: [X, X],
  },
  cancelled: {
    approve: [X, X],
    queue: [X, X],
    claim: [X, X],
    deliver: [X, X],
    requeue: [X, X],
    fail: [X, X],
    recover_stuck: [X, X],
    suppress: [X, X],
    cancel: [X, X],
    mark_sent: [X, X],
    reopen: ["draft", "draft"],
    hold_for_release: [X, X],
    hold_for_audio: [X, X],
    hold_for_address: [X, X],
  },
  awaiting_manual: {
    approve: [X, X],
    queue: [X, X],
    claim: [X, X],
    deliver: [X, X],
    requeue: [X, X],
    fail: [X, X],
    recover_stuck: [X, X],
    suppress: [C, "cancelled"],
    cancel: [C, "cancelled"],
    mark_sent: [C, "sent"],
    reopen: [X, X],
    hold_for_release: [C, "draft"],
    hold_for_audio: [C, "draft"],
    hold_for_address: [X, X],
  },
};

const ACTORS: Record<MessageEvent, readonly TransitionActor[]> = {
  approve: ["user"],
  queue: ["system", "worker"],
  claim: ["worker"],
  deliver: ["worker"],
  requeue: ["worker"],
  fail: ["worker"],
  recover_stuck: ["worker"],
  suppress: ["worker", "system"],
  cancel: ["user"],
  mark_sent: ["user"],
  reopen: ["user"],
  hold_for_release: ["user", "worker", "system"],
  hold_for_audio: ["worker", "system"],
  hold_for_address: ["user", "worker"],
};

const COLUMN: Record<DeliveryChannel, 0 | 1> = {
  email: 0,
  soundcloud: 1,
  trackstack: 1,
  instagram: 1,
  whatsapp: 1,
};

const CHANNELS = deliveryChannel.enumValues;

const allRequests = MESSAGE_STATES.flatMap((from) =>
  MESSAGE_EVENTS.flatMap((event) =>
    CHANNELS.flatMap((channel) =>
      TRANSITION_ACTORS.map((actor) => ({ from, event, channel, actor })),
    ),
  ),
);

describe("the lists", () => {
  it("are the database enums", () => {
    expect(messageState.enumValues).toEqual(MESSAGE_STATES);
    expect(transitionActor.enumValues).toEqual(TRANSITION_ACTORS);
  });

  it("are all covered by the table", () => {
    expect(Object.keys(TABLE).sort()).toEqual([...MESSAGE_STATES].sort());
    for (const row of Object.values(TABLE)) {
      expect(Object.keys(row).sort()).toEqual([...MESSAGE_EVENTS].sort());
    }
    expect(Object.keys(ACTORS).sort()).toEqual([...MESSAGE_EVENTS].sort());
    expect(Object.keys(COLUMN).sort()).toEqual([...CHANNELS].sort());
  });
});

describe("deliveryModeOf", () => {
  it("sends email automatically and the other channels through the assisted queue", () => {
    expect(deliveryModeOf("email")).toBe("automatic");
    expect(deliveryModeOf("soundcloud")).toBe("assisted");
    expect(deliveryModeOf("trackstack")).toBe("assisted");
    expect(deliveryModeOf("instagram")).toBe("assisted");
  });
});

describe("transition, every combination", () => {
  describe.each(MESSAGE_STATES)("from %s", (from) => {
    it.each(
      MESSAGE_EVENTS.flatMap((event) => CHANNELS.map((channel) => [event, channel] as const)),
    )("%s on %s", (event, channel) => {
      const expected = TABLE[from][event][COLUMN[channel]];
      for (const actor of TRANSITION_ACTORS) {
        const result = transition({ from, event, channel, actor });
        if (expected === X || expected === C) {
          expect(result, actor).toEqual({ ok: false, reason: expected });
        } else if (ACTORS[event].includes(actor)) {
          expect(result, actor).toMatchObject({ ok: true, to: expected });
        } else {
          expect(result, actor).toEqual({ ok: false, reason: "actor_not_allowed" });
        }
      }
    });
  });
});

describe("transition, invariants", () => {
  const accepted = allRequests.flatMap((request) => {
    const result = transition(request);
    return result.ok ? [{ request, to: result.to }] : [];
  });

  it("never leaves sent", () => {
    expect(accepted.filter(({ request }) => request.from === "sent")).toEqual([]);
  });

  it("leaves failed and cancelled only on an artist's action", () => {
    const exits = accepted.filter(({ request }) => ["failed", "cancelled"].includes(request.from));
    expect(exits.length).toBeGreaterThan(0);
    expect(exits.every(({ request }) => request.actor === "user")).toBe(true);
  });

  it("reaches approved only when the artist approves a draft", () => {
    const approvals = accepted.filter(({ to }) => to === "approved");
    expect(approvals.length).toBeGreaterThan(0);
    for (const { request } of approvals) {
      expect(request).toMatchObject({ from: "draft", event: "approve", actor: "user" });
    }
  });

  it("retries a failed email only through draft and a new approval", () => {
    const retry = transition({ from: "failed", event: "reopen", channel: "email", actor: "user" });
    expect(retry).toMatchObject({ ok: true, to: "draft" });
    expect(
      transition({ from: "draft", event: "approve", channel: "email", actor: "user" }),
    ).toMatchObject({ ok: true, to: "approved" });
  });

  it("claims only from queued, so a message found in sending is never sent again", () => {
    const claims = accepted.filter(({ to }) => to === "sending");
    expect(claims.length).toBeGreaterThan(0);
    for (const { request } of claims) {
      expect(request).toMatchObject({ from: "queued", event: "claim", channel: "email" });
    }
  });

  it("keeps assisted messages away from the worker's states", () => {
    const assisted = accepted.filter(({ request }) => request.channel !== "email");
    for (const { request, to } of assisted) {
      expect(["queued", "sending", "failed"]).not.toContain(request.from);
      expect(["queued", "sending", "failed"]).not.toContain(to);
    }
  });
});

describe("transition records", () => {
  it("describe the change for the log", () => {
    expect(
      transition({ from: "draft", event: "approve", channel: "email", actor: "user" }),
    ).toEqual({
      ok: true,
      to: "approved",
      record: { fromState: "draft", toState: "approved", actorKind: "user", reason: null },
    });
  });

  it("mark a message found in sending as delivery_unknown", () => {
    expect(
      transition({ from: "sending", event: "recover_stuck", channel: "email", actor: "worker" }),
    ).toEqual({
      ok: true,
      to: "failed",
      record: {
        fromState: "sending",
        toState: "failed",
        actorKind: "worker",
        reason: "delivery_unknown",
      },
    });
  });

  it("mark a suppressed message as suppressed on every channel", () => {
    for (const [from, channel, actor] of [
      ["queued", "email", "worker"],
      ["awaiting_manual", "soundcloud", "system"],
      ["awaiting_manual", "trackstack", "system"],
    ] as const) {
      expect(transition({ from, event: "suppress", channel, actor })).toMatchObject({
        ok: true,
        to: "cancelled",
        record: { reason: "suppressed" },
      });
    }
  });

  it("mark a message held back for its release as track_not_out", () => {
    for (const [from, channel, actor] of [
      ["approved", "email", "user"],
      ["queued", "email", "worker"],
      ["awaiting_manual", "soundcloud", "system"],
    ] as const) {
      expect(transition({ from, event: "hold_for_release", channel, actor })).toMatchObject({
        ok: true,
        to: "draft",
        record: { reason: "track_not_out" },
      });
    }
  });

  it("mark a message held back because its track lost its audio", () => {
    for (const [from, channel, actor] of [
      ["queued", "email", "worker"],
      ["awaiting_manual", "soundcloud", "system"],
    ] as const) {
      expect(transition({ from, event: "hold_for_audio", channel, actor })).toMatchObject({
        ok: true,
        to: "draft",
        record: { reason: "nothing_to_play" },
      });
    }
  });

  it("keep a caller's detail code", () => {
    expect(
      transition({
        from: "sending",
        event: "fail",
        channel: "email",
        actor: "worker",
        reason: "smtp_rejected",
      }),
    ).toMatchObject({ ok: true, record: { reason: "smtp_rejected" } });
  });

  it("refuse a fixed reason being replaced", () => {
    expect(
      transition({
        from: "sending",
        event: "recover_stuck",
        channel: "email",
        actor: "worker",
        reason: "smtp_rejected",
      }),
    ).toEqual({ ok: false, reason: "invalid_reason" });
    expect(
      transition({
        from: "sending",
        event: "recover_stuck",
        channel: "email",
        actor: "worker",
        reason: "delivery_unknown",
      }),
    ).toMatchObject({ ok: true, record: { reason: "delivery_unknown" } });
  });

  it.each(["", "Rejected", "dj@example.com", "smtp rejected", "5xx", "a".repeat(65)])(
    "refuse %j as a reason code",
    (reason) => {
      expect(
        transition({ from: "sending", event: "fail", channel: "email", actor: "worker", reason }),
      ).toEqual({ ok: false, reason: "invalid_reason" });
    },
  );

  it("start every message as a draft", () => {
    expect(creationRecord("user")).toEqual({
      fromState: null,
      toState: "draft",
      actorKind: "user",
      reason: null,
    });
  });
});

describe("mayHaveArrived", () => {
  const facts = (more: Partial<DeliveryFacts>): DeliveryFacts => ({
    state: "draft",
    deliveryWasUnknown: false,
    channel: "email",
    linkWasIssued: false,
    ...more,
  });

  it("counts a message sent or being sent, not one that never left", () => {
    expect(MESSAGE_STATES.filter((state) => mayHaveArrived(facts({ state }))).sort()).toEqual([
      "sending",
      "sent",
    ]);
  });

  it("counts an unknown delivery and a copied message, not a refused email", () => {
    expect(mayHaveArrived(facts({ state: "failed", deliveryWasUnknown: true }))).toBe(true);
    expect(mayHaveArrived(facts({ channel: "soundcloud", linkWasIssued: true }))).toBe(true);
    expect(mayHaveArrived(facts({ state: "failed", linkWasIssued: true }))).toBe(false);
  });
});

describe("canRemoveRecipient", () => {
  const facts = (state: MessageState, more: Partial<DeliveryFacts> = {}): DeliveryFacts => ({
    state,
    deliveryWasUnknown: false,
    channel: "email",
    linkWasIssued: false,
    ...more,
  });

  it("allows it only while every message is a draft or cancelled", () => {
    const allowed = MESSAGE_STATES.filter((state) => canRemoveRecipient([facts(state)]));
    expect(allowed).toEqual(["draft", "cancelled"]);
    expect(canRemoveRecipient([facts("cancelled"), facts("draft")])).toBe(true);
  });

  it("looks at every message, not only one of them", () => {
    expect(canRemoveRecipient([facts("sent"), facts("draft")])).toBe(false);
    expect(canRemoveRecipient([facts("cancelled"), facts("sent")])).toBe(false);
  });

  it("remembers a delivery that may have arrived", () => {
    expect(canRemoveRecipient([facts("draft", { deliveryWasUnknown: true })])).toBe(false);
    expect(canRemoveRecipient([facts("cancelled", { deliveryWasUnknown: true })])).toBe(false);
  });

  it("counts a copied message as one they may have, on assisted channels only", () => {
    for (const channel of deliveryChannel.enumValues) {
      for (const state of ["draft", "cancelled"] as const) {
        expect(canRemoveRecipient([facts(state, { channel })])).toBe(true);
        expect(canRemoveRecipient([facts(state, { channel, linkWasIssued: true })])).toBe(
          channel === "email",
        );
      }
    }
  });

  it("refuses a recipient without messages", () => {
    expect(canRemoveRecipient([])).toBe(false);
  });
});
