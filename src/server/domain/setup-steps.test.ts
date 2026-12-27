import { describe, expect, it } from "vitest";
import { setupStepStates } from "./setup-steps";

const KEYS = ["track", "email", "contacts", "write", "send"] as const;
type Key = (typeof KEYS)[number];

const states = (...done: Key[]) =>
  setupStepStates(KEYS.map((key) => ({ key, done: done.includes(key) })));
const nextOf = (...done: Key[]) =>
  states(...done)
    .filter((step) => step.state === "next")
    .map((step) => step.key);
const waitsOf = (...done: Key[]) =>
  Object.fromEntries(
    states(...done).flatMap((step) => (step.waitsFor ? [[step.key, step.waitsFor]] : [])),
  );

describe("setupStepStates", () => {
  it("has one next step at a time, in order", () => {
    expect(nextOf()).toEqual(["track"]);
    expect(nextOf("track")).toEqual(["email"]);
    expect(nextOf("track", "email")).toEqual(["contacts"]);
    expect(nextOf("track", "email", "contacts")).toEqual(["write"]);
    expect(nextOf("track", "email", "contacts", "write")).toEqual(["send"]);
  });

  it("goes on without email once there is somebody to send to by hand", () => {
    expect(nextOf("track", "contacts")).toEqual(["write"]);
    expect(nextOf("track", "contacts", "write")).toEqual(["send"]);
    expect(nextOf("contacts")).toEqual(["track"]);
  });

  it("says what comes first, and never that email does", () => {
    expect(waitsOf()).toEqual({ write: "track", send: "track" });
    expect(waitsOf("track")).toEqual({ write: "contacts", send: "contacts" });
    expect(waitsOf("track", "contacts")).toEqual({ send: "write" });
    expect(waitsOf("track", "contacts", "write")).toEqual({});
  });

  it("goes on to sending when the track or the person was archived after writing", () => {
    expect(nextOf("write")).toEqual(["send"]);
    expect(waitsOf("write")).toEqual({});
  });

  it("puts missing audio before sending a message that is already written", () => {
    const steps = setupStepStates([
      { key: "audio", done: false },
      { key: "email", done: false },
      { key: "contacts", done: true },
      { key: "write", done: true },
      { key: "send", done: false },
    ]);
    expect(steps.map((step) => [step.key, step.state, step.waitsFor])).toEqual([
      ["audio", "next", null],
      ["email", "later", null],
      ["contacts", "done", null],
      ["write", "done", null],
      ["send", "later", "audio"],
    ]);
  });

  it("works with another first step, such as adding audio", () => {
    const steps = setupStepStates([
      { key: "audio", done: false },
      { key: "contacts", done: true },
      { key: "write", done: false },
    ]);
    expect(steps.map((step) => [step.state, step.waitsFor])).toEqual([
      ["next", null],
      ["done", null],
      ["later", "audio"],
    ]);
  });
});
