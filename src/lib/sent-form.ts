/**
 * React empties a form after its action, also when the action failed. A form
 * whose press never got an answer keeps what was typed and chosen instead.
 */

const formOf = new WeakMap<FormData, HTMLFormElement>();
/** Forms that refuse their next reset, and how to end that. */
const keeping = new WeakMap<HTMLFormElement, () => void>();

/** Call while the action of a form starts: React does that within the submit event. */
export function rememberForm(formData: FormData): void {
  const { event } = window;
  const form = event?.type === "submit" ? event.target : null;
  if (!(form instanceof HTMLFormElement)) return;
  // One that is sent by hand gets no reset, and would still refuse a later one.
  keeping.get(form)?.();
  formOf.set(formData, form);
}

/** Call before the action of a form ends: its fields then stay as they are. */
export function keepFields(formData: FormData): void {
  const form = formOf.get(formData);
  if (!form) return;
  const stop = () => {
    form.removeEventListener("reset", refuse);
    keeping.delete(form);
  };
  const refuse = (event: Event) => {
    event.preventDefault();
    stop();
  };
  form.addEventListener("reset", refuse);
  keeping.set(form, stop);
}
