import "server-only";
import {
  versionForPerson,
  type PageChoice,
  type PageVersionInput,
  type PageVersion,
} from "@/server/domain/page-versions";
import {
  listPageVersions,
  personOfTrackLink,
  storePageChoice,
  storePageVersion,
  type KnownPageVersion,
  type StorePageVersionResult,
} from "@/server/repositories/page-versions";
import { hasBenefit } from "./plans";

export type SavePageVersionResult = StorePageVersionResult | { ok: false; error: "plan_needed" };

/** Adds a version (`replaces` null) or saves one, for a plan that includes them. */
export async function savePageVersion(
  workspaceId: string,
  replaces: KnownPageVersion | null,
  input: PageVersionInput,
  now?: Date,
  plansOn?: boolean,
): Promise<SavePageVersionResult> {
  if (!(await hasBenefit(workspaceId, "pageVersions", now, plansOn))) {
    return { ok: false, error: "plan_needed" };
  }
  return storePageVersion(workspaceId, replaces, input);
}

/**
 * The version this link's person gets now, or null for the normal page. The
 * plan is checked on every page, so versions stop and come back with it at
 * once. The role and the name stay on the server (see `ShownPage`).
 */
export async function versionForLink(
  workspaceId: string,
  listenLinkId: string,
  now?: Date,
  plansOn?: boolean,
): Promise<PageVersion | null> {
  const versions = await listPageVersions(workspaceId);
  if (versions.length === 0) return null;
  if (!(await hasBenefit(workspaceId, "pageVersions", now, plansOn))) return null;
  const person = await personOfTrackLink(workspaceId, listenLinkId);
  return person && versionForPerson(versions, person);
}

/** Picks the page of one person in a campaign. Back to "by role" is open to every plan. */
export async function choosePage(
  workspaceId: string,
  recipientId: string,
  choice: PageChoice,
  now?: Date,
  plansOn?: boolean,
): Promise<boolean> {
  if (choice.kind !== "role" && !(await hasBenefit(workspaceId, "pageVersions", now, plansOn))) {
    return false;
  }
  return storePageChoice(workspaceId, recipientId, choice);
}
