"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { requireMember } from "@/server/auth/session";
import { homePeriodInputSchema, homeSquaresSchema } from "@/server/domain/home-squares";
import { saveHomePeriod, saveHomeSquares } from "@/server/repositories/member-preferences";

export type HomeSquaresResult = { ok: true } | { ok: false };

/** Which dates this member's Home counts over. No activity is changed or deleted. */
export async function saveHomePeriodAction(input: unknown): Promise<HomeSquaresResult> {
  const { user, membership } = await requireMember();
  const parsed = homePeriodInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false };
  await saveHomePeriod(membership.workspaceId, user.id, parsed.data, new Date());
  refresh();
  return { ok: true };
}

/** Which four squares this member sees, in order; null goes back to the defaults. */
export async function saveHomeSquaresAction(input: unknown): Promise<HomeSquaresResult> {
  const { user, membership } = await requireMember();
  const parsed = z.nullable(homeSquaresSchema).safeParse(input);
  if (!parsed.success) return { ok: false };
  await saveHomeSquares(membership.workspaceId, user.id, parsed.data);
  refresh();
  return { ok: true };
}
