import type { ProfileLinkName } from "@/server/domain/artist-profile";
import { raw, type Html } from "./html";

/* The icons of the artist pages, 24 by 24. They take the colour of the words around them. */

const icon = (inside: string): Html =>
  raw(`<svg viewBox="0 0 24 24" aria-hidden="true">${inside}</svg>`);

export const PROFILE_ICONS: Record<ProfileLinkName, Html> = {
  soundcloud: icon(
    '<path d="M1 13h1.4v4H1zm2.6-1.6H5V18H3.6zM6.2 9.8h1.4V18H6.2zM8.8 8.2h1.4V18H8.8zM11.4 7c.9-.9 2.1-1.4 3.4-1.4a5 5 0 0 1 4.9 4.2A4.2 4.2 0 0 1 19 18h-7.6z"/>',
  ),
  instagram: icon(
    '<path fill-rule="evenodd" d="M7 2h10a5 5 0 0 1 5 5v10a5 5 0 0 1-5 5H7a5 5 0 0 1-5-5V7a5 5 0 0 1 5-5zm0 2a3 3 0 0 0-3 3v10a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3V7a3 3 0 0 0-3-3zm5 3a5 5 0 1 1 0 10 5 5 0 0 1 0-10zm0 2a3 3 0 1 0 0 6 3 3 0 0 0 0-6zm5.3-3.6a1.3 1.3 0 1 1 0 2.6 1.3 1.3 0 0 1 0-2.6z"/>',
  ),
  spotify: icon(
    '<path fill-rule="evenodd" d="M12 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20zM6.2 8.1l.5 1.9c3.6-1 7.5-.6 10.7 1.2l.9-1.7C14.7 7.5 10.3 7 6.2 8.1zm.6 3.7.4 1.6c3-.8 6.2-.4 8.9 1.1l.8-1.4c-3.1-1.7-6.7-2.2-10.1-1.3zm.5 3.4.4 1.3c2.4-.6 4.9-.3 7.1.9l.7-1.2c-2.5-1.4-5.4-1.7-8.2-1z"/>',
  ),
  beatport: icon(
    '<path fill-rule="evenodd" d="M9 2h3v5.3A7.5 7.5 0 1 1 6 10l3-3.5zm4.5 8a4.6 4.6 0 1 0 0 9.2 4.6 4.6 0 0 0 0-9.2z"/>',
  ),
  bandcamp: icon('<path d="M8 6h15l-7 12H1z"/>'),
  website: icon(
    '<path fill-rule="evenodd" d="M12 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20zM9.3 4.5A8 8 0 0 0 4.3 10h3.6c.2-2.1.7-4 1.4-5.5zM4.3 14a8 8 0 0 0 5 5.5c-.7-1.5-1.2-3.4-1.4-5.5zM12 4c-.9 0-1.9 2.4-2.1 6h4.2C13.9 6.4 12.9 4 12 4zm-2.1 10c.2 3.6 1.2 6 2.1 6s1.9-2.4 2.1-6zm4.8-9.5c.7 1.5 1.2 3.4 1.4 5.5h3.6a8 8 0 0 0-5-5.5zM16.1 14c-.2 2.1-.7 4-1.4 5.5a8 8 0 0 0 5-5.5z"/>',
  ),
};

export const CALENDAR = icon('<path d="M7 2h2v2h6V2h2v2h4v17H3V4h4zM5 10v9h14v-9z"/>');
export const ENVELOPE = icon(
  '<path fill-rule="evenodd" d="M2 5h20v14H2zm2.5 2 7.5 5.6L19.5 7zM4 9v8h16V9l-8 6z"/>',
);
/** An arrow out of a box, as phones have it on their own buttons to share. */
export const SHARE = icon(
  '<path d="m12 2 5 5-1.5 1.5L13 6v10h-2V6L8.5 8.5 7 7zM5 10h3v2H7v8h10v-8h-1v-2h3v12H5z"/>',
);
export const PLAY = icon('<path d="M7 4v16l13-8z"/>');
export const PAUSE = icon('<path d="M6 4h4v16H6zM14 4h4v16h-4z"/>');
const arrow = (name: string): Html =>
  raw(`<svg class="${name}" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg>`);
/** This row leads somewhere else. */
export const ARROW = arrow("go");
/** This row opens here. */
export const ARROW_DOWN = arrow("go down");
