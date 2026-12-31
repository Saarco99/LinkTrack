import { z } from "zod";
import { MESSAGE_MAX } from "./pool-chat";

/** The words as they are kept: no control characters but line breaks, and no space around them. */
export const messageSchema = z
  .string({ error: "empty" })
  .transform((words) =>
    words
      .replace(/\r\n?/g, "\n")
      .replace(/[^\P{Cc}\n]/gu, " ")
      .trim(),
  )
  .pipe(z.string().min(1, { error: "empty" }).max(MESSAGE_MAX, { error: "too_long" }));
