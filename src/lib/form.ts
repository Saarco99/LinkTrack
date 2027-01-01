import type { FormEvent } from "react";
import type { z } from "zod";

export type FormValues = Record<string, string>;
/** Field name → error code; the form translates the code. */
export type FieldErrors = Record<string, string>;

export type FormState =
  | { status: "idle" }
  | { status: "saved" }
  | { status: "error"; values: FormValues; fieldErrors: FieldErrors; formError?: string };

export const idleFormState: FormState = { status: "idle" };

/**
 * A Server Action for useServerAction, with any ids already bound. Bind them in
 * the Server Component that renders the form, never in the Client Component:
 * React binds again on every render there, and after a form sent before the
 * page is ready (or without JavaScript) its server render waits for that new
 * binding forever, so the request never gets an answer.
 */
export type FormAction<State = FormState> = (state: State, formData: FormData) => Promise<State>;

/**
 * Reads the named text fields. Values are trimmed and blank ones dropped, so
 * Zod treats them as missing. `values` keeps what was typed, so a form that
 * failed validation can show it again (React resets forms after an action).
 */
export function readForm(
  formData: FormData,
  names: readonly string[],
): { values: FormValues; input: Record<string, string> } {
  const values: FormValues = {};
  const input: Record<string, string> = {};
  for (const name of names) {
    const raw = formData.get(name);
    if (typeof raw !== "string") continue;
    values[name] = raw;
    const trimmed = raw.trim();
    if (trimmed !== "") input[name] = trimmed;
  }
  return { values, input };
}

/** The first error code for each top-level field. */
export function fieldErrorsOf(error: z.ZodError): FieldErrors {
  const errors: FieldErrors = {};
  for (const issue of error.issues) {
    const field = issue.path[0];
    if (typeof field === "string" && !(field in errors)) errors[field] = issue.message;
  }
  return errors;
}

/**
 * Call from the onSubmit of a form that also has `action={send}`. Once the
 * page is ready this sends the form by hand, so React neither runs the action
 * nor resets the form, which would empty the fields after an error. A press
 * made before then has no onSubmit to run: React keeps it for the action and
 * runs that once the page is ready. Without the action the browser would send
 * a plain GET instead, with what was typed in the address.
 */
export function sendByHand(
  event: FormEvent<HTMLFormElement>,
  send: (formData: FormData) => unknown,
): void {
  event.preventDefault();
  void send(new FormData(event.currentTarget));
}
