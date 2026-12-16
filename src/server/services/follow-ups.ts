import { createTranslator } from "use-intl/core";
import { defaultLocale } from "@/i18n/config";
import messages from "@/i18n/messages/en.json";
import { logger } from "@/lib/logger";
import {
  createDueFollowUpDrafts,
  listWorkspacesWithDueFollowUps,
} from "@/server/repositories/follow-ups";

const log = logger.child({ component: "follow-ups" });

/** Creates due drafts only; they remain unapproved until the artist reviews them. */
export async function draftDueFollowUps(now: Date): Promise<number> {
  const t = createTranslator({
    locale: defaultLocale,
    messages,
    namespace: "campaigns.followUps",
  });
  const bodyTemplate = t("defaultBody", {
    firstName: "{{first_name}}",
    listenLink: "{{listen_link}}",
  });
  const subjectPrefix = t("subjectPrefix");
  const workspaceIds = await listWorkspacesWithDueFollowUps(now);
  let created = 0;
  for (const workspaceId of workspaceIds) {
    // One workspace's failure must not stop drafting for the others.
    try {
      const run = await createDueFollowUpDrafts(workspaceId, {
        bodyTemplate,
        subjectPrefix,
        now,
      });
      created += run.created;
      if (run.skipped.render_failed > 0) {
        log.warn("follow-up drafts skipped", {
          workspaceId,
          code: "render_failed",
          count: run.skipped.render_failed,
        });
      }
    } catch (error) {
      log.error("follow-up drafting failed for a workspace", { workspaceId, error });
    }
  }
  if (created > 0) log.info("follow-up drafts created", { count: created });
  return created;
}
