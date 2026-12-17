import { useTranslations } from "next-intl";
import type { TemplateIssue, ValueField } from "@/server/domain/merge-fields";
import type { RenderProblem } from "@/server/repositories/campaigns";

const braces = (field: string) => `{{${field}}}`;

/** Turns template issues and render problems into sentences for the artist. */
export function useTemplateText() {
  const t = useTranslations("campaigns.problems");

  const issue = (item: TemplateIssue): string => {
    switch (item.code) {
      case "unknown_field":
      case "single_braces":
      case "body_only_field":
        return t(item.code, { field: braces(item.field) });
      case "listen_url_in_text":
        return t(item.code, { field: braces("listen_link") });
      case "soundcloud_link_unavailable":
        return t(item.code, { field: braces("soundcloud_link") });
      default:
        return t(item.code);
    }
  };

  const fields = (list: readonly ValueField[]) => list.map(braces).join(", ");

  const problem = (item: RenderProblem): string[] => {
    if (item.error === "invalid_template") {
      return [...item.subjectIssues, ...item.bodyIssues].map(issue);
    }
    return [t(item.error, { fields: fields(item.fields) })];
  };

  return { issue, problem, fields };
}
