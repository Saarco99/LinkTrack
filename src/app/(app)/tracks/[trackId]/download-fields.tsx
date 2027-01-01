"use client";

import { useServerAction } from "@/components/use-server-action";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import {
  POOL_DOWNLOADS,
  POOL_DOWNLOAD_FILES,
  type PoolDownloadFile,
  type PoolDownloads,
} from "@/server/domain/pool-download";
import type { SavedState } from "./pool-actions";

const RADIO =
  "mt-0.5 size-4 shrink-0 accent-primary focus-visible:outline-2 focus-visible:outline-ring";

/** Who may download a track of the pool, and which file they get. */
export function DownloadFields({
  downloads,
  downloadFile,
  marksOn,
}: {
  downloads: string;
  downloadFile: string;
  /** This server can put a mark into a copy. */
  marksOn: boolean;
}) {
  const t = useTranslations("tracks.pool.downloads");
  const choice = (name: string, value: string, chosen: string, label: string, hint?: string) => (
    <label key={value} className="flex min-h-11 cursor-pointer items-start gap-2 py-2 text-sm">
      <input
        type="radio"
        name={name}
        value={value}
        defaultChecked={value === chosen}
        className={RADIO}
      />
      <span className="flex min-w-0 flex-col gap-0.5">
        {label}
        {hint ? <span className="text-xs text-muted-foreground">{hint}</span> : null}
      </span>
    </label>
  );
  return (
    // The file matters only while somebody can get it. CSS follows the radio itself, also before the page is ready.
    <div className="group flex flex-col gap-4">
      <fieldset>
        <legend className="text-sm font-medium">{t("who")}</legend>
        {POOL_DOWNLOADS.map((value) =>
          choice("downloads", value, downloads, t(value), t(`${value}Hint`)),
        )}
      </fieldset>
      <fieldset className="group-has-[input[value=nobody]:checked]:hidden">
        <legend className="text-sm font-medium">{t("file")}</legend>
        {POOL_DOWNLOAD_FILES.map((value) =>
          choice(
            "downloadFile",
            value,
            downloadFile,
            t(value),
            value === "upload" && marksOn ? t("uploadHint") : undefined,
          ),
        )}
        <p className="pt-1 text-xs text-muted-foreground">{t(marksOn ? "marked" : "unmarked")}</p>
      </fieldset>
    </div>
  );
}

/** For a track that is in: counts from the moment it is saved. */
export function ChangeDownloads({
  action,
  downloads,
  downloadFile,
  marksOn,
}: {
  action: (state: SavedState, formData: FormData) => Promise<SavedState>;
  downloads: PoolDownloads;
  downloadFile: PoolDownloadFile;
  marksOn: boolean;
}) {
  const t = useTranslations("tracks.pool.downloads");
  const [answer, send, pending, notReached] = useServerAction(action, "idle");
  // The answer belongs to the choice that was sent, not to one made since.
  const [isChanged, setChanged] = useState(false);
  const state = isChanged ? "idle" : answer;
  return (
    <form
      action={(formData) => {
        setChanged(false);
        send(formData);
      }}
      onChange={() => setChanged(true)}
      className="flex max-w-xl flex-col items-start gap-3 border-t pt-4"
    >
      <DownloadFields
        // React's reset after an action goes back to what the form began with.
        key={`${downloads}-${downloadFile}`}
        downloads={downloads}
        downloadFile={downloadFile}
        marksOn={marksOn}
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="outline" pending={pending}>
          {t("save")}
        </Button>
        <span role="status" className="text-sm text-muted-foreground">
          {state === "saved" && !pending && !notReached ? t("saved") : null}
        </span>
      </div>
      <FormError message={state === "error" ? t("failed") : null} />
    </form>
  );
}
