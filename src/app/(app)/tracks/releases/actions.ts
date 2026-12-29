"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { fieldErrorsOf, readForm, type FormState, type FormValues } from "@/lib/form";
import { requireMember } from "@/server/auth/session";
import { releaseInputSchema } from "@/server/domain/releases";
import { rewriteSharedDrafts } from "@/server/repositories/campaigns";
import {
  createRelease,
  setReleaseArchived,
  updateRelease,
  type SaveReleaseResult,
} from "@/server/repositories/releases";

// Bound ids come back from the browser, so they are checked like any input.
const idSchema = z.uuid();
// What the artist agreed to. Anything else is no answer, so they are asked.
const agreedPeopleSchema = z.coerce.number().int().min(0).catch(0);

export type ReleaseFormState =
  | FormState
  /**
   * Not saved yet: people wait for a message with this release, and these new
   * tracks have nothing to play. `trackIds` is the list the question is about.
   */
  | {
      status: "confirm";
      values: FormValues;
      people: number;
      silent: string[];
      trackIds: string[];
    };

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
  _previous: ReleaseFormState,
  formData: FormData,
): Promise<ReleaseFormState> {
  const { membership } = await requireMember();
  const { values, parsed } = readRelease(formData);
  if (!parsed.success) return { status: "error", values, fieldErrors: fieldErrorsOf(parsed.error) };
  const created = await createRelease(membership.workspaceId, parsed.data);
  if (!created.ok) return failed(values, created.error);
  redirect(`/tracks/releases/${created.id}?created=1`);
}

export async function updateReleaseAction(
  releaseId: string,
  _previous: ReleaseFormState,
  formData: FormData,
): Promise<ReleaseFormState> {
  const { membership } = await requireMember();
  const { values, parsed } = readRelease(formData);
  if (!idSchema.safeParse(releaseId).success) return failed(values, "not_found");
  if (!parsed.success) return { status: "error", values, fieldErrors: fieldErrorsOf(parsed.error) };
  const updated = await updateRelease(
    membership.workspaceId,
    releaseId,
    parsed.data,
    agreedPeopleSchema.parse(formData.get("agreedPeople")),
  );
  if (!updated.ok && updated.error === "people_wait") {
    const { people, silent } = updated;
    return { status: "confirm", values, people, silent, trackIds: parsed.data.trackIds };
  }
  if (!updated.ok) return failed(values, updated.error);
  await rewriteSharedDrafts(membership.workspaceId, { releaseId });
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
