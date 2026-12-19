import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import Form from "next/form";
import Link from "next/link";
import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { FormField, SelectField } from "@/components/form-field";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { requireMember } from "@/server/auth/session";
import {
  CANDIDATE_LIMIT,
  listCampaignRecipients,
  listRecipientCandidates,
  type CampaignRecipientView,
} from "@/server/repositories/campaigns";
import { warmContactIds } from "@/server/domain/contacts/warmth";
import { contactWarmth } from "@/server/repositories/contact-warmth";
import { isSampleCampaign } from "@/server/repositories/sample-data";
import { listContactGenres, listContactTags } from "@/server/repositories/contacts";
import {
  addRecipientsAction,
  removeRecipientAction,
  updateRecipientAccessAction,
} from "../../actions";
import { playLimitOptions } from "../../play-limit-options";
import { CandidatePicker } from "./candidate-picker";

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function count(value: string | undefined): number | null {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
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
  const added = count(first(query.added));
  const skipped = count(first(query.skipped));
  const justCopied = first(query.copy) === "1";

  const [allMessages, candidates, tags, genres, warmth] = await Promise.all([
    listCampaignRecipients(membership.workspaceId, campaignId),
    listRecipientCandidates(membership.workspaceId, campaignId, { query: search, tag, genre }),
    listContactTags(membership.workspaceId),
    listContactGenres(membership.workspaceId),
    contactWarmth(membership.workspaceId),
  ]);
  const recipients = allMessages.filter((recipient) => recipient.kind === "initial");
  const filtered = search !== "" || tag !== "" || genre !== "";
  const base = `/campaigns/${campaignId}/recipients`;

  return (
    <div className="flex flex-col gap-8">
      {justCopied && added === null ? (
        <Alert role="status" className="border-2 border-signal">
          <AlertDescription className="flex flex-col gap-1">
            <span className="font-pixel text-base">{tCopy("title")}</span>
            <span>{tCopy("pickPeople")}</span>
          </AlertDescription>
        </Alert>
      ) : null}
      {added !== null ? (
        <Alert role="status">
          <AlertDescription>{t("addedNotice", { added, skipped: skipped ?? 0 })}</AlertDescription>
        </Alert>
      ) : null}

      <section aria-labelledby="current-heading" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="current-heading" className="font-pixel text-xl">
            {t("current", { count: recipients.length })}
          </h2>
          {recipients.length > 0 ? (
            <Link href={`/campaigns/${campaignId}/message`} className={buttonVariants()}>
              {t("next")}
            </Link>
          ) : null}
        </div>
        {recipients.length === 0 ? (
          <p className="text-muted-foreground">{t("none")}</p>
        ) : (
          <RecipientList recipients={recipients} />
        )}
      </section>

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
              <Link href={base} className="text-sm text-muted-foreground hover:text-foreground">
                {t("clear")}
              </Link>
            ) : null}
          </div>
        </Form>
        {candidates.length === 0 ? (
          <p className="text-muted-foreground">{filtered ? t("noMatches") : t("noContacts")}</p>
        ) : (
          <CandidatePicker
            action={addRecipientsAction.bind(null, campaignId)}
            candidates={candidates}
            warmIds={warmContactIds(warmth)}
          />
        )}
        {candidates.length === CANDIDATE_LIMIT ? (
          <p className="text-sm text-muted-foreground">
            {t("firstOnly", { count: CANDIDATE_LIMIT })}
          </p>
        ) : null}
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
            {recipient.state === "draft" || recipient.state === "cancelled" ? (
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
            <RecipientAccessForm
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

/**
 * Downloads and the play limit for one recipient. It stays available after
 * sending, so access can be widened or taken back at any time.
 */
async function RecipientAccessForm({
  recipientId,
  name,
  channel,
  access,
}: {
  recipientId: string;
  name: string;
  channel: string;
  access: NonNullable<CampaignRecipientView["access"]>;
}) {
  const t = await getTranslations("campaigns.recipients.access");
  const downloadId = `download-${recipientId}`;
  const limitId = `plays-${recipientId}`;
  return (
    <form
      action={updateRecipientAccessAction.bind(null, recipientId)}
      aria-label={t("label", { name, channel })}
      className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm"
    >
      <div className="flex items-center gap-2">
        <input
          id={downloadId}
          name="allowDownload"
          type="checkbox"
          defaultChecked={access.allowDownload}
          className="size-4 accent-primary"
        />
        <label htmlFor={downloadId}>{t("download")}</label>
      </div>
      <div className="flex items-center gap-2">
        <label htmlFor={limitId}>{t("plays")}</label>
        <NativeSelect
          id={limitId}
          name="playLimit"
          defaultValue={access.playLimit === null ? "" : String(access.playLimit)}
          size="sm"
        >
          {playLimitOptions(
            t("noLimit"),
            (count) => t("limitOption", { count }),
            access.playLimit,
          ).map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </NativeSelect>
      </div>
      <span className="text-muted-foreground">
        {access.playLimit === null
          ? t("playsUsed", { plays: access.plays })
          : t("playsUsedOf", { plays: access.plays, limit: access.playLimit })}
      </span>
      <Button type="submit" variant="outline" size="sm">
        {t("save")}
      </Button>
    </form>
  );
}

export default async function RecipientsPage({
  params,
  searchParams,
}: PageProps<"/campaigns/[campaignId]/recipients">) {
  const t = await getTranslations("common");
  return (
    <Suspense fallback={<p className="text-muted-foreground">{t("loading")}</p>}>
      <RecipientsStep params={params} searchParams={searchParams} />
    </Suspense>
  );
}
