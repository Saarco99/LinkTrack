"use server";

import { refresh } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { env } from "@/lib/env";
import { fieldErrorsOf, readForm, type FormState } from "@/lib/form";
import { requireAdmin } from "@/server/auth/admin";
import { TICKET_UPDATE_FIELDS, ticketUpdateSchema } from "@/server/domain/support-tickets";
import { updateTicket } from "@/server/repositories/support-tickets";
import { composeTicketAnsweredEmail, sendSystemEmail } from "@/server/services/system-mail";

const ticketIdSchema = z.uuid();

/** Saves an answer and a status. A new answer also gets a short email to the artist. */
export async function updateTicketAction(
  ticketId: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const { user } = await requireAdmin();
  const { values, input } = readForm(formData, TICKET_UPDATE_FIELDS);
  if (!ticketIdSchema.safeParse(ticketId).success) {
    return { status: "error", values, fieldErrors: {}, formError: "not_found" };
  }
  const parsed = ticketUpdateSchema.safeParse(input);
  if (!parsed.success) return { status: "error", values, fieldErrors: fieldErrorsOf(parsed.error) };
  const result = await updateTicket({ ticketId, actorUserId: user.id, update: parsed.data });
  if (!result.ok) {
    return result.error === "reply_required"
      ? { status: "error", values, fieldErrors: { reply: result.error } }
      : { status: "error", values, fieldErrors: {}, formError: result.error };
  }
  if (result.replyChanged) {
    const url = new URL("/help/report", env().APP_URL).toString();
    // Best effort, after the response: the answer is in the app either way.
    after(() =>
      sendSystemEmail(
        result.to,
        composeTicketAnsweredEmail({ name: result.to.name, url }),
        "ticketAnswered",
      ),
    );
  }
  refresh();
  return { status: "saved" };
}
