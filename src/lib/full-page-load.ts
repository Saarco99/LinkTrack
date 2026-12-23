/**
 * Opens a page of the app with a full page load, not a client-side navigation.
 * Signing in or out changes whose theme the stylesheet at /theme.css holds,
 * and only a new page load asks for it again (src/app/theme.css/route.ts).
 */
export function loadPage(path: `/${string}`): void {
  window.location.assign(path);
}
