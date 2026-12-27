import { useEffect, useRef, type RefObject } from "react";

/** What a refused form points at: a field, or a group of choices marked by hand. */
const WRONG = "[aria-invalid=true], [data-invalid]";

/**
 * After a refused form, moves to the first field that needs a change and shows
 * it with its label and its reason. The button is often far below that field,
 * so on a phone nothing seemed to happen. Without a wrong field, the message
 * about the whole form comes into view.
 *
 * Put the returned ref on the form; pass one when the form already has it.
 */
export function useFirstError(
  state: { status: string },
  given?: RefObject<HTMLFormElement | null>,
): RefObject<HTMLFormElement | null> {
  const own = useRef<HTMLFormElement>(null);
  const form = given ?? own;
  // A page Next.js kept hidden runs its effects again when it comes back.
  const handled = useRef(state);
  useEffect(() => {
    if (handled.current === state) return;
    handled.current = state;
    if (state.status !== "error") return;
    const field = form.current?.querySelector<HTMLElement>(WRONG);
    field?.focus({ preventScroll: true });
    // The middle of the screen is clear of the header and the bar at the bottom.
    (field ?? form.current?.querySelector("[role=alert]"))?.scrollIntoView({ block: "center" });
  }, [form, state]);
  return form;
}
