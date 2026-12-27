import { PageTitle } from "@/components/page-title";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import { requireMember } from "@/server/auth/session";
import { EmptyState } from "@/components/pixel/empty-state";
import { PageLoading } from "@/components/pixel/page-loading";
import { listContactLists } from "@/server/repositories/contact-lists";
import { listHref } from "./add-to-list-state";
import { LastCampaign } from "./last-campaign";

export default async function ContactListsPage({ searchParams }: PageProps<"/contacts/lists">) {
  const t = await getTranslations();
  return (
    <>
      <div className="flex flex-col gap-2">
        <Link
          href="/contacts"
          className="tap-room text-sm text-muted-foreground hover:text-foreground"
        >
          ← {t("contacts.lists.backToContacts")}
        </Link>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <PageTitle tagline="lists">{t("contacts.lists.title")}</PageTitle>
          <Link href="/contacts/lists/new" className={buttonVariants()}>
            {t("contacts.lists.new")}
          </Link>
        </div>
        <p className="text-muted-foreground">{t("contacts.lists.description")}</p>
      </div>
      <Suspense fallback={<PageLoading>{t("common.loading")}</PageLoading>}>
        <Lists searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Lists({ searchParams }: Pick<PageProps<"/contacts/lists">, "searchParams">) {
  const [{ membership }, params, t] = await Promise.all([
    requireMember(),
    searchParams,
    getTranslations("contacts.lists"),
  ]);
  const lists = await listContactLists(membership.workspaceId);
  const notice = params.deleted === "1" ? t("deleted") : params.ended === "1" ? t("ended") : null;
  return (
    <>
      {notice ? (
        <Alert role="status">
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      ) : null}
      {lists.length === 0 ? (
        <EmptyState
          action={
            <Link href="/contacts/lists/new" className={buttonVariants()}>
              {t("emptyAdd")}
            </Link>
          }
        >
          {t("empty")}
        </EmptyState>
      ) : (
        <ul aria-label={t("title")} className="grid gap-3 sm:grid-cols-2">
          {lists.map((list) => (
            <li key={list.name} className="flex min-w-0 flex-col gap-1 pixel-box border p-4">
              <Link
                href={listHref(list.name)}
                className="tap-room font-medium break-words hover:underline"
              >
                {list.name}
              </Link>
              <span className="text-sm">{t("members", { count: list.members })}</span>
              <LastCampaign last={list.lastCampaign} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
