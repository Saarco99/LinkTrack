import { PageTitle } from "@/components/page-title";
import { EmptyState } from "@/components/pixel/empty-state";
import Form from "next/form";
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { FormField, SelectField } from "@/components/form-field";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { requireMember } from "@/server/auth/session";
import { contactRoles, type ContactRole } from "@/server/domain/contacts/contact-input";
import {
  CONTACT_LIST_LIMIT,
  listContacts,
  listContactTags,
  type ContactSummary,
} from "@/server/repositories/contacts";

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function isRole(value: string | undefined): value is ContactRole {
  return (contactRoles as readonly string[]).includes(value ?? "");
}

export default async function ContactsPage({ searchParams }: PageProps<"/contacts">) {
  const t = await getTranslations();
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <PageTitle tagline="contacts">{t("contacts.title")}</PageTitle>
        <div className="flex gap-2">
          <Link href="/contacts/lists" className={buttonVariants({ variant: "outline" })}>
            {t("contacts.listsButton")}
          </Link>
          <Link href="/contacts/import" className={buttonVariants({ variant: "outline" })}>
            {t("contacts.importCsv")}
          </Link>
          <Link href="/contacts/new" className={buttonVariants()}>
            {t("contacts.new")}
          </Link>
        </div>
      </div>
      <Suspense fallback={<p className="text-muted-foreground">{t("common.loading")}</p>}>
        <ContactList searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function ContactList({ searchParams }: Pick<PageProps<"/contacts">, "searchParams">) {
  const [params, { membership }, t] = await Promise.all([
    searchParams,
    requireMember(),
    getTranslations("contacts"),
  ]);
  const showArchived = first(params.archived) === "1";
  const query = first(params.q)?.trim().slice(0, 200) ?? "";
  const tag = first(params.tag)?.trim().slice(0, 50) ?? "";
  const role = first(params.role);
  const filtered = query !== "" || tag !== "" || isRole(role);

  const [{ contacts, truncated }, tags] = await Promise.all([
    listContacts(membership.workspaceId, {
      archived: showArchived,
      query,
      tag,
      role: isRole(role) ? role : undefined,
    }),
    listContactTags(membership.workspaceId),
  ]);

  return (
    <section
      className="flex flex-col gap-4"
      aria-labelledby={showArchived ? "archived-heading" : undefined}
    >
      {first(params.erased) === "1" ? (
        <Alert role="status">
          <AlertDescription>{t("erased")}</AlertDescription>
        </Alert>
      ) : null}
      {showArchived ? (
        <h2 id="archived-heading" className="font-pixel text-xl">
          {t("archivedHeading")}
        </h2>
      ) : null}
      <Filters
        query={query}
        tag={tag}
        role={isRole(role) ? role : ""}
        tags={tags}
        showArchived={showArchived}
        filtered={filtered}
      />
      {contacts.length === 0 ? (
        <EmptyState>
          {filtered ? t("emptyFiltered") : showArchived ? t("emptyArchived") : t("empty")}
        </EmptyState>
      ) : (
        <ContactTable contacts={contacts} />
      )}
      {truncated ? (
        <p className="text-sm text-muted-foreground">
          {t("truncated", { count: CONTACT_LIST_LIMIT })}
        </p>
      ) : null}
      <Link
        href={showArchived ? "/contacts" : "/contacts?archived=1"}
        className="self-start text-sm text-muted-foreground hover:text-foreground"
      >
        {showArchived ? t("showActive") : t("showArchived")}
      </Link>
    </section>
  );
}

async function Filters({
  query,
  tag,
  role,
  tags,
  showArchived,
  filtered,
}: {
  query: string;
  tag: string;
  role: string;
  tags: string[];
  showArchived: boolean;
  filtered: boolean;
}) {
  const t = await getTranslations("contacts");
  const tagOptions = tags.includes(tag) || tag === "" ? tags : [tag, ...tags];
  return (
    <Form
      action="/contacts"
      aria-label={t("filters.label")}
      className="grid items-end gap-4 md:grid-cols-[2fr_1fr_1fr_auto]"
    >
      {showArchived ? <input type="hidden" name="archived" value="1" /> : null}
      <FormField
        id="q"
        type="search"
        label={t("filters.search")}
        defaultValue={query}
        maxLength={200}
      />
      <SelectField
        id="tag"
        label={t("filters.tag")}
        defaultValue={tag}
        options={[
          { value: "", label: t("filters.allTags") },
          ...tagOptions.map((value) => ({ value, label: value })),
        ]}
      />
      <SelectField
        id="role"
        label={t("filters.role")}
        defaultValue={role}
        options={[
          { value: "", label: t("filters.allRoles") },
          ...contactRoles.map((value) => ({ value, label: t(`roles.${value}`) })),
        ]}
      />
      <div className="flex items-center gap-3">
        <Button type="submit" variant="secondary">
          {t("filters.apply")}
        </Button>
        {filtered ? (
          <Link
            href={showArchived ? "/contacts?archived=1" : "/contacts"}
            className="text-sm text-muted-foreground hover:text-foreground"
          >
            {t("filters.clear")}
          </Link>
        ) : null}
      </div>
    </Form>
  );
}

async function ContactTable({ contacts }: { contacts: ContactSummary[] }) {
  const [t, format] = await Promise.all([getTranslations("contacts"), getFormatter()]);
  return (
    <div className="overflow-x-auto pixel-box border">
      <table className="w-full text-sm">
        <thead className="bg-muted/40 text-muted-foreground">
          <tr>
            <th scope="col" className="px-4 py-2 text-start font-pixel font-normal">
              {t("columns.name")}
            </th>
            <th scope="col" className="px-4 py-2 text-start font-pixel font-normal">
              {t("columns.role")}
            </th>
            <th scope="col" className="px-4 py-2 text-start font-pixel font-normal">
              {t("columns.channels")}
            </th>
            <th scope="col" className="px-4 py-2 text-start font-pixel font-normal">
              {t("columns.tags")}
            </th>
            <th scope="col" className="px-4 py-2 text-start font-pixel font-normal">
              {t("columns.lastContacted")}
            </th>
          </tr>
        </thead>
        <tbody>
          {contacts.map((contact) => (
            <tr key={contact.id} className="border-t border-border align-top">
              <td className="px-4 py-2">
                <Link href={`/contacts/${contact.id}`} className="font-medium hover:underline">
                  {contact.name}
                </Link>
                {contact.alias ? (
                  <span className="text-muted-foreground"> · {contact.alias}</span>
                ) : null}
                {contact.tier ? (
                  <Badge variant="outline" className="ms-2">
                    {contact.tier}
                  </Badge>
                ) : null}
                {contact.doNotContact ? (
                  <Badge variant="destructive" className="ms-2">
                    {t("doNotContactBadge")}
                  </Badge>
                ) : null}
              </td>
              <td className="px-4 py-2">{t(`roles.${contact.role}`)}</td>
              <td className="px-4 py-2">
                <ul className="flex flex-wrap gap-1">
                  {(
                    [
                      ["email", contact.email],
                      ["soundcloud", contact.soundcloudUrl],
                      ["trackstack", contact.trackstackInboxUrl],
                    ] as const
                  ).map(([channel, address]) =>
                    address ? (
                      <li key={channel}>
                        <Badge variant="outline">{t(`channels.${channel}`)}</Badge>
                      </li>
                    ) : null,
                  )}
                </ul>
              </td>
              <td className="px-4 py-2">
                <ul className="flex flex-wrap gap-1">
                  {contact.tags.map((tag) => (
                    <li key={tag}>
                      <Badge variant="secondary">{tag}</Badge>
                    </li>
                  ))}
                </ul>
              </td>
              <td className="px-4 py-2 whitespace-nowrap">
                {contact.lastContactedAt
                  ? format.dateTime(contact.lastContactedAt, { dateStyle: "medium" })
                  : t("never")}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
