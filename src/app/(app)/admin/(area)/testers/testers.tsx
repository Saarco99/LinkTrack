import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { ActionForm } from "@/components/action-form";
import { PendingButton } from "@/components/pending-button";
import { PixelIcon } from "@/components/pixel/icons";
import { Badge } from "@/components/ui/badge";
import { env } from "@/lib/env";
import type { TestedFeature } from "@/server/domain/testing";
import { listTesters, type Tester } from "@/server/repositories/testers";
import { addTesterAction, removeTesterAction, setTesterFeatureAction } from "./actions";
import { TesterForm } from "./tester-form";

/**
 * Who tries a feature before everybody gets it. Once nothing is being tried,
 * only to take off the addresses that are still here. The page checked the admin.
 */
export async function TesterList({ inTesting }: { inTesting: readonly TestedFeature[] }) {
  const [t, testers] = await Promise.all([getTranslations("admin.testers"), listTesters()]);
  // The whole address, to copy into a message.
  const linkTo = (path: string) => {
    const address = new URL(path, env().APP_URL).href;
    return {
      address,
      link: (words: ReactNode) => (
        <a href={address} className="wrap-anywhere underline underline-offset-4">
          {words}
        </a>
      ),
    };
  };
  return (
    <section aria-labelledby="testers-heading" className="flex flex-col gap-4">
      <h2 id="testers-heading" className="font-pixel text-xl">
        {t("heading")}
      </h2>
      <p className="max-w-prose text-sm text-muted-foreground">
        {t(inTesting.length > 0 ? "explain" : "notInUse")}
      </p>
      {inTesting.length > 0 ? (
        <>
          <ul className="flex max-w-prose list-disc flex-col gap-1 ps-5 text-sm">
            {inTesting.includes("pool") ? (
              <>
                <li>{t.rich("poolSignUp", linkTo("/sign-up/listener"))}</li>
                <li>{t.rich("poolSignIn", linkTo("/pool"))}</li>
              </>
            ) : null}
            {inTesting.includes("artistPages") ? (
              <>
                <li>{t.rich("artistPagesSignUp", linkTo("/sign-up/artist"))}</li>
                <li>{t.rich("artistPagesSignIn", linkTo("/settings/artist-page"))}</li>
              </>
            ) : null}
            {inTesting.includes("sentToYou") ? (
              <>
                <li>{t.rich("sentToYouSignUp", linkTo("/sign-up/artist"))}</li>
                <li>{t.rich("sentToYouSignIn", linkTo("/pool/inbox?show=sent"))}</li>
              </>
            ) : null}
            {inTesting.includes("privatePools") ? (
              <>
                <li>{t.rich("privatePoolsMake", linkTo("/pool/private"))}</li>
                <li>{t("privatePoolsJoin")}</li>
              </>
            ) : null}
          </ul>
          <TesterForm action={addTesterAction} features={inTesting} />
        </>
      ) : null}
      <p role="status" className="text-muted-foreground">
        {t("count", { count: testers.length })}
      </p>
      {testers.length === 0 ? null : (
        <ul className="flex flex-col gap-2">
          {testers.map((tester) => (
            <li key={tester.email}>
              <TesterCard tester={tester} inTesting={inTesting} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export async function TesterCard({
  tester: { id, email, onServer, features, userId, state },
  inTesting,
}: {
  tester: Tester;
  inTesting: readonly TestedFeature[];
}) {
  const t = await getTranslations("admin.testers");
  return (
    <div className="flex min-w-0 flex-col gap-3 pixel-box border bg-card p-3">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-col items-start gap-1">
          {userId ? (
            <Link
              href={`/admin/users/${userId}`}
              className="text-sm wrap-anywhere underline underline-offset-4"
            >
              {email}
            </Link>
          ) : (
            <p className="text-sm wrap-anywhere">{email}</p>
          )}
          <Badge variant="outline">{t(`state.${state}`)}</Badge>
        </div>
        {id ? (
          <ActionForm action={removeTesterAction.bind(null, id)}>
            <PendingButton variant="outline" aria-label={t("removeWho", { email })}>
              {t("remove")}
            </PendingButton>
          </ActionForm>
        ) : null}
      </div>
      {inTesting.length === 0 ? null : (
        <ul aria-label={t("triesWho", { email })} className="flex flex-wrap gap-2">
          {inTesting.map((feature) => {
            const isOn = features.includes(feature);
            return (
              <li key={feature}>
                <ActionForm action={setTesterFeatureAction.bind(null, email, feature, !isOn)}>
                  <PendingButton
                    variant={isOn ? "secondary" : "outline"}
                    aria-pressed={isOn}
                    disabled={feature === "pool" && onServer}
                  >
                    <PixelIcon name={isOn ? "check" : "plus"} />
                    {t(`features.${feature}`)}
                  </PendingButton>
                </ActionForm>
              </li>
            );
          })}
        </ul>
      )}
      {onServer ? <p className="text-xs text-muted-foreground">{t("onServer")}</p> : null}
    </div>
  );
}
