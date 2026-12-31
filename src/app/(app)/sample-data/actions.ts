"use server";

import { refresh } from "next/cache";
import { getTranslations } from "next-intl/server";
import { requireMember } from "@/server/auth/session";
import { getArtistProfile } from "@/server/repositories/artist-profile";
import { addSampleData, removeSampleData } from "@/server/repositories/sample-data";
import type { SampleDataState } from "./state";

/** Fills a new workspace with the sample track, people and finished campaign. */
export async function addSampleDataAction(): Promise<SampleDataState> {
  const { user, membership } = await requireMember();
  const [t, profile] = await Promise.all([
    getTranslations("sampleData.content"),
    getArtistProfile(membership.workspaceId),
  ]);
  const artist = profile?.displayName ?? user.name;
  const trackTitle = t("trackTitle");
  const result = await addSampleData(membership.workspaceId, {
    userId: user.id,
    texts: {
      trackTitle,
      trackVersion: t("trackVersion"),
      genre: t("genre"),
      trackNotes: t("trackNotes"),
      campaignName: t("campaignName"),
      // The shared message keeps its merge fields, as a real campaign would.
      subjectTemplate: t("subject", { track: "{{track}}" }),
      bodyTemplate: t("body", {
        firstName: "{{first_name}}",
        listenLink: "{{listen_link}}",
        artist: "{{artist}}",
      }),
      subject: t("subject", { track: trackTitle }),
      bodyFor: (firstName) => t("body", { firstName, listenLink: "{{listen_link}}", artist }),
      comments: { katrin: t("comments.katrin"), sanne: t("comments.sanne") },
      replySnippet: t("replySnippet"),
    },
  });
  if (!result.ok) return { status: "error", error: result.error };
  refresh();
  return { status: "idle" };
}

/** Removes every sample row and nothing else. */
export async function removeSampleDataAction(): Promise<SampleDataState> {
  const { membership } = await requireMember();
  const result = await removeSampleData(membership.workspaceId);
  if (!result.ok) return { status: "error", error: result.error };
  refresh();
  return { status: "idle" };
}
