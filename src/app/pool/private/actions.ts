"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { env } from "@/lib/env";
import { fieldErrorsOf, readForm, type FieldErrors } from "@/lib/form";
import { findPrivatePools, requirePrivatePools } from "@/server/auth/session";
import {
  privatePoolInputSchema,
  invitedNameSchema,
  joinPageUrl,
} from "@/server/domain/private-pool";
import {
  changePrivatePool,
  closePrivatePool,
  inviteToPrivatePool,
  leavePrivatePool,
  makePrivatePool,
  setManager,
  takeBackInvitation,
  takeOutOfPrivatePool,
} from "@/server/services/private-pools";

const idSchema = z.uuid();
const areIds = (...ids: string[]) => ids.every((id) => idSchema.safeParse(id).success);

const FIELDS = ["name", "adders"] as const;
export interface PoolValues {
  name: string;
  adders: string;
}
export type PoolFormState =
  | { status: "idle" }
  | { status: "saved" }
  | { status: "error"; values: PoolValues; fieldErrors: FieldErrors; refused: boolean };

const wrong = (
  values: Record<string, string>,
  fieldErrors: FieldErrors,
  refused = false,
): PoolFormState => ({
  status: "error",
  values: { name: values.name ?? "", adders: values.adders ?? "everybody" },
  fieldErrors,
  refused,
});

/** Makes a pool and leads to the page that invites people. */
export async function makePoolAction(
  _previous: PoolFormState,
  formData: FormData,
): Promise<PoolFormState> {
  const { user, membership } = await requirePrivatePools();
  const { values } = readForm(formData, FIELDS);
  const parsed = privatePoolInputSchema.safeParse(values);
  if (!parsed.success) return wrong(values, fieldErrorsOf(parsed.error));
  const made = membership
    ? await makePrivatePool({
        workspaceId: membership.workspaceId,
        userId: user.id,
        ...parsed.data,
      })
    : null;
  if (!made?.ok) {
    // Made one in another window, or the plan ended: the page says which.
    refresh();
    return wrong(values, {}, true);
  }
  redirect(`/pool/private/${made.poolId}/people?made=1`);
}

/** Another name, or others who may add tracks. */
export async function changePoolAction(
  poolId: string,
  _previous: PoolFormState,
  formData: FormData,
): Promise<PoolFormState> {
  const { user } = await requirePrivatePools();
  const { values } = readForm(formData, FIELDS);
  const parsed = privatePoolInputSchema.safeParse(values);
  if (!parsed.success) return wrong(values, fieldErrorsOf(parsed.error));
  const changed =
    areIds(poolId) && (await changePrivatePool({ userId: user.id, poolId, ...parsed.data }));
  refresh();
  return changed ? { status: "saved" } : wrong(values, {}, true);
}

export type InviteState =
  | { status: "idle" }
  /** The link is in no other answer: only its hash is stored. */
  | { status: "ready"; url: string; forWhom: string | null }
  | { status: "error"; forWhom: string; fieldErrors: FieldErrors; refused: boolean };

export async function inviteAction(
  poolId: string,
  _previous: InviteState,
  formData: FormData,
): Promise<InviteState> {
  const person = await findPrivatePools();
  const { values, input } = readForm(formData, ["forWhom"]);
  const typed = values.forWhom ?? "";
  const parsed = z.object({ forWhom: invitedNameSchema.nullable() }).safeParse({
    forWhom: input.forWhom ?? null,
  });
  if (!parsed.success) {
    const fieldErrors = fieldErrorsOf(parsed.error);
    return { status: "error", forWhom: typed, fieldErrors, refused: false };
  }
  const { forWhom } = parsed.data;
  const made =
    person && areIds(poolId)
      ? await inviteToPrivatePool({ userId: person.user.id, poolId, forWhom })
      : null;
  // The list under the form, or why there is no room.
  refresh();
  if (!made?.ok) return { status: "error", forWhom: typed, fieldErrors: {}, refused: true };
  return { status: "ready", url: joinPageUrl(env().APP_URL, made.token), forWhom };
}

/** Each of these answers false when it changed nothing, and the page is read again either way. */
export async function takeBackAction(poolId: string, inviteId: string): Promise<boolean> {
  const person = await findPrivatePools();
  const done =
    person !== null &&
    areIds(poolId, inviteId) &&
    (await takeBackInvitation({ userId: person.user.id, poolId, inviteId }));
  refresh();
  return done;
}

export async function takeOutAction(poolId: string, otherId: string): Promise<boolean> {
  const person = await findPrivatePools();
  const done =
    person !== null &&
    areIds(poolId, otherId) &&
    (await takeOutOfPrivatePool({ userId: person.user.id, poolId, otherId }));
  refresh();
  return done;
}

export async function setManagerAction(
  poolId: string,
  otherId: string,
  isManager: boolean,
): Promise<boolean> {
  const person = await findPrivatePools();
  const done =
    person !== null &&
    areIds(poolId, otherId) &&
    (await setManager({
      userId: person.user.id,
      poolId,
      otherId,
      isManager: z.boolean().parse(isManager),
    }));
  refresh();
  return done;
}

export async function leaveAction(poolId: string): Promise<boolean> {
  const person = await findPrivatePools();
  if (!person || !areIds(poolId) || !(await leavePrivatePool({ userId: person.user.id, poolId }))) {
    refresh();
    return false;
  }
  redirect("/pool/private?left=1");
}

export async function closePoolAction(poolId: string): Promise<boolean> {
  const person = await findPrivatePools();
  if (!person || !areIds(poolId) || !(await closePrivatePool({ userId: person.user.id, poolId }))) {
    refresh();
    return false;
  }
  redirect("/pool/private?closed=1");
}
