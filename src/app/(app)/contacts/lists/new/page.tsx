import { PageTitle } from "@/components/page-title";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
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
          className="text-sm text-muted-foreground hover:text-foreground"
        >
          ← {t("contacts.lists.backToLists")}
        </Link>
        <PageTitle tagline="listNew">{t("contacts.lists.new")}</PageTitle>
      </div>
      <Suspense fallback={<p className="text-muted-foreground">{t("common.loading")}</p>}>
        <NewList />
      </Suspense>
    </>
  );
}

async function NewList() {
  const { membership } = await requireMember();
  const { contacts } = await listContacts(membership.workspaceId, { archived: false });
  return (
    <NewListForm
      people={contacts.map(({ id, name, alias, email }) => ({ id, name, alias, email }))}
    />
  );
}
