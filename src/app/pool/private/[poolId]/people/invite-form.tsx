"use client";

import { useTranslations } from "next-intl";
import { useId, useState, useSyncExternalStore } from "react";
import { FormError } from "@/components/form-error";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useErrorText } from "@/components/use-error-text";
import { useFirstError } from "@/components/use-first-error";
import { useServerAction } from "@/components/use-server-action";
import { INVITED_NAME_MAX } from "@/server/domain/private-pool";
import type { InviteState } from "../../actions";

/** Makes one link for one person, and shows it that once. */
export function InviteForm({
  action,
  full,
}: {
  action: (previous: InviteState, formData: FormData) => Promise<InviteState>;
  /** Why there is no room for one more; null while there is. */
  full: string | null;
}) {
  const t = useTranslations("pool.private.invite");
  const errorText = useErrorText();
  const [state, send, pending] = useServerAction<InviteState>(action, { status: "idle" });
  const form = useFirstError(state);
  const failed = state.status === "error" ? state : null;
  return (
    <div className="flex flex-col gap-4">
      {state.status === "ready" ? <Ready url={state.url} forWhom={state.forWhom} /> : null}
      {full ? (
        <p className="text-sm">{full}</p>
      ) : (
        <form ref={form} action={send} className="flex flex-col items-start gap-4" noValidate>
          <FormError message={failed?.refused ? t("refused") : null} />
          <div className="w-full">
            <FormField
              id="forWhom"
              label={t("forWhom")}
              hint={t("forWhomHint")}
              defaultValue={failed?.forWhom ?? ""}
              maxLength={INVITED_NAME_MAX}
              autoComplete="off"
              error={errorText(failed?.fieldErrors.forWhom)}
            />
          </div>
          <Button type="submit" pending={pending}>
            {t("submit")}
          </Button>
        </form>
      )}
    </div>
  );
}

const neverChanges = () => () => {};

function Ready({ url, forWhom }: { url: string; forWhom: string | null }) {
  const t = useTranslations("pool.private.invite");
  const id = useId();
  const [copied, setCopied] = useState<{ url: string; worked: boolean } | null>(null);
  const canShare = useSyncExternalStore(
    neverChanges,
    () => "share" in navigator,
    () => false,
  );
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied({ url, worked: true });
    } catch {
      // Refused, or an insecure page: the link stays on screen to copy by hand.
      setCopied({ url, worked: false });
    }
  };
  return (
    <div className="flex flex-col gap-3 pixel-box border border-success p-4">
      <p role="status" className="text-sm wrap-anywhere">
        {t("ready", { name: forWhom ?? "none" })}
      </p>
      <Label htmlFor={id}>{t("link")}</Label>
      <Input
        id={id}
        readOnly
        value={url}
        dir="ltr"
        className="font-mono"
        onFocus={(event) => event.currentTarget.select()}
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" onClick={copy}>
          {t("copy")}
        </Button>
        {canShare ? (
          <Button
            type="button"
            variant="outline"
            // Closing the share sheet is a refusal as well, and no error.
            onClick={() => void navigator.share({ url }).catch(() => undefined)}
          >
            {t("share")}
          </Button>
        ) : null}
        <p aria-live="polite" className="text-sm">
          {copied?.url === url ? t(copied.worked ? "copied" : "byHand") : null}
        </p>
      </div>
    </div>
  );
}
