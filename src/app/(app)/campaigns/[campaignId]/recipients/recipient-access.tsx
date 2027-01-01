"use client";

import { askServer } from "@/components/press-notice";
import { useTranslations } from "next-intl";
import { useOptimistic, useState, useTransition } from "react";
import { NativeSelect } from "@/components/ui/native-select";
import type { CampaignRecipientView } from "@/server/repositories/campaigns";
import { playLimitOptions } from "../../play-limit-options";

type Access = NonNullable<CampaignRecipientView["access"]>;

/**
 * Downloads and the play limit for one recipient. It stays available after
 * sending, so access can be widened or taken back at any time. A change is
 * saved as it is made, so going on to the next step loses nothing.
 */
export function RecipientAccess({
  action,
  recipientId,
  name,
  channel,
  access,
}: {
  action: (formData: FormData) => Promise<void>;
  recipientId: string;
  name: string;
  channel: string;
  access: Access;
}) {
  const t = useTranslations("campaigns.recipients.access");
  const [shown, setShown] = useOptimistic(access);
  const [pending, startSaving] = useTransition();
  const [saved, setSaved] = useState(false);
  const downloadId = `download-${recipientId}`;
  const limitId = `plays-${recipientId}`;

  function save(next: Access) {
    const data = new FormData();
    if (next.allowDownload) data.set("allowDownload", "on");
    data.set("playLimit", next.playLimit === null ? "" : String(next.playLimit));
    startSaving(async () => {
      setShown(next);
      const result = await askServer(() => action(data));
      setSaved(result.reached);
    });
  }

  return (
    <div
      role="group"
      aria-label={t("label", { name, channel })}
      className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm"
    >
      <div className="flex items-center gap-2">
        <input
          id={downloadId}
          type="checkbox"
          checked={shown.allowDownload}
          onChange={(event) => save({ ...shown, allowDownload: event.target.checked })}
          className="size-4 accent-primary"
        />
        <label htmlFor={downloadId}>{t("download")}</label>
      </div>
      <div className="flex items-center gap-2">
        <label htmlFor={limitId}>{t("plays")}</label>
        <NativeSelect
          id={limitId}
          value={shown.playLimit === null ? "" : String(shown.playLimit)}
          onChange={(event) =>
            save({
              ...shown,
              playLimit: event.target.value === "" ? null : Number(event.target.value),
            })
          }
          size="sm"
        >
          {playLimitOptions(
            t("noLimit"),
            (count) => t("limitOption", { count }),
            access.playLimit,
          ).map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </NativeSelect>
      </div>
      <span className="text-muted-foreground">
        {shown.playLimit === null
          ? t("playsUsed", { plays: shown.plays })
          : t("playsUsedOf", { plays: shown.plays, limit: shown.playLimit })}
      </span>
      <span role="status" className="text-success">
        {saved && !pending ? t("saved") : null}
      </span>
    </div>
  );
}
