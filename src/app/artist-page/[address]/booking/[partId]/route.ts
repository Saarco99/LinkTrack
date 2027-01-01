import { askForBooking } from "@/server/services/artist-pages";
import { missingPage, pageResponse, toPage } from "../../../respond";

type Context = RouteContext<"/artist-page/[address]/booking/[partId]">;

/**
 * The press on the button for bookings: the page with the address in place of
 * the button. The page alone never has it, so that programs which collect
 * addresses do not find it there. It changes nothing, so it does not matter
 * which site asks.
 */
export async function POST(_request: Request, context: Context) {
  const { address, partId } = await context.params;
  const booking = await askForBooking(address, partId);
  return booking ? pageResponse(booking.page, { partId, email: booking.email }) : missingPage();
}

/** Somebody came back to the address of the answer. */
export async function GET(_request: Request, context: Context) {
  return toPage(encodeURIComponent((await context.params).address), 303);
}
