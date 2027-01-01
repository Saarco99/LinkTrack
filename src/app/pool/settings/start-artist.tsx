"use client";

import { useServerAction } from "@/components/use-server-action";
import { useTranslations } from "next-intl";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { startArtistAction, type StartArtistState } from "../actions";

/** For a listener who has no artist side yet. */
export function StartArtist() {
  const t = useTranslations("pool.becomeArtist");
  const [state, action, pending] = useServerAction<StartArtistState>(startArtistAction, {
    status: "idle",
  });
  return (
    <section aria-labelledby="become-artist" className="flex max-w-xl flex-col items-start gap-4">
      <h2 id="become-artist" className="font-pixel text-2xl">
        {t("title")}
      </h2>
      <p className="text-sm text-muted-foreground">{t("text")}</p>
      <form action={action}>
        <Button type="submit" variant="outline" pending={pending}>
          {t("button")}
        </Button>
      </form>
      <FormError message={state.status === "closed" ? t("closed") : null} />
    </section>
  );
}
