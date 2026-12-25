import type { MetadataRoute } from "next";
import { connection } from "next/server";
import { env } from "@/lib/env";

/**
 * Blocks nothing on purpose. Listening pages, catalogs and shared reports say
 * themselves that they must not be listed, and a search engine that may not
 * open them would never see it.
 */
export default async function robots(): Promise<MetadataRoute.Robots> {
  await connection();
  return {
    rules: { userAgent: "*", allow: "/" },
    sitemap: new URL("/sitemap.xml", env().APP_URL).href,
  };
}
