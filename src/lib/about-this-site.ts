/** What the site is, as schema.org JSON that is safe inside a script tag. */
export function aboutThisSite(site: { url: string; name: string; description: string }): string {
  const home = new URL("/", site.url);
  const facts = {
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "WebSite", name: site.name, alternateName: home.host, url: home.href },
      {
        "@type": "SoftwareApplication",
        name: site.name,
        description: site.description,
        url: home.href,
        image: new URL("/linktrack-share.png", home).href,
        applicationCategory: "MultimediaApplication",
        operatingSystem: "Web",
      },
    ],
  };
  // "</script>" inside a text would end the tag.
  return JSON.stringify(facts).replaceAll("<", "\\u003c");
}
