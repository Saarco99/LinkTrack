"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { fieldErrorsOf, readForm, type FormState } from "@/lib/form";
import { requireMember } from "@/server/auth/session";
import { releaseInputSchema } from "@/server/domain/releases";
import {
  createRelease,
  setReleaseArchived,
  updateRelease,
  type SaveReleaseResult,
} from "@/server/repositories/releases";

// Bound ids come back from the browser, so they are checked like any input.
const idSchema = z.uuid();

function readRelease(formData: FormData) {
  const { values, input } = readForm(formData, ["title"]);
  const parsed = releaseInputSchema.safeParse({ ...input, trackIds: formData.getAll("trackId") });
  return { values, parsed };
}

function failed(
  values: Record<string, string>,
  error: Extract<SaveReleaseResult, { ok: false }>["error"],
): FormState {
  return {
    status: "error",
    values,
    fieldErrors: {},
    formError: error === "not_found" ? "notFound" : "trackUnavailable",
  };
}

export async function createReleaseAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const { membership } = await requireMember();
  const { values, parsed } = readRelease(formData);
  if (!parsed.success) return { status: "error", values, fieldErrors: fieldErrorsOf(parsed.error) };
  const created = await createRelease(membership.workspaceId, parsed.data);
  if (!created.ok) return failed(values, created.error);
  redirect(`/tracks/releases/${created.id}?created=1`);
}

export async function updateReleaseAction(
  releaseId: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const { membership } = await requireMember();
  const { values, parsed } = readRelease(formData);
  if (!idSchema.safeParse(releaseId).success) return failed(values, "not_found");
  if (!parsed.success) return { status: "error", values, fieldErrors: fieldErrorsOf(parsed.error) };
  const updated = await updateRelease(membership.workspaceId, releaseId, parsed.data);
  if (!updated.ok) return failed(values, updated.error);
  refresh();
  return { status: "saved" };
}

export async function setReleaseArchivedAction(
  releaseId: string,
  archived: boolean,
): Promise<void> {
  const { membership } = await requireMember();
  if (!idSchema.safeParse(releaseId).success || typeof archived !== "boolean") return;
  await setReleaseArchived(membership.workspaceId, releaseId, archived);
  refresh();
}
