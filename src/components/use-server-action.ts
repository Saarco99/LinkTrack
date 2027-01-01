import { useActionState, useCallback, useState } from "react";
import { askServer } from "@/components/press-notice";
import { reachServer } from "@/lib/reach-server";
import { keepFields, rememberForm } from "@/lib/sent-form";

/**
 * useActionState for a Server Action, without its trap: an action that gets no
 * answer, such as on a phone without a connection, does not replace the page
 * with an error. The state stays as it was, the form keeps its fields, and the
 * area's `PressNotice` says it in one line.
 *
 * The fourth value is true after such a press. A form that says "Saved" hides
 * that then, because it was about the press before. With `quiet`, the form
 * says it itself, from that value or from `onSettled`, and the line stays away.
 */
export function useServerAction<State>(
  action: (state: Awaited<State>, formData: FormData) => State | Promise<State>,
  initial: Awaited<State>,
  { quiet = false, onSettled }: { quiet?: boolean; onSettled?: (reached: boolean) => void } = {},
): [Awaited<State>, (formData: FormData) => void, boolean, boolean] {
  const [notReached, setNotReached] = useState(false);
  const ask = async (previous: Awaited<State>, formData: FormData): Promise<Awaited<State>> => {
    const result = await (quiet ? reachServer : askServer)(() => action(previous, formData));
    setNotReached(!result.reached);
    onSettled?.(result.reached);
    if (result.reached) return result.answer as Awaited<State>;
    keepFields(formData);
    return previous;
  };
  const isServer = typeof window === "undefined";
  const [state, dispatch, pending] = useActionState<State, FormData>(
    // The server puts the action itself into the page, so that the form also
    // works before the page is ready, and without JavaScript.
    isServer ? action : (ask as typeof action),
    initial,
  );
  const send = useCallback(
    (formData: FormData) => {
      rememberForm(formData);
      dispatch(formData);
    },
    [dispatch],
  );
  return [state, isServer ? dispatch : send, pending, notReached];
}
