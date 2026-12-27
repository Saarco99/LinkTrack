import { PageTitle } from "@/components/page-title";
import { PageLoading } from "@/components/pixel/page-loading";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { EmptyState } from "@/components/pixel/empty-state";
import { buttonVariants } from "@/components/ui/button";
import { requireMember } from "@/server/auth/session";
import { listContacts } from "@/server/repositories/contacts";
import { NewListForm } from "./new-list-form";

export default async function NewListPage() {
  const t = await getTranslations();
  return (
    <>
      <div className="flex flex-col gap-2">
        <Link
          href="/contacts/lists"
          className="tap-room text-sm text-muted-foreground hover:text-foreground"
        >
          ← {t("contacts.lists.backToLists")}
        </Link>
        <PageTitle tagline="listNew">{t("contacts.lists.new")}</PageTitle>
      </div>
      <Suspense fallback={<PageLoading>{t("common.loading")}</PageLoading>}>
        <NewList />
      </Suspense>
    </>
  );
}

async function NewList() {
  const [{ membership }, t] = await Promise.all([
    requireMember(),
    getTranslations("contacts.lists"),
  ]);
  const { contacts } = await listContacts(membership.workspaceId, { archived: false });
  // Sample people are made up and never messaged, so a list has no use for them.
  const people = contacts
    .filter((contact) => !contact.isSample)
    .map(({ id, name, alias, email }) => ({ id, name, alias, email }));
  if (people.length === 0) {
    return (
      <EmptyState
        action={
          <Link href="/contacts/new" className={buttonVariants()}>
            {t("addContact")}
          </Link>
        }
      >
        {t("noContacts")}
      </EmptyState>
    );
  }
  return <NewListForm people={people} />;
}
