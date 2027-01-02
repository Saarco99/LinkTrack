"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { FormError } from "@/components/form-error";
import { SelectField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { useServerAction } from "@/components/use-server-action";
import { PRIVATE_DOWNLOADS, type PoolDownloadFile } from "@/server/domain/pool-download";
import type { SavedState } from "./pool-actions";

/** Whether people in one private pool may download the track. Counts from the moment it is saved. */
export function PrivateDownloadsForm({
  action,
  poolId,
  label,
  saveLabel,
  downloadFile,
}: {
  action: (state: SavedState, formData: FormData) => Promise<SavedState>;
  poolId: string;
  /** Both name the pool: there is a form for each one. */
  label: string;
  saveLabel: string;
  downloadFile: PoolDownloadFile | null;
}) {
  const t = useTranslations("pool.private.downloads");
  const [answer, send, pending, notReached] = useServerAction(action, "idle");
  // The answer belongs to the choice that was sent, not to one made since.
  const [isChanged, setChanged] = useState(false);
  const state = isChanged ? "idle" : answer;
  const saved = downloadFile ?? "nobody";
  return (
    <form
      action={(formData) => {
        setChanged(false);
        send(formData);
      }}
      onChange={() => setChanged(true)}
      className="flex w-full flex-col gap-2"
    >
      <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1 basis-56">
          <SelectField
            // React's reset after an action goes back to what the form began with.
            key={saved}
            id={`downloads-${poolId}`}
            name="downloads"
            label={label}
            defaultValue={saved}
            options={PRIVATE_DOWNLOADS.map((value) => ({ value, label: t(value) }))}
          />
        </div>
        <Button type="submit" variant="outline" pending={pending} aria-label={saveLabel}>
          {t("save")}
        </Button>
      </div>
      <p role="status" className="text-sm text-muted-foreground empty:hidden">
        {state === "saved" && !pending && !notReached ? t("saved") : null}
      </p>
      <FormError message={state === "error" ? t("failed") : null} />
    </form>
  );
}
