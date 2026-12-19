import type { FieldErrors } from "@/lib/form";

/** The result of "Save as template" on the message step. */
export type SaveAsTemplateState =
  | { status: "idle" }
  | { status: "saved"; name: string }
  | { status: "error"; fieldErrors: FieldErrors; reason?: "too_many" | "invalid" };

export const idleSaveAsTemplateState: SaveAsTemplateState = { status: "idle" };

/** The result of renaming a template on the templates page. */
export type RenameTemplateState =
  | { status: "idle" }
  | { status: "saved" }
  | { status: "error"; value: string; fieldError?: string; reason?: "not_found" };

export const idleRenameTemplateState: RenameTemplateState = { status: "idle" };
