/*
 * Free of imports: the pickers use it in the browser too.
 */

/** What a campaign sends: one track, or one release (an EP or album). Never both. */
export type CampaignSubject =
  { trackId: string; releaseId?: undefined } | { releaseId: string; trackId?: undefined };

const RELEASE_PREFIX = "release:";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A subject as one form value, for pickers that list tracks and releases
 * together: a track is its plain id, as it was before releases existed.
 */
export function subjectValue(subject: CampaignSubject): string {
  return subject.releaseId === undefined
    ? subject.trackId
    : `${RELEASE_PREFIX}${subject.releaseId}`;
}

export function parseSubjectValue(value: unknown): CampaignSubject | null {
  if (typeof value !== "string") return null;
  const isRelease = value.startsWith(RELEASE_PREFIX);
  const id = isRelease ? value.slice(RELEASE_PREFIX.length) : value;
  if (!UUID.test(id)) return null;
  return isRelease ? { releaseId: id } : { trackId: id };
}

/** The subject stored on a campaign row; the database allows exactly one of the two. */
export function subjectOf(row: {
  trackId: string | null;
  releaseId: string | null;
}): CampaignSubject {
  if (row.releaseId !== null) return { releaseId: row.releaseId };
  if (row.trackId !== null) return { trackId: row.trackId };
  throw new Error("campaign has neither a track nor a release");
}

export function sameSubject(a: CampaignSubject, b: CampaignSubject): boolean {
  return a.trackId === b.trackId && a.releaseId === b.releaseId;
}
