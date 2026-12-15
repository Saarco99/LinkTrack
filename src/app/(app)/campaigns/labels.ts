/** "Night Drive (Extended Mix)", as the {{track}} merge field writes it. */
export function trackLabel(title: string, version: string | null): string {
  return version ? `${title} (${version})` : title;
}
