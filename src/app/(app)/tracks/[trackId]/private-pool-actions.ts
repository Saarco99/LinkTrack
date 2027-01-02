"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { requireMember } from "@/server/auth/session";
import { privateDownloadsSchema } from "@/server/domain/pool-download";
import { setPrivateDownloads } from "@/server/services/private-pool-downloads";
import { takeOwnTrackOut } from "@/server/services/private-pool-tracks";

import type { SavedState } from "./pool-actions";

const idsSchema = z.object({ trackId: z.uuid(), poolId: z.uuid() });

/**
 * Takes a track out of a private pool from its own page. It asks for nothing
 * but the workspace, so it also works for a pool that the artist cannot open
 * any more, and while private pools are off. False when it was out already.
 */
export async function takeOutOfPrivatePoolAction(
  trackId: string,
  poolId: string,
): Promise<boolean> {
  const { membership } = await requireMember();
  const ids = idsSchema.safeParse({ trackId, poolId });
  const done =
    ids.success && (await takeOwnTrackOut({ workspaceId: membership.workspaceId, ...ids.data }));
  refresh();
  return done;
}

/** Whether people in that pool may download the track. Like taking it out, it needs only the workspace. */
export async function savePrivateDownloadsAction(
  trackId: string,
  poolId: string,
  _state: SavedState,
  formData: FormData,
): Promise<SavedState> {
  const { membership } = await requireMember();
  const ids = idsSchema.safeParse({ trackId, poolId });
  const choice = privateDownloadsSchema.safeParse(formData.get("downloads"));
  const saved =
    ids.success &&
    choice.success &&
    (await setPrivateDownloads({
      workspaceId: membership.workspaceId,
      ...ids.data,
      downloadFile: choice.data,
    }));
  refresh();
  return saved ? "saved" : "error";
}
