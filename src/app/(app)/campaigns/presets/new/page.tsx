import { PageTitle } from "@/components/page-title";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { requireMember } from "@/server/auth/session";
import { savePresetAction } from "../actions";
import { presetFormOptions } from "../load";
import { PresetForm } from "../preset-form";

export default async function NewPresetPage() {
  const t = await getTranslations();
  return (
    <>
      <div className="flex flex-col gap-2">
        <Link
          href="/campaigns/presets"
          className="text-sm text-muted-foreground hover:text-foreground"
        >
          ← {t("campaigns.presets.backToList")}
        </Link>
        <PageTitle tagline="presetNew">{t("campaigns.presets.new")}</PageTitle>
      </div>
      <Suspense fallback={<p className="text-muted-foreground">{t("common.loading")}</p>}>
        <NewPreset />
      </Suspense>
    </>
  );
}

async function NewPreset() {
  const [{ membership }, t] = await Promise.all([
    requireMember(),
    getTranslations("campaigns.message"),
  ]);
  const options = await presetFormOptions(membership.workspaceId);
  if (options.accounts.length === 0) {
    const tPresets = await getTranslations("campaigns.presets");
    return (
      <p className="text-muted-foreground">
        {tPresets("needsAccount")}{" "}
        <Link href="/settings/email" className="underline">
          {tPresets("connectEmail")}
        </Link>
      </p>
    );
  }
  return (
    <PresetForm
      action={savePresetAction.bind(null, null)}
      lists={options.lists}
      accounts={options.accounts}
      initial={{
        name: "",
        listName: options.lists[0]?.value ?? "",
        channelAccountId: options.accounts[0]?.value ?? "",
        subject: t("defaultSubject", { track: "{{track}}" }),
        body: t("defaultBody", {
          firstName: "{{nickname}}",
          track: "{{track}}",
          listenLink: "{{listen_link}}",
          artist: "{{artist}}",
        }),
        linkExpiryDays: "30",
        allowDownload: "",
        autoDraftOnNewTrack: "",
      }}
    />
  );
}
