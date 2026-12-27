/**
 * Whether a page is the answer to a form that the browser sent by itself,
 * because the page's scripts had not loaded yet: the browser then draws the
 * page anew. With scripts, Next.js sends the form and names the action in a
 * header. A server component cannot see the state of the form that was sent,
 * so a page that folds its forms away opens them for such an answer.
 */
export function answersPlainPost(headers: Pick<Headers, "get">): boolean {
  const contentType = headers.get("content-type") ?? "";
  return contentType.startsWith("multipart/form-data") && !headers.get("next-action");
}
