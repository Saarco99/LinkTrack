"use client";

import type { ComponentProps } from "react";
import { askServer } from "@/components/press-notice";
import { keepFields, rememberForm } from "@/lib/sent-form";

/**
 * A form whose Server Action gives no answer to show, such as a single button
 * on a page from the server. Without a connection the page stays, and the
 * area's `PressNotice` says it. A form that shows an answer: `useServerAction`.
 */
export function ActionForm({
  action,
  ...props
}: Omit<ComponentProps<"form">, "action"> & {
  /** With any ids already bound, on the server (see FormAction). */
  action: (formData: FormData) => Promise<void>;
}) {
  const send = async (formData: FormData) => {
    rememberForm(formData);
    const result = await askServer(() => action(formData));
    if (!result.reached) keepFields(formData);
  };
  // The server puts the action itself into the page, as in useServerAction.
  return <form {...props} action={typeof window === "undefined" ? action : send} />;
}
