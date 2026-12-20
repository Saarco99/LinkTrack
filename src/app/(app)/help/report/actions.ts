"use server";

import { refresh } from "next/cache";
import { fieldErrorsOf, readForm, type FormState } from "@/lib/form";
import { env } from "@/lib/env";
import { requireMember } from "@/server/auth/session";
import { TICKET_FIELDS, ticketInputSchema } from "@/server/domain/support-tickets";
import { createTicket } from "@/server/repositories/support-tickets";

/** Sends a problem report to the people who run this site. */
export async function submitTicketAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const { user, membership } = await requireMember();
  const { values, input } = readForm(formData, TICKET_FIELDS);
  const parsed = ticketInputSchema.safeParse(input);
  if (!parsed.success) return { status: "error", values, fieldErrors: fieldErrorsOf(parsed.error) };
  const created = await createTicket({
    workspaceId: membership.workspaceId,
    userId: user.id,
    ticket: parsed.data,
    appVersion: env().APP_VERSION ?? null,
  });
  if (!created.ok) return { status: "error", values, fieldErrors: {}, formError: created.error };
  refresh();
  return { status: "saved" };
}
