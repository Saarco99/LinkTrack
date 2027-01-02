"use client";

import { useTranslations } from "next-intl";
import { FormError } from "@/components/form-error";
import { CheckboxField, SelectField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { useErrorText } from "@/components/use-error-text";
import { useFirstError } from "@/components/use-first-error";
import { useServerAction } from "@/components/use-server-action";
import { PRIVATE_DOWNLOADS } from "@/server/domain/pool-download";
import { STATEMENT_VERSION } from "@/server/domain/pool";
import { PRIVATE_POOL_TRACKS } from "@/server/domain/private-pool";
import type { AddTrackState } from "../../track-actions";

/** Which track, and the statement about the rights and AI. */
export function AddTrackForm({
  action,
  tracks,
  first,
  rights,
  rightsHint,
  downloadsHint,
}: {
  action: (previous: AddTrackState, formData: FormData) => Promise<AddTrackState>;
  tracks: { id: string; name: string }[];
  /** The track they came from, or nothing. */
  first: string;
  rights: string;
  rightsHint: string;
  /** What a download means for both sides. */
  downloadsHint: string;
}) {
  const t = useTranslations("pool.private.add");
  const errorText = useErrorText();
  const [state, send, pending] = useServerAction<AddTrackState>(action, { status: "idle" });
  const form = useFirstError(state);
  const failed = state.status === "error" ? state : null;
  const tDownloads = useTranslations("pool.private.downloads");
  const chosen = failed?.values.track ?? first;
  const downloads = failed?.values.downloads || "nobody";
  return (
    <form ref={form} action={send} className="flex flex-col gap-5" noValidate>
      <FormError
        message={
          failed?.problem ? t(`problem.${failed.problem}`, { count: PRIVATE_POOL_TRACKS }) : null
        }
      />
      <SelectField
        // React's reset after an action puts a select back to its first option.
        key={chosen}
        id="track"
        label={t("which")}
        defaultValue={chosen}
        options={[
          { value: "", label: t("pick") },
          ...tracks.map(({ id, name }) => ({ value: id, label: name })),
        ]}
        error={errorText(failed?.fieldErrors.track)}
      />
      <SelectField
        key={downloads}
        id="downloads"
        label={tDownloads("label")}
        hint={downloadsHint}
        defaultValue={downloads}
        options={PRIVATE_DOWNLOADS.map((value) => ({ value, label: tDownloads(value) }))}
        error={errorText(failed?.fieldErrors.downloads)}
      />
      <CheckboxField
        id="rights"
        value={STATEMENT_VERSION}
        label={rights}
        hint={rightsHint}
        defaultChecked={failed?.values.rights === String(STATEMENT_VERSION)}
        error={errorText(failed?.fieldErrors.rights)}
      />
      <Button type="submit" size="lg" pending={pending} className="self-start">
        {t("submit")}
      </Button>
    </form>
  );
}
