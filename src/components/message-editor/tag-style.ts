import { isLinkField, type MergeField } from "@/server/domain/merge-fields";
import { cn } from "@/lib/utils";

// Drawn with CSS: phones show the play character as an emoji.
const PLAY_MARK =
  "before:me-1.5 before:inline-block before:size-2.5 before:bg-current before:content-[''] before:[clip-path:polygon(0_0,100%_50%,0_100%)]";

/** The look of a field: orange for the links, purple for the rest. */
export function fieldTagClass(field: MergeField): string {
  return cn(
    "border px-1.5 py-px whitespace-nowrap text-foreground data-picked:outline-2 data-picked:outline-offset-1 data-picked:outline-ring",
    isLinkField(field) ? "border-primary bg-primary/25" : "border-signal bg-signal/30",
    field === "listen_link" && PLAY_MARK,
  );
}
