const KB = 1024;
const MB = KB * 1024;
const GB = MB * 1024;
const TB = GB * 1024;

/** A size as a person reads it: whole MB below 1 GB, one decimal from there. */
export function byteSizeLabel(bytes: number): string {
  if (bytes >= TB) return `${(bytes / TB).toFixed(1).replace(/\.0$/, "")} TB`;
  if (bytes >= GB) return `${(bytes / GB).toFixed(1).replace(/\.0$/, "")} GB`;
  if (bytes <= 0) return "0 MB";
  return `${Math.max(1, Math.round(bytes / MB))} MB`;
}
