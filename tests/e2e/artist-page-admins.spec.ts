import { expect, test } from "@playwright/test";
import { createArtistPage } from "./support/artist-page";

// The second instance runs with ARTIST_PAGES=admins: the maintainer tries the
// pages on the live server before artists and search engines see them.

test("only the page of an admin is there, and no search engine may list it", async ({
  request,
}) => {
  const artist = await createArtistPage({ secondInstance: true });
  const admin = await createArtistPage({ secondInstance: true, admin: true });
  expect((await request.get(artist.path)).status()).toBe(404);

  const response = await request.get(admin.path);
  expect(response.status()).toBe(200);
  expect(response.headers()["x-robots-tag"]).toContain("noindex");
  expect(await response.text()).toContain('name="robots" content="noindex"');
});
