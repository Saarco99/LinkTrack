import { PageTitle } from "@/components/page-title";
import Form from "next/form";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { ContactAvatar } from "@/components/contact-avatar";
import { FormField, SelectField } from "@/components/form-field";
import { ListPager } from "@/components/list-pager";
import { PageLoading } from "@/components/pixel/page-loading";
import { Button, buttonVariants } from "@/components/ui/button";
import { getArtistFormatter } from "@/i18n/artist-formatter";
import { requireMember } from "@/server/auth/session";
import { normalizeListName } from "@/server/domain/contacts/lists";
import { getContactList } from "@/server/repositories/contact-lists";
import { listContacts, type ContactSummary } from "@/server/repositories/contacts";
import { deleteListAction, removeMembersAction, renameListAction } from "../actions";
import { listHref } from "../add-to-list-state";
import { LastCampaign } from "../last-campaign";
import { DeleteListForm } from "./delete-list-form";
import { RemoveFromListForm } from "./remove-from-list-form";
import { RenameListForm } from "./rename-list-form";

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function ListPage({ searchParams }: PageProps<"/contacts/lists/view">) {
  const t = await getTranslations();
  return (
    <>
      <Link
        href="/contacts/lists"
        className="tap-room text-sm text-muted-foreground hover:text-foreground"
      >
        ← {t("contacts.lists.backToLists")}
      </Link>
      <Suspense fallback={<PageLoading>{t("common.loading")}</PageLoading>}>
        <ContactListView searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function ContactListView({
  searchParams,
}: Pick<PageProps<"/contacts/lists/view">, "searchParams">) {
  const [{ membership }, params, t] = await Promise.all([
    requireMember(),
    searchParams,
    getTranslations("contacts.lists"),
  ]);
  const name = normalizeListName(first(params.name) ?? "");
  if (!name.ok) notFound();
  const list = await getContactList(membership.workspaceId, name.name);
  // A list exists only while someone is on it: renamed, deleted or emptied elsewhere.
  if (!list) redirect("/contacts/lists");

  const query = first(params.q)?.trim().slice(0, 200) ?? "";
  const recentFirst = first(params.sort) === "recent";
  const { contacts, pages } = await listContacts(membership.workspaceId, {
    archived: false,
    tag: list.name,
    query,
    sort: recentFirst ? "lastContacted" : "name",
    page: Number(first(params.page) ?? 1),
  });
  const hrefFor = (page: number) => {
    const search = new URLSearchParams({ name: list.name });
    if (query) search.set("q", query);
    if (recentFirst) search.set("sort", "recent");
    search.set("page", String(page));
    return `/contacts/lists/view?${search}`;
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <PageTitle tagline="list">
          <span className="break-words">{list.name}</span>
        </PageTitle>
        <p>{t("members", { count: list.members })}</p>
        <LastCampaign last={list.lastCampaign} />
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Link
          href={`/campaigns/new?list=${encodeURIComponent(list.name)}`}
          className={buttonVariants()}
        >
          {t("sendTrack")}
        </Link>
        <Link
          href={`/contacts/lists/add?name=${encodeURIComponent(list.name)}`}
          className={buttonVariants({ variant: "outline" })}
        >
          {t("addPeople")}
        </Link>
      </div>

      <section aria-labelledby="people-heading" className="flex flex-col gap-4">
        <h2 id="people-heading" className="font-pixel text-xl">
          {t("peopleLabel")}
        </h2>
        {/* Keyed by the applied values, so "Show everyone" really clears the fields. */}
        <Form
          action="/contacts/lists/view"
          className="grid items-end gap-3 sm:grid-cols-[1fr_auto_auto]"
        >
          <input type="hidden" name="name" value={list.name} />
          <FormField
            key={`q-${query}`}
            id="q"
            type="search"
            label={t("search")}
            defaultValue={query}
            maxLength={200}
          />
          <SelectField
            key={`sort-${recentFirst}`}
            id="sort"
            label={t("sort")}
            defaultValue={recentFirst ? "recent" : ""}
            options={[
              { value: "", label: t("sortName") },
              { value: "recent", label: t("sortRecent") },
            ]}
          />
          <Button type="submit" variant="secondary">
            {t("show")}
          </Button>
        </Form>
        {contacts.length === 0 ? (
          <p className="text-muted-foreground">
            {t("nobodyMatches")}{" "}
            <Link href={listHref(list.name)} className="tap-room underline hover:text-foreground">
              {t("showEveryone")}
            </Link>
          </p>
        ) : (
          <RemoveFromListForm
            // A new page or search, or people removed: start with nobody ticked.
            key={contacts.map((contact) => contact.id).join()}
            action={removeMembersAction.bind(null, list.name)}
            people={contacts.length}
          >
            <ul aria-label={t("peopleLabel")} className="divide-y divide-border pixel-box border">
              {contacts.map((contact) => (
                <Member key={contact.id} contact={contact} />
              ))}
            </ul>
          </RemoveFromListForm>
        )}
        <ListPager window={pages} hrefFor={hrefFor} />
      </section>

      <section
        aria-labelledby="manage-heading"
        className="flex flex-col gap-4 border-t border-border pt-6"
      >
        <h2 id="manage-heading" className="font-pixel text-xl">
          {t("manageHeading")}
        </h2>
        <RenameListForm action={renameListAction.bind(null, list.name)} current={list.name} />
        <DeleteListForm
          action={deleteListAction.bind(null, list.name)}
          name={list.name}
          members={list.members}
        />
      </section>
    </div>
  );
}

/** One person on the list: a tick, their picture and name, how to reach them, when last contacted. */
async function Member({ contact }: { contact: ContactSummary }) {
  const [t, format] = await Promise.all([getTranslations("contacts.lists"), getArtistFormatter()]);
  return (
    <li className="flex items-start gap-3 px-4 py-3">
      <input
        type="checkbox"
        name="contactId"
        value={contact.id}
        aria-label={t("selectPerson", { name: contact.name })}
        className="mt-2 size-5 shrink-0 accent-primary"
      />
      <ContactAvatar url={contact.soundcloudAvatarUrl} />
      <div className="flex min-w-0 flex-col gap-0.5 break-words">
        <Link href={`/contacts/${contact.id}`} className="tap-room font-medium hover:underline">
          {contact.name}
          {contact.alias ? (
            <span className="font-normal text-muted-foreground"> · {contact.alias}</span>
          ) : null}
        </Link>
        {contact.email ? (
          <span className="text-sm text-muted-foreground">{contact.email}</span>
        ) : null}
        <span className="text-xs text-muted-foreground">
          {contact.lastContactedAt
            ? t("lastContacted", {
                date: format.dateTime(contact.lastContactedAt, { dateStyle: "medium" }),
              })
            : t("neverContacted")}
        </span>
      </div>
    </li>
  );
}
