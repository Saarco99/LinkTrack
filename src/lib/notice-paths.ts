/** The pages that notifications lead to. Nothing else is ever opened or kept. */
export const NOTICE_PATHS = [
  "/dashboard",
  "/sent",
  "/tracks/catalog/results",
  "/pool/inbox",
  "/pool/inbox?show=notifications",
  "/pool/private",
  "/pool/settings",
  "/settings/profile",
] as const;
/** And one message on Sent, for a contact with a bell. */
export type NoticePath = (typeof NOTICE_PATHS)[number] | `/sent?message=${string}`;

const ONE_MESSAGE = /^\/sent\?message=[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const isOneMessage = (value: unknown): value is NoticePath =>
  typeof value === "string" && ONE_MESSAGE.test(value);

export const noticePathOr = (value: unknown): NoticePath | null =>
  NOTICE_PATHS.find((path) => path === value) ?? (isOneMessage(value) ? value : null);
