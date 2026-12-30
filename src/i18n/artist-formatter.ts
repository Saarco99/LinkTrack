import "server-only";
import { createFormatter } from "next-intl";
import { getLocale } from "next-intl/server";
import { cache } from "react";
import { requireMember } from "@/server/auth/session";
import { getWorkspaceTimeZone } from "@/server/repositories/workspace-time-zone";

/**
 * next-intl's formatter for a moment on a page of the artist app: the day and
 * the hour it was on the artist's own clock. `getFormatter` knows no clock, so
 * it would show those of the server. A calendar day, such as a release day,
 * has no hour and is not a moment: format it in UTC.
 */
export const getArtistFormatter = cache(async () => {
  const { membership } = await requireMember();
  const [locale, timeZone] = await Promise.all([
    getLocale(),
    getWorkspaceTimeZone(membership.workspaceId),
  ]);
  return createFormatter({ locale, timeZone });
});
