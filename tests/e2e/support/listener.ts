import { expect, type Page } from "@playwright/test";
import { queryMail } from "./mail-database";
import { signInAsNewMember } from "./member";

/** On the second instance, where the pool is open: signs in as an account that has no workspace, and tells the pool who it is. */
export async function becomeListener(who: Page, name: string) {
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
}
