/**
 * The address that sets up sign-in codes in an app on this phone.
 *
 * Android asks which app to use. On an iPhone or iPad the link names Apple's
 * own password manager, because that is the one that offers the code above the
 * keyboard, and the issuer is the site's domain, by which it finds the saved
 * sign-in to put the code with (docs/PROJECT_CONTEXT.md §3.5).
 */
export function authenticatorLink(
  totpURI: string,
  phone: "ios" | "android",
  hostname: string,
): string {
  if (phone === "android") return totpURI;
  const uri = new URL(totpURI);
  uri.searchParams.set("issuer", hostname);
  return uri.href.replace(/^otpauth:/, "apple-otpauth:");
}
