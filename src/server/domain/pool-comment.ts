import { z } from "zod";

/** The words as they are kept: no control characters but line breaks, and no space around them. */
export const commentSchema = z
  .string()
  .catch("")
  .transform((words) =>
    words
      .replace(/\r\n?/g, "\n")
      .replace(/[^\P{Cc}\n]/gu, " ")
      .trim(),
  );
