import { PageTitle } from "@/components/page-title";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import { requireMember } from "@/server/auth/session";
import { listContactLists } from "@/server/repositories/contact-lists";

export default async function ContactListsPage({ searchParams }: PageProps<"/contacts/lists">) {
  const t = await getTranslations();
  return (
    <>
      <div className="flex flex-col gap-2">
        <Link href="/contacts" className="text-sm text-muted-foreground hover:text-foreground">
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
      <Suspense fallback={<p className="text-muted-foreground">{t("common.loading")}</p>}>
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
  return (
    <>
      {params.deleted === "1" ? (
        <Alert role="status">
          <AlertDescription>{t("deleted")}</AlertDescription>
        </Alert>
      ) : null}
      {lists.length === 0 ? (
        <p className="text-muted-foreground">{t("empty")}</p>
      ) : (
        <ul className="divide-y divide-border pixel-box border">
          {lists.map((list) => (
            <li key={list.name} className="flex items-center justify-between gap-4 px-4 py-3">
              <Link
                href={`/contacts/lists/edit?name=${encodeURIComponent(list.name)}`}
                className="font-medium hover:underline"
              >
                {list.name}
              </Link>
              <span className="text-sm text-muted-foreground">
                {t("members", { count: list.members })}
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
