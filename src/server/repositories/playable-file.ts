import "server-only";
import { eq, or, sql } from "drizzle-orm";
import { trackAudio } from "@/server/db/schema";
import { AUDIO_CONTENT_TYPES } from "@/server/domain/audio";

/** The lighter copy, or an upload that is as light. The original of anything else stays private. */
export const hasPlayableFile = or(
  sql`${trackAudio.streamKey} is not null`,
  eq(trackAudio.contentType, AUDIO_CONTENT_TYPES.mp3),
);
