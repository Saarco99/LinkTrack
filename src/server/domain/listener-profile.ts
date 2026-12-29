import { z } from "zod";
import { GENRES } from "./genres";
import { plainWord } from "./page-words";

/** What a listener says they are (ADR-0007). It opens nothing: artists read it next to a comment. */
export const LISTENER_ROLES = ["dj", "producer", "label", "press", "music_lover"] as const;
export type ListenerRole = (typeof LISTENER_ROLES)[number];

export const listenerLimits = { publicName: 60 } as const;

export const listenerProfileInputSchema = z.object({
  publicName: plainWord(listenerLimits.publicName).min(1, { error: "required" }),
  role: z.enum(LISTENER_ROLES, { error: "required" }),
  // In the order of the list, each once: the order of the ticks says nothing.
  genres: z
    .array(z.enum(GENRES))
    .transform((picked) => GENRES.filter((genre) => picked.includes(genre))),
});
export type ListenerProfileInput = z.infer<typeof listenerProfileInputSchema>;

/** Whether the browser that sent a sign-up wants a listener account. */
export function signsUpAsListener(sent: unknown): boolean {
  return z.object({ side: z.literal("listener") }).safeParse(sent).success;
}
