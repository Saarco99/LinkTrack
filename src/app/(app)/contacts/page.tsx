import { PageTitle } from "@/components/page-title";
import { EmptyState } from "@/components/pixel/empty-state";
import Form from "next/form";
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { ContactAvatar } from "@/components/contact-avatar";
import { FilterPanel } from "@/components/filter-panel";
import { FormField, SelectField } from "@/components/form-field";
import { ListPager } from "@/components/list-pager";
import { PageLoading } from "@/components/pixel/page-loading";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge, badgeVariants } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { WarmBadge } from "@/components/warm-badge";
import { getArtistFormatter } from "@/i18n/artist-formatter";
import { cn } from "@/lib/utils";
import { requireMember } from "@/server/auth/session";
import { contactRoles } from "@/server/domain/contacts/contact-options";
import {
  appliedContactFilters,
  contactListFilter,
  contactListSearch,
  parseContactListParams,
  type AppliedContactFilter,
} from "@/server/domain/contacts/list-params";
import type { Warmth } from "@/server/domain/contacts/warmth";
import { countContactDuplicates } from "@/server/repositories/contact-duplicates";
import { contactWarmth } from "@/server/repositories/contact-warmth";
import { findNotContactable, findOwnOptOuts } from "@/server/services/suppression";
import { SampleBadge } from "../sample-data/sample-badge";
import { AddToListForm } from "./lists/add-to-list-form";
import { listHref } from "./lists/add-to-list-state";
import {
  countContactsForExport,
  listContactGenres,
  listContacts,
  listContactTags,
  type ContactSummary,
} from "@/server/repositories/contacts";

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function ContactsPage({ searchParams }: PageProps<"/contacts">) {
  const t = await getTranslations();
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <PageTitle tagline="contacts">{t("contacts.title")}</PageTitle>
        {/* Where the three don't fit in one row, the main button sits beside the title, not alone under the others. */}
        <Link href="/contacts/new" className={cn(buttonVariants(), "lg:order-last")}>
          {t("contacts.new")}
        </Link>
        <div className="flex flex-wrap gap-2 max-lg:basis-full lg:ms-auto">
          <Link href="/contacts/lists" className={buttonVariants({ variant: "outline" })}>
            {t("contacts.listsButton")}
          </Link>
          <Link href="/contacts/import" className={buttonVariants({ variant: "outline" })}>
            {t("contacts.importCsv")}
          </Link>
        </div>
      </div>
      <Suspense fallback={<PageLoading>{t("common.loading")}</PageLoading>}>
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
  const listParams = parseContactListParams(params);
  const { archived: showArchived, query, tag, genre, role, warmOnly, warmestFirst } = listParams;
  const applied = appliedContactFilters(listParams);
  const filtered = applied.length > 0;

  // Everybody's listening history, only for a list that is chosen or sorted by it.
  const byWarmth = warmOnly || warmestFirst;
  const [everyWarmth, tags, genres, duplicates] = await Promise.all([
    byWarmth ? contactWarmth(membership.workspaceId) : null,
    listContactTags(membership.workspaceId),
    listContactGenres(membership.workspaceId),
    showArchived ? 0 : countContactDuplicates(membership.workspaceId),
  ]);
  const filter = contactListFilter(listParams, everyWarmth ?? new Map());
  const [{ contacts, pages }, exportable] = await Promise.all([
    listContacts(membership.workspaceId, { ...filter, page: Number(first(params.page) ?? 1) }),
    countContactsForExport(membership.workspaceId, filter),
  ]);

  const contactIds = contacts.map((contact) => contact.id);
  const [reasons, ownOptOuts, warmth] = await Promise.all([
    findNotContactable(membership.workspaceId, contactIds),
    findOwnOptOuts(membership.workspaceId, contactIds),
    everyWarmth ?? contactWarmth(membership.workspaceId, contactIds),
  ]);
  const badges = new Map(
    contacts.flatMap((contact) => {
      const badge = offLimitsBadge(
        contact,
        ownOptOuts.has(contact.id),
        reasons.get(contact.id) === "opted_out",
      );
      return badge ? [[contact.id, badge] as const] : [];
    }),
  );

  // The same filters on every page; a filter change starts again at page 1.
  const hrefFor = (page: number) => {
    const search = contactListSearch(params);
    search.set("page", String(page));
    return `/contacts?${search}`;
  };
  const exportSearch = contactListSearch(params).toString();
  const clearHref = showArchived ? "/contacts?archived=1" : "/contacts";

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
      {duplicates > 0 ? (
        <Alert>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            {t("duplicates.notice", { count: duplicates })}
            <Link href="/contacts/duplicates" className={buttonVariants({ variant: "outline" })}>
              {t("duplicates.review")}
            </Link>
          </AlertDescription>
        </Alert>
      ) : null}
      {showArchived ? (
        <h2 id="archived-heading" className="font-pixel text-xl">
          {t("archivedHeading")}
        </h2>
      ) : null}
      {/* Six filters over an empty list only push the next step off a phone screen. */}
      {contacts.length === 0 && !filtered && !warmestFirst && !showArchived ? null : (
        <Filters
          query={query}
          tag={tag}
          genre={genre}
          role={role ?? ""}
          tags={tags}
          genres={genres}
          warmOnly={warmOnly}
          warmestFirst={warmestFirst}
          showArchived={showArchived}
          clearHref={clearHref}
          activeCount={applied.length + (warmestFirst ? 1 : 0)}
        />
      )}
      {contacts.length === 0 ? (
        <EmptyState
          action={
            filtered ? (
              // The filters are folded away on a phone, and their own link with them.
              <Link
                href={clearHref}
                className={cn(buttonVariants({ variant: "outline" }), "sm:hidden")}
              >
                {t("filters.clear")}
              </Link>
            ) : showArchived ? undefined : (
              <div className="flex flex-wrap justify-center gap-2">
                <Link href="/contacts/new" className={buttonVariants()}>
                  {t("emptyAdd")}
                </Link>
                <Link href="/contacts/import" className={buttonVariants({ variant: "outline" })}>
                  {t("emptyImport")}
                </Link>
              </div>
            )
          }
        >
          {filtered ? t("emptyFiltered") : showArchived ? t("emptyArchived") : t("empty")}
        </EmptyState>
      ) : showArchived ? (
        <ContactTable contacts={contacts} warmth={warmth} badges={badges} selectable={false} />
      ) : (
        <AddToListForm
          // Another page or filter: start with nobody ticked.
          key={contacts.map((contact) => contact.id).join()}
          lists={tags}
          people={contacts.filter((contact) => !contact.isSample).length}
        >
          <ContactTable contacts={contacts} warmth={warmth} badges={badges} selectable />
        </AddToListForm>
      )}
      <ListPager window={pages} hrefFor={hrefFor} />
      {exportable > 0 ? (
        <ExportButton
          href={`/api/contacts/export${exportSearch ? `?${exportSearch}` : ""}`}
          count={exportable}
          applied={applied}
        />
      ) : null}
      <Link
        href={showArchived ? "/contacts" : "/contacts?archived=1"}
        className="tap-room self-start text-sm text-muted-foreground hover:text-foreground"
      >
        {showArchived ? t("showActive") : t("showArchived")}
      </Link>
    </section>
  );
}

async function ExportButton({
  href,
  count,
  applied,
}: {
  href: string;
  count: number;
  /** Named in the line, since on a phone the filters may be folded away. */
  applied: readonly AppliedContactFilter[];
}) {
  const [t, tRoles, format] = await Promise.all([
    getTranslations("contacts.export"),
    getTranslations("contacts.roles"),
    getFormatter(),
  ]);
  const filters = format.list(
    applied.map((filter) =>
      filter.kind === "warm"
        ? t("applied.warm")
        : filter.kind === "role"
          ? t("applied.role", { value: tRoles(filter.value) })
          : t(`applied.${filter.kind}`, { value: filter.value }),
    ),
    { type: "conjunction" },
  );
  return (
    <div className="flex flex-wrap items-center gap-3">
      <a
        href={href}
        download
        aria-describedby="contacts-export-hint"
        className={buttonVariants({ variant: "outline" })}
      >
        {t("button")}
      </a>
      <p id="contacts-export-hint" className="text-sm text-muted-foreground">
        {applied.length > 0 ? t("hintFiltered", { count, filters }) : t("hint", { count })}
      </p>
    </div>
  );
}

function withCurrent(options: string[], current: string): string[] {
  return options.includes(current) || current === "" ? options : [current, ...options];
}

async function Filters({
  query,
  tag,
  genre,
  role,
  tags,
  genres,
  warmOnly,
  warmestFirst,
  showArchived,
  clearHref,
  activeCount,
}: {
  query: string;
  tag: string;
  genre: string;
  role: string;
  tags: string[];
  genres: string[];
  warmOnly: boolean;
  warmestFirst: boolean;
  showArchived: boolean;
  /** The same list without filters. */
  clearHref: string;
  /** Filters and a changed order, for the phone's Filter button and Clear filters. */
  activeCount: number;
}) {
  const t = await getTranslations("contacts");
  // Each field is keyed by its applied value: the browser keeps what was typed or
  // picked when only the default changes, so "Clear filters" would leave the old
  // choice in the form and the next search would apply it again.
  return (
    <FilterPanel
      toggle={t("filters.toggle")}
      activeCount={activeCount}
      activeLabel={t("filters.active", { count: activeCount })}
    >
      <Form
        action="/contacts"
        aria-label={t("filters.label")}
        className="grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-3"
      >
        {showArchived ? <input type="hidden" name="archived" value="1" /> : null}
        <FormField
          key={`q-${query}`}
          id="q"
          type="search"
          label={t("filters.search")}
          defaultValue={query}
          maxLength={200}
        />
        <SelectField
          key={`tag-${tag}`}
          id="tag"
          label={t("filters.tag")}
          defaultValue={tag}
          options={[
            { value: "", label: t("filters.allTags") },
            ...withCurrent(tags, tag).map((value) => ({ value, label: value })),
          ]}
        />
        <SelectField
          key={`genre-${genre}`}
          id="genre"
          label={t("filters.genre")}
          defaultValue={genre}
          options={[
            { value: "", label: t("filters.allGenres") },
            ...withCurrent(genres, genre).map((value) => ({ value, label: value })),
          ]}
        />
        <SelectField
          key={`role-${role}`}
          id="role"
          label={t("filters.role")}
          defaultValue={role}
          options={[
            { value: "", label: t("filters.allRoles") },
            ...contactRoles.map((value) => ({ value, label: t(`roles.${value}`) })),
          ]}
        />
        <SelectField
          key={`warm-${warmOnly}`}
          id="warm"
          label={t("filters.who")}
          defaultValue={warmOnly ? "1" : ""}
          options={[
            { value: "", label: t("filters.everyone") },
            { value: "1", label: t("filters.warmOnly") },
          ]}
        />
        <SelectField
          key={`sort-${warmestFirst}`}
          id="sort"
          label={t("filters.sort")}
          defaultValue={warmestFirst ? "warm" : ""}
          options={[
            { value: "", label: t("filters.sortName") },
            { value: "warm", label: t("filters.sortWarm") },
          ]}
        />
        <div className="flex items-center gap-3">
          <Button type="submit" variant="secondary">
            {t("filters.apply")}
          </Button>
          {activeCount > 0 ? (
            <Link
              href={clearHref}
              className="tap-room text-sm text-muted-foreground hover:text-foreground"
            >
              {t("filters.clear")}
            </Link>
          ) : null}
        </div>
      </Form>
    </FilterPanel>
  );
}

type OffLimitsBadge = "optedOutBadge" | "sharedOptOutBadge" | "doNotContactBadge";

/** Why someone gets no messages: their choice, that of someone at the same address, or the artist's. */
function offLimitsBadge(
  contact: ContactSummary,
  optedOut: boolean,
  addressOptedOut: boolean,
): OffLimitsBadge | null {
  if (optedOut) return "optedOutBadge";
  if (addressOptedOut) return "sharedOptOutBadge";
  return contact.doNotContact ? "doNotContactBadge" : null;
}

/** Name, nickname and the badges next to it, shared by the phone cards and the table. */
async function ContactName({
  contact,
  warm,
  offLimits,
  selectable,
}: {
  contact: ContactSummary;
  warm: boolean;
  offLimits: OffLimitsBadge | null;
  selectable: boolean;
}) {
  const t = await getTranslations("contacts");
  return (
    <div className="flex min-w-0 items-start gap-3">
      {/* Sample people are made up and never messaged, so they go on no list. */}
      {selectable && !contact.isSample ? (
        <input
          type="checkbox"
          name="contactId"
          value={contact.id}
          aria-label={t("addToList.selectPerson", { name: contact.name })}
          className="mt-2 size-5 shrink-0 accent-primary"
        />
      ) : null}
      <ContactAvatar url={contact.soundcloudAvatarUrl} />
      <div className="min-w-0 break-words">
        <Link
          href={`/contacts/${contact.id}`}
          className="tap-room inline-block max-w-full font-medium hover:underline"
        >
          {contact.name}
        </Link>
        {contact.alias ? <span className="text-muted-foreground"> · {contact.alias}</span> : null}
        {contact.tier ? (
          <Badge variant="outline" className="ms-2">
            {contact.tier}
          </Badge>
        ) : null}
        {warm ? <WarmBadge className="ms-2" /> : null}
        {offLimits ? (
          <Badge variant="destructive" className="ms-2">
            {t(offLimits)}
          </Badge>
        ) : null}
        {contact.isSample ? (
          <span className="ms-2">
            <SampleBadge />
          </span>
        ) : null}
      </div>
    </div>
  );
}

async function ChannelBadges({ contact }: { contact: ContactSummary }) {
  const t = await getTranslations("contacts");
  return (
    <ul className="flex flex-wrap gap-1">
      {(
        [
          ["email", contact.email],
          ["soundcloud", contact.soundcloudUrl],
          ["trackstack", contact.trackstackInboxUrl],
          ["instagram", contact.instagramHandle],
          ["whatsapp", contact.whatsappNumber],
        ] as const
      ).map(([channel, address]) =>
        address ? (
          <li key={channel}>
            <Badge variant="outline">{t(`channels.${channel}`)}</Badge>
          </li>
        ) : null,
      )}
    </ul>
  );
}

function TagBadges({ tags }: { tags: string[] }) {
  return (
    <ul className="flex flex-wrap gap-1">
      {tags.map((tag) => (
        <li key={tag}>
          <Link href={listHref(tag)} className={badgeVariants({ variant: "secondary" })}>
            {tag}
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** Whether there is history with someone: how many promos they got and opened. */
async function PromosGot({ warmth }: { warmth: Warmth | undefined }) {
  if (!warmth) return null;
  const t = await getTranslations("contacts");
  return (
    <p className="text-xs text-muted-foreground">
      {t("promosGot", { sent: warmth.sent, opened: warmth.opened })}
    </p>
  );
}

async function ContactTable({
  contacts,
  warmth,
  badges,
  selectable,
}: {
  contacts: ContactSummary[];
  warmth: ReadonlyMap<string, Warmth>;
  /** For the people who must not be messaged, by contact id. */
  badges: ReadonlyMap<string, OffLimitsBadge>;
  /** Ticks for "Add to list"; archived contacts are on no list. */
  selectable: boolean;
}) {
  const [t, format] = await Promise.all([getTranslations("contacts"), getArtistFormatter()]);
  const lastContacted = (contact: ContactSummary) =>
    contact.lastContactedAt
      ? format.dateTime(contact.lastContactedAt, { dateStyle: "medium" })
      : t("never");
  return (
    <>
      {/* Phones get one card per contact: a five-column table would scroll sideways. */}
      <ul aria-label={t("listLabel")} className="flex flex-col gap-3 md:hidden">
        {contacts.map((contact) => (
          <li key={contact.id} className="flex flex-col gap-2 pixel-box border p-4">
            <ContactName
              contact={contact}
              warm={warmth.get(contact.id)?.warm ?? false}
              offLimits={badges.get(contact.id) ?? null}
              selectable={selectable}
            />
            <p className="text-sm text-muted-foreground">
              {t("cardMeta", {
                role: t(`roles.${contact.role}`),
                lastContacted: lastContacted(contact),
              })}
            </p>
            <PromosGot warmth={warmth.get(contact.id)} />
            <ChannelBadges contact={contact} />
            {contact.tags.length > 0 ? <TagBadges tags={contact.tags} /> : null}
          </li>
        ))}
      </ul>
      <div className="hidden overflow-x-auto pixel-box border md:block">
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
                  <ContactName
                    contact={contact}
                    warm={warmth.get(contact.id)?.warm ?? false}
                    offLimits={badges.get(contact.id) ?? null}
                    selectable={selectable}
                  />
                </td>
                <td className="px-4 py-2">
                  {t(`roles.${contact.role}`)}
                  {contact.genres.length > 0 ? (
                    <p className="text-xs text-muted-foreground">{contact.genres.join(", ")}</p>
                  ) : null}
                </td>
                <td className="px-4 py-2">
                  <ChannelBadges contact={contact} />
                </td>
                <td className="px-4 py-2">
                  <TagBadges tags={contact.tags} />
                </td>
                <td className="px-4 py-2 whitespace-nowrap">
                  {lastContacted(contact)}
                  <PromosGot warmth={warmth.get(contact.id)} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
