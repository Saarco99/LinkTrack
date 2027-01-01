import { ActionForm } from "@/components/action-form";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { ContactAvatar } from "@/components/contact-avatar";
import { PageTitle } from "@/components/page-title";
import { EmptyState } from "@/components/pixel/empty-state";
import { PageLoading } from "@/components/pixel/page-loading";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { requireMember } from "@/server/auth/session";
import { formatWhatsAppNumber } from "@/server/domain/contacts/whatsapp-number";
import { tellApart, type DuplicatePair } from "@/server/domain/contacts/duplicates";
import {
  findContactDuplicates,
  type DuplicateContactView,
} from "@/server/repositories/contact-duplicates";
import { dismissDuplicateAction, mergeContactsAction } from "../actions";
import { MergeForm } from "./merge-form";

export default async function DuplicatesPage() {
  const t = await getTranslations();
  return (
    <>
      <div className="flex flex-col gap-2">
        <Link
          href="/contacts"
          className="tap-room text-sm text-muted-foreground hover:text-foreground"
        >
          ← {t("contacts.backToList")}
        </Link>
        <PageTitle tagline="duplicates">{t("contacts.duplicates.title")}</PageTitle>
      </div>
      <Suspense fallback={<PageLoading>{t("common.loading")}</PageLoading>}>
        <PairList />
      </Suspense>
    </>
  );
}

async function PairList() {
  const [{ membership }, t] = await Promise.all([
    requireMember(),
    getTranslations("contacts.duplicates"),
  ]);
  const { pairs, contacts } = await findContactDuplicates(membership.workspaceId);
  const complete = pairs.flatMap((pair) => {
    const a = contacts.get(pair.a);
    const b = contacts.get(pair.b);
    return a && b ? [{ pair, a, b }] : [];
  });
  if (complete.length === 0) return <EmptyState>{t("none")}</EmptyState>;
  return (
    <>
      <p className="max-w-2xl text-muted-foreground">{t("description")}</p>
      <ul className="flex flex-col gap-6">
        {complete.map(({ pair, a, b }) => (
          <li key={`${pair.a}:${pair.b}`}>
            <PairCard pair={pair} a={a} b={b} />
          </li>
        ))}
      </ul>
    </>
  );
}

async function PairCard({
  pair,
  a,
  b,
}: {
  pair: DuplicatePair;
  a: DuplicateContactView;
  b: DuplicateContactView;
}) {
  const t = await getTranslations("contacts.duplicates");
  const pairId = `${pair.a}-${pair.b}`;
  const facts = (contact: DuplicateContactView) => [
    ...reachedAt(contact),
    contact.alias,
    contact.tags.join(", "),
    t("campaigns", { count: contact.campaigns }),
  ];
  const [detailA, detailB] = tellApart(facts(a), facts(b));
  return (
    <section
      aria-label={t("pairLabel", { first: a.name, second: b.name })}
      className="pixel-box flex flex-col gap-4 bg-card p-4"
    >
      <ul className="flex flex-wrap gap-2" aria-label={t("reasonsLabel")}>
        {pair.reasons.map((reason) => (
          <li key={reason}>
            <Badge variant="secondary">{t(`reasons.${reason}`)}</Badge>
          </li>
        ))}
      </ul>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Side contact={a} />
        <Side contact={b} />
      </div>
      <div className="flex flex-wrap items-end justify-between gap-4 border-t border-border pt-4">
        <MergeForm
          action={mergeContactsAction.bind(null, a.id, b.id)}
          sides={[
            { id: a.id, name: a.name, detail: detailA },
            { id: b.id, name: b.name, detail: detailB },
          ]}
          pairId={pairId}
        />
        <ActionForm action={dismissDuplicateAction.bind(null, a.id, b.id)}>
          <Button type="submit" variant="ghost">
            {t("dismiss")}
          </Button>
        </ActionForm>
      </div>
    </section>
  );
}

/** Where the contact can be reached, always in the same order; null where not. */
function reachedAt(contact: DuplicateContactView): (string | null)[] {
  return [
    contact.email,
    contact.soundcloudUrl,
    contact.trackstackInboxUrl,
    contact.instagramHandle,
    contact.whatsappNumber && formatWhatsAppNumber(contact.whatsappNumber),
  ];
}

async function Side({ contact }: { contact: DuplicateContactView }) {
  const t = await getTranslations("contacts.duplicates");
  const details = reachedAt(contact).filter((value) => value !== null);
  return (
    <div className="flex gap-3">
      <ContactAvatar url={contact.soundcloudAvatarUrl} size="md" />
      <div className="flex min-w-0 flex-col gap-1 text-sm">
        <Link href={`/contacts/${contact.id}`} className="tap-room font-medium hover:underline">
          {contact.name}
          {contact.alias ? (
            <span className="font-normal text-muted-foreground"> · {contact.alias}</span>
          ) : null}
        </Link>
        {details.map((detail) => (
          <span key={detail} className="truncate text-muted-foreground">
            {detail}
          </span>
        ))}
        {contact.tags.length > 0 ? (
          <span className="text-xs text-muted-foreground">
            {t("lists", { lists: contact.tags.join(", ") })}
          </span>
        ) : null}
        <span className="text-xs text-muted-foreground">
          {t("campaigns", { count: contact.campaigns })}
        </span>
      </div>
    </div>
  );
}
