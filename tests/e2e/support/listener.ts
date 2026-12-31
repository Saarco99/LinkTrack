import { expect, type Page } from "@playwright/test";
import { queryMail } from "./mail-database";
import { signInAsNewMember } from "./member";

/** On the second instance, where the pool is open: signs in as an account that has no workspace, and tells the pool who it is. */
export async function becomeListener(who: Page, name: string): Promise<string> {
  const { userId, workspaceId } = await signInAsNewMember(who, {
    ownWorkspace: true,
    secondInstance: true,
  });
  await queryMail("delete from workspace where id = $1", [workspaceId]);
  await queryMail('update "user" set name = $2, email_verified = true where id = $1', [
    userId,
    name,
  ]);
  await who.goto("/dashboard");
  await expect(who).toHaveURL(/\/pool$/);
  await who.getByLabel("I am a").selectOption({ label: "Producer" });
  await who.getByRole("button", { name: "Continue" }).click();
  await expect(who.getByRole("heading", { name: "The pool" })).toBeVisible();
  return userId;
}

/** Two days later: full tracks are open to them, once they gave the promise. */
export async function endFirstDay(userId: string, { promised }: { promised: boolean }) {
  await queryMail(`update "user" set created_at = now() - interval '2 days' where id = $1`, [
    userId,
  ]);
  await queryMail("update listener_profile set promise_version = $2 where user_id = $1", [
    userId,
    promised ? 1 : null,
  ]);
}
