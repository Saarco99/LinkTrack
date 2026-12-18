import { Fragment, type ReactNode } from "react";
import { templateSegments } from "@/server/domain/merge-fields";
import { fieldTagClass } from "./tag-style";
import { useFieldLabels } from "./use-field-labels";

/** Message text to read, with its fields as the same tags the editor shows. */
export function TaggedText({
  text,
  renderText = (part) => part,
}: {
  text: string;
  /** Draws the parts between the tags. */
  renderText?: (part: string) => ReactNode;
}) {
  const labels = useFieldLabels();
  return templateSegments(text).map((segment, index) =>
    typeof segment === "string" ? (
      <Fragment key={index}>{renderText(segment)}</Fragment>
    ) : (
      <span key={index} dir="auto" className={fieldTagClass(segment.field)}>
        {labels[segment.field]}
      </span>
    ),
  );
}
