import type { Browser, Page } from "@playwright/test";
import { setPlatformAccess } from "./admin";
import { signInAsNewMember } from "./member";

/** A new admin of the second instance, on the page with the reports about the pool. */
export async function openPoolReports(browser: Browser): Promise<Page> {
  const admin = await browser.newPage();
  const account = await signInAsNewMember(admin, { ownWorkspace: true, secondInstance: true });
  await setPlatformAccess(account.userId, { admin: true, twoFactor: true, secondInstance: true });
  await admin.goto("/admin/pool");
  return admin;
}
