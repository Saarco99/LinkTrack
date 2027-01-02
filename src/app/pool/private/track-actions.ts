"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { fieldErrorsOf, readForm, type FieldErrors } from "@/lib/form";
import { findPrivatePools, requirePrivatePools } from "@/server/auth/session";
import { privateDownloadsSchema } from "@/server/domain/pool-download";
import type { FullTrackAccess } from "@/server/domain/pool-full-track";
import { countNew, type InboxCount } from "@/server/services/pool-news";
import { whyNoPrivateDownload } from "@/server/services/private-pool-downloads";
import {
  addTrackToPrivatePool,
  markPrivateTracksSeen,
  setPrivateLike,
  takeTrackOut,
  type AddTrackResult,
} from "@/server/services/private-pool-tracks";

const idSchema = z.uuid();
const areIds = (...ids: string[]) => ids.every((id) => idSchema.safeParse(id).success);

const addTrackSchema = z.object({
  track: z.uuid({ error: "required" }),
  // The version of the text they read. Whoever agreed to an older one is told so.
  rights: z
    .string({ error: "required" })
    .regex(/^\d{1,5}$/, { error: "required" })
    .transform(Number),
  downloads: privateDownloadsSchema,
});

export type AddTrackProblem = Extract<AddTrackResult, { ok: false }>["code"];
export type AddTrackState =
  | { status: "idle" }
  | {
      status: "error";
      values: { track: string; rights: string; downloads: string };
      fieldErrors: FieldErrors;
      problem: AddTrackProblem | null;
    };

/** "Add to the pool": the artist chose one of their tracks and agreed to the statement. */
export async function addTrackAction(
  poolId: string,
  _previous: AddTrackState,
  formData: FormData,
): Promise<AddTrackState> {
  const { user, membership } = await requirePrivatePools();
  const { values } = readForm(formData, ["track", "rights", "downloads"]);
  const refused = (problem: AddTrackProblem | null, fieldErrors: FieldErrors = {}) =>
    ({
      status: "error",
      values: {
        track: values.track ?? "",
        rights: values.rights ?? "",
        downloads: values.downloads ?? "",
      },
      fieldErrors,
      problem,
    }) as const;
  const parsed = addTrackSchema.safeParse(values);
  if (!parsed.success) return refused(null, fieldErrorsOf(parsed.error));
  const result: AddTrackResult =
    membership && areIds(poolId)
      ? await addTrackToPrivatePool({
          workspaceId: membership.workspaceId,
          userId: user.id,
          poolId,
          trackId: parsed.data.track,
          statementVersion: parsed.data.rights,
          downloadFile: parsed.data.downloads,
        })
      : { ok: false, code: "not_allowed" };
  if (!result.ok) {
    // What can be chosen has changed since the page came.
    refresh();
    return refused(result.code);
  }
  redirect(`/pool/private/${poolId}?added=${parsed.data.track}`);
}

/** Each of these answers false when it changed nothing, and the page is read again either way. */
export async function takeTrackOutAction(poolId: string, placeId: string): Promise<boolean> {
  const person = await findPrivatePools();
  const done =
    person !== null &&
    areIds(poolId, placeId) &&
    (await takeTrackOut({ userId: person.user.id, poolId, placeId }));
  refresh();
  return done;
}

/** They have the list in front of them, up to this track. Answers what is new now, without a new page. */
export async function seenTracksAction(
  poolId: string,
  newestId: string,
): Promise<InboxCount | null> {
  const person = await findPrivatePools();
  if (!person || !areIds(poolId, newestId)) return null;
  const { user, membership } = person;
  await markPrivateTracksSeen({ userId: user.id, poolId, newestId });
  return countNew({ userId: user.id, workspaceId: membership?.workspaceId ?? null });
}

export async function likeTrackAction(placeId: string, liked: boolean): Promise<boolean> {
  const person = await findPrivatePools();
  const done =
    person !== null &&
    areIds(placeId) &&
    (await setPrivateLike({
      userId: person.user.id,
      placeId,
      liked: z.boolean().parse(liked),
    }));
  refresh();
  return done;
}

/** Why a download did not start: about their own account, or null when the track gives them none. */
export async function privateDownloadAccessAction(
  placeId: string,
): Promise<FullTrackAccess | null> {
  const person = await findPrivatePools();
  return person && areIds(placeId) ? whyNoPrivateDownload(person.user.id, placeId) : null;
}
