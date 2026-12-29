"use server";

import { refresh } from "next/cache";
import { requireMember } from "@/server/auth/session";
import { timeZoneFromBrowser } from "@/server/domain/artist-time-zone";
import { followDeviceClock } from "@/server/repositories/workspace-time-zone";

/** Only the owner's device counts: the clock decides when their tracks go out. */
export async function followDeviceClockAction(timeZone: string | null): Promise<void> {
  const { user, membership } = await requireMember();
  const device = timeZoneFromBrowser({ timeZone });
  if (membership.role !== "owner" || !device) return;
  if (await followDeviceClock(membership.workspaceId, user.id, device)) refresh();
}
