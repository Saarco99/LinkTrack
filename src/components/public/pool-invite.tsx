import Link from "next/link";
import { connection } from "next/server";
import { getTranslations } from "next-intl/server";
import { PixelIcon } from "@/components/pixel/icons";
import { buttonVariants } from "@/components/ui/button";
import { poolIsOpenToEverybody } from "@/server/services/listeners";

const SIGN_UP = "/sign-up/listener";

/** The way to the pool for visitors, once it is open to everybody (ADR-0007). */
export async function PoolSection() {
  // Whether it is open is not known when the Docker image is built.
  await connection();
  if (!poolIsOpenToEverybody()) return null;
  const t = await getTranslations("pool.invite");
  return (
    <section
      aria-labelledby="pool-title"
      className="flex flex-col gap-4 pixel-box border bg-card p-6 md:flex-row md:items-center md:justify-between md:gap-8"
    >
      <div className="flex min-w-0 gap-4">
        <PixelIcon name="headphones" className="size-7 shrink-0 text-signal" />
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id="pool-title" className="font-pixel text-2xl text-balance">
            {t("title")}
          </h2>
          <p className="text-muted-foreground">{t("text")}</p>
        </div>
      </div>
      <Link
        href={SIGN_UP}
        className={buttonVariants({ variant: "outline", className: "shrink-0 self-start" })}
      >
        {t("link")}
      </Link>
    </section>
  );
}

/** The same in one line, under the forms to sign in and sign up. */
export async function PoolLine() {
  await connection();
  if (!poolIsOpenToEverybody()) return null;
  const t = await getTranslations("pool.invite");
  return (
    <p>
      {t("title")}{" "}
      <Link
        href={SIGN_UP}
        className="inline-block py-3 text-foreground underline underline-offset-4"
      >
        {t("link")}
      </Link>
    </p>
  );
}
