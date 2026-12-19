import { PageTitle } from "@/components/page-title";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { Button } from "@/components/ui/button";
import { requireMember } from "@/server/auth/session";
import { normalizeListName } from "@/server/repositories/contact-lists";
import { listContacts } from "@/server/repositories/contacts";
import {
  addMembersAction,
  deleteListAction,
  removeMembersAction,
  renameListAction,
} from "../actions";
import { PeoplePicker } from "../people-picker";
import { RenameListForm } from "./rename-list-form";

export default async function EditListPage({ searchParams }: PageProps<"/contacts/lists/edit">) {
  const t = await getTranslations();
  return (
    <>
      <Link href="/contacts/lists" className="text-sm text-muted-foreground hover:text-foreground">
        ← {t("contacts.lists.backToLists")}
      </Link>
      <Suspense fallback={<p className="text-muted-foreground">{t("common.loading")}</p>}>
        <EditList searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function EditList({ searchParams }: Pick<PageProps<"/contacts/lists/edit">, "searchParams">) {
  const [{ membership }, params, t] = await Promise.all([
    requireMember(),
    searchParams,
    getTranslations("contacts.lists"),
  ]);
  const raw = Array.isArray(params.name) ? params.name[0] : params.name;
  const name = normalizeListName(raw ?? "");
  if (!name.ok) notFound();
  const list = name.name;

  const { contacts } = await listContacts(membership.workspaceId, { archived: false });
  const person = ({ id, name, alias, email }: (typeof contacts)[number]) => ({
    id,
    name,
    alias,
    email,
  });
  const members = contacts.filter((contact) => contact.tags.includes(list)).map(person);
  // Sample people are made up and never messaged, so a list has no use for them.
  const others = contacts
    .filter((contact) => !contact.isSample && !contact.tags.includes(list))
    .map(person);
  // Removing the last member ends the list.
  if (members.length === 0) redirect("/contacts/lists");

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <PageTitle tagline="list">{list}</PageTitle>
        <form action={deleteListAction.bind(null, list)}>
          <Button type="submit" variant="outline">
            {t("delete")}
          </Button>
        </form>
      </div>
      <RenameListForm action={renameListAction.bind(null, list)} current={list} />

      <form action={removeMembersAction.bind(null, list)} className="flex flex-col gap-3">
        <PeoplePicker people={members} label={t("membersHeading", { count: members.length })} />
        <Button type="submit" variant="outline" className="self-start">
          {t("removeSelected")}
        </Button>
      </form>

      {others.length > 0 ? (
        <form action={addMembersAction.bind(null, list)} className="flex flex-col gap-3">
          <PeoplePicker people={others} label={t("addHeading")} />
          <Button type="submit" className="self-start">
            {t("addSelected")}
          </Button>
        </form>
      ) : null}
    </div>
  );
}
