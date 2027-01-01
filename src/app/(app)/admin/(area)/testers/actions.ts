"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { readForm, type FormState } from "@/lib/form";
import { requireAdmin } from "@/server/auth/admin";
import { normalizeEmail } from "@/server/domain/contacts/normalize";
import { TESTED_FEATURES, type TestedFeature } from "@/server/domain/testing";
import { addTester, removeTester, setTesterFeature } from "@/server/repositories/testers";

const featureSchema = z.enum(TESTED_FEATURES);

/** Lets one more address try what was ticked. Nobody gets an email. */
export async function addTesterAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const { user } = await requireAdmin();
  const { values, input } = readForm(formData, ["email"]);
  const features = TESTED_FEATURES.filter((one) => formData.getAll("features").includes(one));
  const refused = (fieldErrors: Record<string, string>): FormState => ({
    status: "error",
    values: { ...values, features: features.join(" ") },
    fieldErrors,
  });
  const address = normalizeEmail(input.email ?? "");
  const mistakes = {
    ...(address.ok ? {} : { email: "invalid" }),
    ...(features.length > 0 ? {} : { features: "none" }),
  };
  if (!address.ok || features.length === 0) return refused(mistakes);
  const email = address.value.normalized;
  if (!(await addTester({ email, features, adminUserId: user.id }))) {
    return refused({ email: "already" });
  }
  refresh();
  return { status: "saved" };
}

/** Turns one feature on or off for somebody on the list. */
export async function setTesterFeatureAction(
  email: string,
  feature: TestedFeature,
  isOn: boolean,
): Promise<void> {
  const { user } = await requireAdmin();
  const address = normalizeEmail(z.string().catch("").parse(email));
  const parsed = z
    .object({ feature: featureSchema, isOn: z.boolean() })
    .safeParse({ feature, isOn });
  if (!address.ok || !parsed.success) return;
  await setTesterFeature({
    ...parsed.data,
    email: address.value.normalized,
    adminUserId: user.id,
  });
  refresh();
}

export async function removeTesterAction(id: string): Promise<void> {
  const { user } = await requireAdmin();
  if (!z.uuid().safeParse(id).success) return;
  await removeTester({ id, adminUserId: user.id });
  refresh();
}
