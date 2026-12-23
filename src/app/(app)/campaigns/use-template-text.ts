import { useTranslations } from "next-intl";
import { useFieldLabels } from "@/components/message-editor/use-field-labels";
import type { TemplateIssue, ValueField } from "@/server/domain/merge-fields";
import type { RenderProblem } from "@/server/repositories/campaigns";

/** Turns template issues and render problems into sentences for the artist. */
export function useTemplateText() {
  const t = useTranslations("campaigns.problems");
  const labels = useFieldLabels();

  const issue = (item: TemplateIssue): string => {
    switch (item.code) {
      case "unknown_field":
        return t(item.code, { field: item.field });
      case "single_braces":
      case "body_only_field":
      case "track_field_in_release":
        return t(item.code, { field: labels[item.field] });
      case "listen_url_in_text":
        return t(item.code, { field: labels.listen_link });
      case "soundcloud_link_unavailable":
        return t(item.code, { field: labels.soundcloud_link });
      default:
        return t(item.code);
    }
  };

  const fields = (list: readonly ValueField[]) => list.map((field) => labels[field]).join(", ");

  const problem = (item: RenderProblem): string[] => {
    if (item.error === "invalid_template") {
      return [...item.subjectIssues, ...item.bodyIssues].map(issue);
    }
    return [t(item.error, { fields: fields(item.fields) })];
  };

  return { issue, problem, fields };
}
