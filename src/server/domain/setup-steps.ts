/** One step of the "Send your first track" checklist on Home, in the order it is shown. */
export interface SetupStep {
  key: string;
  done: boolean;
}

/** `next` is the one to do now; `later` can wait, or has to when `waitsFor` is set. */
export type SetupStepState = "done" | "next" | "later";

/** Email is optional: without it, a campaign is sent by hand. */
const OPTIONAL = "email";

/** A track was added, but none has audio yet: until one does, nothing can be approved. */
const SILENT = "audio";

/**
 * Marks the one next step of the checklist, and says which step has to come
 * before one that cannot be done yet. A message needs a track and a person,
 * and sending needs a message; the steps before those can be done in any order.
 */
export function setupStepStates<Step extends SetupStep>(
  steps: readonly Step[],
): (Step & { state: SetupStepState; waitsFor: Step["key"] | null })[] {
  const isDone = (key: string) => steps.some((step) => step.key === key && step.done);
  const open = steps.filter((step) => !step.done);
  // A written message has its track and its person, even if they were archived since.
  const readyToSend = isDone("write") && !open.some((step) => step.key === SILENT);
  const next = readyToSend
    ? open.find((step) => step.key === "send")
    : // Whoever added a person without connecting email goes on without it.
      open.find((step) => step.key !== OPTIONAL || !isDone("contacts"));
  const missing = open.find((step) => step.key !== OPTIONAL);
  return steps.map((step) => ({
    ...step,
    state: step.done ? "done" : step === next ? "next" : "later",
    waitsFor:
      (step.key === "write" || step.key === "send") &&
      !step.done &&
      step !== next &&
      missing &&
      missing !== step
        ? missing.key
        : null,
  }));
}
