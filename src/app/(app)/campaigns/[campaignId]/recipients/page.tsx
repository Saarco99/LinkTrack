import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import Form from "next/form";
import Link from "next/link";
import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { FormField, SelectField } from "@/components/form-field";
import { PixelIcon } from "@/components/pixel/icons";
import { PageLoading } from "@/components/pixel/page-loading";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { requireMember } from "@/server/auth/session";
import {
  CANDIDATE_LIMIT,
  getCampaign,
  listAccountChoices,
  listCampaignRecipients,
  listRecipientCandidates,
  type CampaignRecipientView,
} from "@/server/repositories/campaigns";
import { goesByHand } from "@/server/domain/assisted-queue";
import { parseStepNotice } from "@/server/domain/campaign-steps";
import { warmContactIds } from "@/server/domain/contacts/warmth";
import { contactWarmth } from "@/server/repositories/contact-warmth";
import { isSampleCampaign } from "@/server/repositories/sample-data";
import { listContactGenres, listContactTags } from "@/server/repositories/contacts";
import {
  addRecipientsAction,
  removeRecipientAction,
  updateRecipientAccessAction,
} from "../../actions";
import { StepNoticeBox } from "../../step-notice";
import { CandidatePicker } from "./candidate-picker";
import { RecipientAccess } from "./recipient-access";

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

async function RecipientsStep({
  params,
  searchParams,
}: Pick<PageProps<"/campaigns/[campaignId]/recipients">, "params" | "searchParams">) {
  const [{ campaignId }, query, { membership }, t, tCopy] = await Promise.all([
    params,
    searchParams,
    requireMember(),
    getTranslations("campaigns.recipients"),
    getTranslations("campaigns.runAgain.notice"),
  ]);
  if (!z.uuid().safeParse(campaignId).success) notFound();
  // Nobody joins the sample campaign: only its review shows.
  if (await isSampleCampaign(membership.workspaceId, campaignId)) {
    redirect(`/campaigns/${campaignId}/review`);
  }
  const search = first(query.q)?.trim().slice(0, 200) ?? "";
  const tag = first(query.tag)?.trim().slice(0, 50) ?? "";
  const genre = first(query.genre)?.trim().slice(0, 50) ?? "";
  const notice = parseStepNotice(query);
  const justCopied = first(query.copy) === "1";

  const [campaign, allMessages, candidates, tags, genres, warmth, accounts] = await Promise.all([
    getCampaign(membership.workspaceId, campaignId),
    listCampaignRecipients(membership.workspaceId, campaignId),
    listRecipientCandidates(membership.workspaceId, campaignId, { query: search, tag, genre }),
    listContactTags(membership.workspaceId),
    listContactGenres(membership.workspaceId),
    contactWarmth(membership.workspaceId),
    listAccountChoices(membership.workspaceId),
  ]);
  if (!campaign) notFound();
  const recipients = allMessages.filter((recipient) => recipient.kind === "initial");
  const resetKey =
    notice?.kind === "added" ? `${allMessages.length}:${notice.added}:${notice.skipped}` : null;
  const filtered = search !== "" || tag !== "" || genre !== "";
  const base = `/campaigns/${campaignId}/recipients`;

  return (
    <div className="flex flex-col gap-8">
      {justCopied && notice === null ? (
        <Alert role="status" className="border-2 border-signal">
          <AlertDescription className="flex flex-col gap-1">
            <span className="font-pixel text-base">{tCopy("title")}</span>
            <span>{tCopy("pickPeople")}</span>
          </AlertDescription>
        </Alert>
      ) : null}
      {/* Keyed, so a second round of picks is told, and read out, again. */}
      {notice ? <StepNoticeBox key={resetKey} campaignId={campaignId} notice={notice} /> : null}

      {/* On a phone the campaign's own list is under everyone who can be added. */}
      {recipients.length > 0 ? (
        <Link
          href="#current-heading"
          className="flex min-h-11 items-center gap-3 pixel-box border bg-card px-4 py-2 hover:text-primary focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none md:hidden"
        >
          <PixelIcon name="down" className="size-3 shrink-0" />
          {t("current", { count: recipients.length })}
        </Link>
      ) : null}

      <section aria-labelledby="add-heading" className="flex flex-col gap-4">
        <h2 id="add-heading" className="font-pixel text-xl">
          {t("add")}
        </h2>
        {/* Keyed by the applied value, so "Clear filters" empties the fields too (see Contacts). */}
        <Form
          action={base}
          aria-label={t("filters")}
          className="grid items-end gap-4 md:grid-cols-[2fr_1fr_1fr_auto]"
        >
          <FormField
            key={`q-${search}`}
            id="q"
            type="search"
            label={t("search")}
            defaultValue={search}
            maxLength={200}
          />
          <SelectField
            key={`tag-${tag}`}
            id="tag"
            label={t("tag")}
            defaultValue={tag}
            options={[
              { value: "", label: t("allTags") },
              ...(tags.includes(tag) || tag === "" ? tags : [tag, ...tags]).map((value) => ({
                value,
                label: value,
              })),
            ]}
          />
          <SelectField
            key={`genre-${genre}`}
            id="genre"
            label={t("genre")}
            defaultValue={genre}
            options={[
              { value: "", label: t("allGenres") },
              ...(genres.includes(genre) || genre === "" ? genres : [genre, ...genres]).map(
                (value) => ({ value, label: value }),
              ),
            ]}
          />
          <div className="flex items-center gap-3">
            <Button type="submit" variant="secondary">
              {t("apply")}
            </Button>
            {filtered ? (
              <Link
                href={base}
                className="tap-room text-sm text-muted-foreground hover:text-foreground"
              >
                {t("clear")}
              </Link>
            ) : null}
          </div>
        </Form>
        {campaign.channelAccountId === null && accounts.length === 0 ? (
          <p className="border-s-2 border-signal ps-3 text-sm">
            {t("emailOff")}{" "}
            <Link href="/settings/email" className="underline underline-offset-4">
              {t("connectEmail")}
            </Link>
          </p>
        ) : null}
        <CandidatePicker
          action={addRecipientsAction.bind(null, campaignId)}
          candidates={candidates}
          warmIds={warmContactIds(warmth)}
          filters={{ q: search, tag, genre }}
          addedKeys={recipients.flatMap((recipient) =>
            recipient.contactId ? [`${recipient.contactId}:${recipient.channel}`] : [],
          )}
          resetKey={resetKey}
          inCampaign={recipients.length}
          messageWritten={campaign.subjectTemplate !== null}
          empty={
            <p className="text-muted-foreground">
              {filtered ? (
                t("noMatches")
              ) : (
                <>
                  {t("noContacts")}{" "}
                  <Link href="/contacts" className="underline">
                    {t("openContacts")}
                  </Link>
                </>
              )}
            </p>
          }
        >
          {candidates.length === CANDIDATE_LIMIT ? (
            <p className="text-sm text-muted-foreground">
              {t("firstOnly", { count: CANDIDATE_LIMIT })}
            </p>
          ) : null}
          {recipients.length > 0 ? (
            <section aria-labelledby="current-heading" className="flex flex-col gap-3">
              <h2
                id="current-heading"
                tabIndex={-1}
                className="scroll-mt-20 font-pixel text-xl outline-none"
              >
                {t("current", { count: recipients.length })}
              </h2>
              <RecipientList recipients={recipients} />
            </section>
          ) : null}
        </CandidatePicker>
      </section>
    </div>
  );
}

async function RecipientList({ recipients }: { recipients: CampaignRecipientView[] }) {
  const [t, tChannels] = await Promise.all([
    getTranslations("campaigns"),
    getTranslations("sent.channels"),
  ]);
  return (
    <ul className="divide-y divide-border pixel-box border">
      {recipients.map((recipient) => (
        <li key={recipient.recipientId} className="flex flex-col gap-2 px-4 py-3">
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-medium">{recipient.name || t("recipients.erased")}</span>
            <Badge variant="outline">{tChannels(recipient.channel)}</Badge>
            <span className="text-sm text-muted-foreground">{recipient.toAddress}</span>
            <Badge variant={recipient.state === "failed" ? "destructive" : "secondary"}>
              {t(`states.${recipient.state}`)}
            </Badge>
            {goesByHand(recipient.channel, recipient.state) ? (
              <Badge variant="outline">{t("byHand")}</Badge>
            ) : null}
            {recipient.removable ? (
              <form
                action={removeRecipientAction.bind(null, recipient.recipientId)}
                className="ms-auto"
              >
                <Button
                  type="submit"
                  variant="ghost"
                  size="sm"
                  aria-label={t("recipients.removeNamed", {
                    name: recipient.name,
                    channel: tChannels(recipient.channel),
                  })}
                >
                  {t("recipients.remove")}
                </Button>
              </form>
            ) : null}
          </div>
          {recipient.access ? (
            <RecipientAccess
              action={updateRecipientAccessAction.bind(null, recipient.recipientId)}
              recipientId={recipient.recipientId}
              name={recipient.name || t("recipients.erased")}
              channel={tChannels(recipient.channel)}
              access={recipient.access}
            />
          ) : null}
        </li>
      ))}
    </ul>
  );
}

export default async function RecipientsPage({
  params,
  searchParams,
}: PageProps<"/campaigns/[campaignId]/recipients">) {
  const t = await getTranslations("common");
  return (
    <Suspense fallback={<PageLoading>{t("loading")}</PageLoading>}>
      <RecipientsStep params={params} searchParams={searchParams} />
    </Suspense>
  );
}
