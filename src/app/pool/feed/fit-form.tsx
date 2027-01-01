"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { FormField } from "@/components/form-field";
import { Button, buttonVariants } from "@/components/ui/button";
import { useFirstError } from "@/components/use-first-error";
import { sendByHand } from "@/lib/form";
import { keyPlaceOf } from "@/server/domain/musical-key";
import { fitOf, keyName, readBpm } from "@/server/domain/pool-fit";
import { addressOf, type FeedAddress } from "./feed-address";

/** What the listener is playing now: the feed then has only tracks that mix with it. */
export function FitForm({ view, onDone }: { view: FeedAddress; onDone: () => void }) {
  const t = useTranslations("pool.feed.fit");
  const router = useRouter();
  const [state, setState] = useState({ status: "idle", bpm: false, key: false });
  const form = useFirstError(state);
  const show = (data: FormData) => {
    const typed = (name: string) => String(data.get(name) ?? "").trim();
    const [bpm, key] = [typed("bpm"), typed("key")];
    // Left empty, it does not matter.
    const wrong = {
      bpm: bpm !== "" && readBpm(bpm) === null,
      key: key !== "" && keyPlaceOf(key) === null,
    };
    if (wrong.bpm || wrong.key) return setState({ status: "error", ...wrong });
    router.push(addressOf({ ...view, fit: fitOf({ bpm, key }) }));
    onDone();
  };
  return (
    <form
      ref={form}
      noValidate
      className="flex flex-col gap-4"
      action={show}
      onSubmit={(event) => sendByHand(event, show)}
    >
      <p className="text-sm">{t("text")}</p>
      <div className="grid grid-cols-2 gap-5">
        <FormField
          id="fit-bpm"
          name="bpm"
          label={t("bpm")}
          defaultValue={view.fit?.bpm ?? ""}
          error={state.bpm ? t("bpmWrong") : undefined}
          inputMode="decimal"
          autoComplete="off"
          maxLength={6}
        />
        <FormField
          id="fit-key"
          name="key"
          label={t("key")}
          hint={t("keyHint")}
          defaultValue={view.fit?.key ? keyName(view.fit.key) : ""}
          error={state.key ? t("keyWrong") : undefined}
          autoComplete="off"
          maxLength={20}
        />
      </div>
      <p className="text-xs text-muted-foreground">{t("rule")}</p>
      <div className="flex flex-wrap gap-3">
        <Button type="submit">{t("show")}</Button>
        {view.fit ? (
          <Link
            href={addressOf({ ...view, fit: null })}
            onClick={onDone}
            className={buttonVariants({ variant: "outline" })}
          >
            {t("clear")}
          </Link>
        ) : null}
      </div>
    </form>
  );
}
