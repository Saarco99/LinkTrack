import { describe, expect, it } from "vitest";
import { aboutThisSite } from "./about-this-site";

const SITE = { url: "https://promo.example.com", name: "LinkTrack", description: "Music links." };

describe("aboutThisSite", () => {
  it("names the site and what it is, with full addresses", () => {
    const { "@graph": facts } = JSON.parse(aboutThisSite(SITE));
    expect(facts).toMatchObject([
      {
        "@type": "WebSite",
        name: "LinkTrack",
        alternateName: "promo.example.com",
        url: "https://promo.example.com/",
      },
      {
        "@type": "SoftwareApplication",
        name: "LinkTrack",
        description: "Music links.",
        image: "https://promo.example.com/linktrack-share.png",
      },
    ]);
  });

  it("cannot end the script tag it is put in", () => {
    const text = aboutThisSite({ ...SITE, description: "a</script><b>" });
    expect(text).not.toContain("<");
    expect(JSON.parse(text)["@graph"][1].description).toBe("a</script><b>");
  });
});
