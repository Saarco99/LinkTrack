"use client";

import { useTranslations } from "next-intl";
import { buttonVariants } from "@/components/ui/button";

/** The QR code to the page, to save for a flyer. It is made for the address of now. */
export function AddressCode({
  address,
  host,
  isOn,
}: {
  address: string;
  host: string;
  isOn: boolean;
}) {
  const t = useTranslations("artistPage.address.code");
  // The server takes the address from the page. Here it makes a browser ask again after a change.
  const file = (format: "png" | "svg") =>
    `/api/artist-page/code?${new URLSearchParams({ format, for: address }).toString()}`;
  return (
    <section
      aria-labelledby="code-heading"
      className="mt-8 flex max-w-prose flex-col items-start gap-4 border-t pt-6"
    >
      <h2 id="code-heading" className="font-pixel text-lg">
        {t("heading")}
      </h2>
      {/* eslint-disable-next-line @next/next/no-img-element -- a small SVG from this server, nothing to optimize */}
      <img
        src={file("svg")}
        alt={t("alt", { address: `${host}/@${address}` })}
        width={176}
        height={176}
        className="bg-white"
      />
      <p className="text-sm">{t(isOn ? "leads" : "off")}</p>
      <p className="text-sm text-muted-foreground">{t("change")}</p>
      <div className="flex flex-wrap gap-3">
        <a href={file("png")} download className={buttonVariants({ variant: "outline" })}>
          {t("png")}
        </a>
        <a href={file("svg")} download className={buttonVariants({ variant: "outline" })}>
          {t("svg")}
        </a>
      </div>
    </section>
  );
}
