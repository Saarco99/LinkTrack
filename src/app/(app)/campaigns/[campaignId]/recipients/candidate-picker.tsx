"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";
import { ListPager } from "@/components/list-pager";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { WarmBadge } from "@/components/warm-badge";
import { pageWindow } from "@/lib/pages";
import { RECIPIENT_CHANNELS, type RecipientChannel } from "@/server/domain/campaigns";
import type { RecipientCandidate } from "@/server/repositories/campaigns";

const PAGE_SIZE = 20;

type Selection = ReadonlyMap<string, ReadonlySet<RecipientChannel>>;

function withChannels(
  selection: Selection,
  contactId: string,
  channels: ReadonlySet<RecipientChannel>,
): Selection {
  const next = new Map(selection);
  if (channels.size === 0) next.delete(contactId);
  else next.set(contactId, channels);
  return next;
}

export function CandidatePicker({
  action,
  candidates,
  warmIds,
}: {
  action: (formData: FormData) => Promise<void>;
  candidates: RecipientCandidate[];
  /** Contacts who usually listen all the way through, to pick first. */
  warmIds: readonly string[];
}) {
  const t = useTranslations("campaigns.recipients");
  const tChannels = useTranslations("sent.channels");
  const format = useFormatter();
  const addable = candidates.filter(
    (candidate) => candidate.block === null && candidate.defaultChannel !== null,
  );
  const [selected, setSelected] = useState<Selection>(new Map());
  // The selection outlives a submit, so only channels still free count.
  const picksOf = (candidate: RecipientCandidate) =>
    candidate.block === null
      ? RECIPIENT_CHANNELS.filter(
          (channel) =>
            candidate.channels[channel] === "available" &&
            selected.get(candidate.contactId)?.has(channel),
        )
      : [];
  const chosen = addable.filter((candidate) => picksOf(candidate).length > 0).length;
  const [page, setPage] = useState(1);
  const pages = pageWindow(candidates.length, page, PAGE_SIZE);
  const onPage = candidates.slice(pages.offset, pages.offset + PAGE_SIZE);
  const onPageIds = new Set(onPage.map((candidate) => candidate.contactId));
  const allSelected = addable.length > 0 && chosen === addable.length;

  const toggleContact = (candidate: RecipientCandidate, checked: boolean) =>
    setSelected((previous) =>
      withChannels(
        previous,
        candidate.contactId,
        new Set(checked && candidate.defaultChannel ? [candidate.defaultChannel] : []),
      ),
    );
  const toggleChannel = (contactId: string, channel: RecipientChannel, checked: boolean) =>
    setSelected((previous) => {
      const channels = new Set(previous.get(contactId));
      if (checked) channels.add(channel);
      else channels.delete(channel);
      return withChannels(previous, contactId, channels);
    });
  const selectAll = (checked: boolean) =>
    setSelected(
      checked
        ? new Map(
            addable.map((candidate) => {
              const current = picksOf(candidate);
              return [
                candidate.contactId,
                new Set<RecipientChannel>(
                  current.length > 0 || candidate.defaultChannel === null
                    ? current
                    : [candidate.defaultChannel],
                ),
              ];
            }),
          )
        : new Map(),
    );

  return (
    <form action={action} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4 accent-primary"
            checked={allSelected}
            disabled={addable.length === 0}
            onChange={(event) => selectAll(event.target.checked)}
          />
          {t("selectAll", { count: addable.length })}
        </label>
        <Button type="submit" disabled={chosen === 0}>
          {t("addSelected", { count: chosen })}
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">{t("channelsHint")}</p>
      {/* Picks on another page stay in the form. */}
      {candidates
        .filter((candidate) => !onPageIds.has(candidate.contactId))
        .flatMap((candidate) =>
          picksOf(candidate).map((channel) => (
            <input
              key={`${candidate.contactId}:${channel}`}
              type="hidden"
              name="recipient"
              value={`${candidate.contactId}:${channel}`}
            />
          )),
        )}
      <ul className="divide-y divide-border pixel-box border">
        {onPage.map((candidate) => {
          const id = `candidate-${candidate.contactId}`;
          const blocked = candidate.block !== null;
          const picks = picksOf(candidate);
          const shown = RECIPIENT_CHANNELS.filter(
            (channel) => candidate.channels[channel] !== "no_address",
          );
          return (
            <li key={candidate.contactId} className="flex flex-col gap-2 px-4 py-2">
              <div className="flex flex-wrap items-center gap-3">
                <input
                  type="checkbox"
                  id={id}
                  className="size-4 accent-primary"
                  disabled={blocked}
                  checked={picks.length > 0}
                  onChange={(event) => toggleContact(candidate, event.target.checked)}
                  aria-describedby={blocked ? `${id}-block` : undefined}
                />
                <label htmlFor={id} className={blocked ? "text-muted-foreground" : "font-medium"}>
                  {candidate.name}
                  {candidate.alias ? (
                    <span className="font-normal text-muted-foreground"> · {candidate.alias}</span>
                  ) : null}
                </label>
                {warmIds.includes(candidate.contactId) ? <WarmBadge /> : null}
                {candidate.email ? (
                  <span className="text-sm text-muted-foreground">{candidate.email}</span>
                ) : null}
                {candidate.tags.map((tag) => (
                  <Badge key={tag} variant="secondary">
                    {tag}
                  </Badge>
                ))}
                {candidate.block ? (
                  <span id={`${id}-block`} className="ms-auto text-sm text-muted-foreground">
                    {t(`blocks.${candidate.block}`)}
                  </span>
                ) : null}
              </div>
              {candidate.receivedTrack && !blocked ? (
                <p className="ps-7 text-sm font-medium text-signal">
                  {candidate.receivedTrack.sentAt
                    ? t("receivedWarning", {
                        channel: tChannels(candidate.receivedTrack.channel),
                        date: format.dateTime(candidate.receivedTrack.sentAt, {
                          dateStyle: "medium",
                        }),
                      })
                    : t("onItsWayWarning", {
                        channel: tChannels(candidate.receivedTrack.channel),
                      })}
                </p>
              ) : null}
              {!blocked && shown.length > 0 ? (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 ps-7 text-sm">
                  <span className="text-muted-foreground">{t("sendBy")}</span>
                  {shown.map((channel) => {
                    const added = candidate.channels[channel] === "already_added";
                    const bounced = candidate.channels[channel] === "address_bounced";
                    const channelId = `${id}-${channel}`;
                    return (
                      <span key={channel} className="flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          id={channelId}
                          name="recipient"
                          value={`${candidate.contactId}:${channel}`}
                          className="size-4 accent-primary"
                          disabled={added || bounced}
                          checked={added || (!bounced && picks.includes(channel))}
                          onChange={(event) =>
                            toggleChannel(candidate.contactId, channel, event.target.checked)
                          }
                          aria-label={t("channelFor", {
                            channel: bounced
                              ? t("channelBounced", { channel: tChannels(channel) })
                              : tChannels(channel),
                            name: candidate.name,
                          })}
                        />
                        <label htmlFor={channelId} aria-hidden>
                          {added
                            ? t("channelAdded", { channel: tChannels(channel) })
                            : bounced
                              ? t("channelBounced", { channel: tChannels(channel) })
                              : tChannels(channel)}
                        </label>
                      </span>
                    );
                  })}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      <ListPager window={pages} onPage={setPage} />
    </form>
  );
}
