import { z } from "zod";
import { MESSAGE_MAX } from "./pool-chat";

/** The words as they are kept: no control characters but line breaks, and no space around them. */
const words = z.string({ error: "empty" }).transform((typed) =>
  typed
    .replace(/\r\n?/g, "\n")
    .replace(/[^\P{Cc}\n]/gu, " ")
    .trim(),
);

export const messageSchema = words.pipe(
  z.string().min(1, { error: "empty" }).max(MESSAGE_MAX, { error: "too_long" }),
);

/** A question for a download needs no words. */
export const questionSchema = words.pipe(z.string().max(MESSAGE_MAX, { error: "too_long" }));
