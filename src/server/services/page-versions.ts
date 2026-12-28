import "server-only";
import {
  versionForRole,
  type PageVersionInput,
  type PageVersion,
} from "@/server/domain/page-versions";
import {
  listPageVersions,
  roleOfTrackLink,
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
  const role = await roleOfTrackLink(workspaceId, listenLinkId);
  return versionForRole(versions, role);
}
