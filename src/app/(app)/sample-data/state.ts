export type SampleDataState =
  { status: "idle" } | { status: "error"; error: "not_empty" | "already_added" | "in_use" };

export const idleSampleData: SampleDataState = { status: "idle" };
