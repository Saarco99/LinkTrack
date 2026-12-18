import type { Logger } from "@/lib/logger";

export const CONTACT_PICTURE_QUEUE = "contacts.pictures";
export const CONTACT_PICTURE_SCHEDULE = "* * * * *";

export interface ContactPictureJobDeps {
  fill: () => Promise<{ checked: number; filled: number }>;
  logger: Logger;
}

export async function runContactPictureSweep(deps: ContactPictureJobDeps): Promise<void> {
  const result = await deps.fill();
  // Every minute, and nearly always with nothing to do: only work is logged.
  if (result.checked > 0) deps.logger.info("contact pictures looked up", result);
}
