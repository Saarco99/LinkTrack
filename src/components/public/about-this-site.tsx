import { getTranslations } from "next-intl/server";
import { connection } from "next/server";
import { env } from "@/lib/env";
import { aboutThisSite } from "@/lib/about-this-site";

/**
 * Tells search engines, in their own format, that this is LinkTrack the music
 * app: other products have the same name. Visitors see nothing of it.
 */
export async function AboutThisSite() {
  // The site's address is not known when the Docker image is built.
  await connection();
  const t = await getTranslations("home");
  const site = await getTranslations("metadata");
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{
        __html: aboutThisSite({
          url: env().APP_URL,
          name: site("title"),
          description: t("metaDescription"),
        }),
      }}
    />
  );
}
