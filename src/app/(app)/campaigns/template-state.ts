import type { FieldErrors, FormValues } from "@/lib/form";
import type { RecipientChannel } from "@/server/domain/campaigns";
import type { ValueField } from "@/server/domain/merge-fields";
import type { RenderProblem } from "@/server/repositories/campaigns";

/** The result of saving the shared message or one recipient's own text. */
export type TemplateState =
  | { status: "idle" }
  | {
      status: "saved";
      /** Drafts re-rendered, personal drafts kept, and drafts left without text. */
      rendered: number;
      personal: number;
      unrendered: number;
      /** Fields with no value for anyone, such as a BPM the track does not have. */
      missing: ValueField[];
      /** One recipient's own text: the print of what their message says now. */
      words?: string;
    }
  | {
      status: "error";
      values: FormValues;
      fieldErrors: FieldErrors;
      formError?: string;
      /** Why the text cannot be rendered, with the offending fields or offsets. */
      problem?: RenderProblem;
      /** Whose own text has the problem; null or left out for the one for everyone. */
      channel?: RecipientChannel | null;
    };

export const idleTemplateState: TemplateState = { status: "idle" };
