"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import type { FormState } from "@/lib/form";
import { requireAdmin } from "@/server/auth/admin";
import { setAlertsWanted } from "@/server/repositories/server-alerts";
import { sendTestAlert } from "@/server/services/server-alerts";

const wantedSchema = z.enum(["on", "off"]);

/** Turns the alert emails on or off for the admin who pressed the button. */
export async function saveAlertsWantedAction(formData: FormData): Promise<void> {
  const { user } = await requireAdmin();
  const wanted = wantedSchema.safeParse(formData.get("alerts"));
  // Only a changed form sends anything else; nothing is saved then.
  if (!wanted.success) return;
  await setAlertsWanted(user.id, wanted.data === "on");
  refresh();
}

/** Emails the admin who pressed the button, and nobody else. */
export async function sendTestAlertAction(): Promise<FormState> {
  const { user } = await requireAdmin();
  const result = await sendTestAlert(user.id);
  return result.ok
    ? { status: "saved" }
    : { status: "error", values: {}, fieldErrors: {}, formError: result.code };
}
