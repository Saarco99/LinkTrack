import { ActionForm } from "@/components/action-form";
import { PageTitle } from "@/components/page-title";
import { PageLoading } from "@/components/pixel/page-loading";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { requireMember } from "@/server/auth/session";
import { normalizeListName } from "@/server/domain/contacts/lists";
import { getContactList } from "@/server/repositories/contact-lists";
import { listContacts } from "@/server/repositories/contacts";
import { addMembersAction } from "../actions";
import { listHref } from "../add-to-list-state";
import { PeoplePicker } from "../people-picker";

export default async function AddToListPage({ searchParams }: PageProps<"/contacts/lists/add">) {
  const t = await getTranslations();
  return (
    <Suspense fallback={<PageLoading>{t("common.loading")}</PageLoading>}>
      <AddPeople searchParams={searchParams} />
    </Suspense>
  );
}

async function AddPeople({ searchParams }: Pick<PageProps<"/contacts/lists/add">, "searchParams">) {
  const [{ membership }, params, t] = await Promise.all([
    requireMember(),
    searchParams,
    getTranslations("contacts.lists"),
  ]);
  const raw = Array.isArray(params.name) ? params.name[0] : params.name;
  const name = normalizeListName(raw ?? "");
  if (!name.ok) notFound();
  const list = await getContactList(membership.workspaceId, name.name);
  if (!list) redirect("/contacts/lists");

  const { contacts } = await listContacts(membership.workspaceId, { archived: false });
  // Sample people are made up and never messaged, so a list has no use for them.
  const others = contacts
    .filter((contact) => !contact.isSample && !contact.tags.includes(list.name))
    .map(({ id, name, alias, email }) => ({ id, name, alias, email }));
  const back = listHref(list.name);

  return (
    <>
      <div className="flex flex-col gap-2">
        <Link href={back} className="tap-room text-sm text-muted-foreground hover:text-foreground">
          ← {list.name}
        </Link>
        <PageTitle tagline="list">{t("addTitle")}</PageTitle>
      </div>
      {others.length === 0 ? (
        <p className="text-muted-foreground">{t("everyoneOnList")}</p>
      ) : (
        <ActionForm action={addMembersAction.bind(null, list.name)} className="flex flex-col gap-4">
          <PeoplePicker people={others} label={t("addHeading")} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit">{t("addSelected")}</Button>
            <Link href={back} className={buttonVariants({ variant: "ghost" })}>
              {t("addCancel")}
            </Link>
          </div>
        </ActionForm>
      )}
    </>
  );
}
