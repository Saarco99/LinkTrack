import { turnOffEmailAction } from "../actions";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * The one-click address in the email's `List-Unsubscribe` header (RFC 8058). A
 * mail provider posts here without cookies when somebody presses its own
 * "Unsubscribe". Every key gets the same empty answer.
 */
export async function POST(
  _request: Request,
  { params }: RouteContext<"/pool-email/[key]/one-click">,
) {
  const { status } = await turnOffEmailAction((await params).key);
  return new Response(null, { status: status === "error" ? 500 : 200, headers: NO_STORE });
}

/** Opened in a browser, it changes nothing and leads to the page with the button. */
export async function GET(
  _request: Request,
  { params }: RouteContext<"/pool-email/[key]/one-click">,
) {
  const { key } = await params;
  const Location = `/pool-email/${encodeURIComponent(key)}`;
  return new Response(null, { status: 303, headers: { Location, ...NO_STORE } });
}
