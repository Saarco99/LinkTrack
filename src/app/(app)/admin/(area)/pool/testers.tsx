import { ActionForm } from "@/components/action-form";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { PendingButton } from "@/components/pending-button";
import { Badge } from "@/components/ui/badge";
import { env } from "@/lib/env";
import { listPoolTesters, type PoolTester } from "@/server/repositories/pool-testers";
import { addTesterAction, removeTesterAction } from "./actions";
import { TesterForm } from "./tester-form";

/**
 * Who may use the pool before it opens to everybody. In the other modes only
 * to take off the addresses that are still here. The page checked the admin.
 */
export async function PoolTesters({ inUse, children }: { inUse: boolean; children: ReactNode }) {
  const [t, testers] = await Promise.all([
    getTranslations("admin.pool.testers"),
    listPoolTesters(),
  ]);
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
    <section aria-labelledby="pool-testers-heading" className="flex flex-col gap-4">
      <h2 id="pool-testers-heading" className="font-pixel text-xl">
        {t("heading")}
      </h2>
      {children}
      <p className="max-w-prose text-sm text-muted-foreground">
        {t(inUse ? "explain" : "notInUse")}
      </p>
      {inUse ? (
        <>
          <ul className="flex max-w-prose list-disc flex-col gap-1 ps-5 text-sm">
            <li>{t.rich("signUp", linkTo("/sign-up/listener"))}</li>
            <li>{t.rich("signIn", linkTo("/pool"))}</li>
          </ul>
          <TesterForm action={addTesterAction} />
        </>
      ) : null}
      <p role="status" className="text-muted-foreground">
        {t("count", { count: testers.length })}
      </p>
      {testers.length === 0 ? null : (
        <ul className="flex flex-col gap-2">
          {testers.map((tester) => (
            <li key={tester.email}>
              <Tester tester={tester} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export async function Tester({
  tester: { id, email, onServer, userId, state },
}: {
  tester: PoolTester;
}) {
  const t = await getTranslations("admin.pool.testers");
  return (
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 pixel-box border bg-card p-3">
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
        {onServer ? <p className="text-xs text-muted-foreground">{t("onServer")}</p> : null}
      </div>
      {id ? (
        <ActionForm action={removeTesterAction.bind(null, id)}>
          <PendingButton variant="outline" aria-label={t("removeWho", { email })}>
            {t("remove")}
          </PendingButton>
        </ActionForm>
      ) : null}
    </div>
  );
}
