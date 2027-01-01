/** The pages that notifications lead to. Nothing else is ever opened or kept. */
export const NOTICE_PATHS = [
  "/dashboard",
  "/sent",
  "/tracks/catalog/results",
  "/pool/inbox",
  "/pool/inbox?show=notifications",
  "/pool/settings",
  "/settings/profile",
] as const;
export type NoticePath = (typeof NOTICE_PATHS)[number];

export const noticePathOr = (value: unknown): NoticePath | null =>
  NOTICE_PATHS.find((path) => path === value) ?? null;
