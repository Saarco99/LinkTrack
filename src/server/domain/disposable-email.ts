import { DISPOSABLE_DOMAINS } from "./disposable-domains";

let known: Set<string> | null = null;

/** An address that anyone can make in a second and throw away, such as mailinator.com. */
export function isDisposableEmail(email: string): boolean {
  const at = email.lastIndexOf("@");
  if (at < 0) return false;
  known ??= new Set(DISPOSABLE_DOMAINS.trim().split("\n"));
  const labels = email
    .slice(at + 1)
    .trim()
    .toLowerCase()
    .split(".");
  // The domain itself and the ones above it, but never a bare ending such as "com".
  for (let from = 0; from < labels.length - 1; from += 1) {
    if (known.has(labels.slice(from).join("."))) return true;
  }
  return false;
}
