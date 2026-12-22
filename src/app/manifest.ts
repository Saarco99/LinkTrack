import type { MetadataRoute } from "next";
import { getTranslations } from "next-intl/server";

// Lets "Add to Home Screen" show the LinkTrack icon and name and open the
// app without the browser bars.
export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const t = await getTranslations("metadata");
  return {
    name: t("title"),
    short_name: t("title"),
    id: "/dashboard",
    scope: "/",
    description: t("description"),
    start_url: "/dashboard",
    display: "standalone",
    background_color: "#110f0d",
    theme_color: "#110f0d",
    icons: [
      { src: "/icon2", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon1", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable", sizes: "512x512", type: "image/png", purpose: "maskable" },
      { src: "/apple-icon", sizes: "180x180", type: "image/png" },
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml" },
    ],
  };
}
