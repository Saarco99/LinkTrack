"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useId } from "react";
import { Button } from "@/components/ui/button";
import { useHydrated } from "@/components/use-hydrated";
import { WarmBadge } from "@/components/warm-badge";
import {
  canBePicked,
  channelChoices,
  noteFor,
  waysFor,
  type PersonPick,
} from "@/server/domain/campaign-recipients";
import type { RecipientChannel } from "@/server/domain/campaigns";
import type { RecipientCandidate } from "@/server/repositories/campaigns";

/** "Email", or "WhatsApp, by hand": the ways one person gets the track. */
export function useWaysText(): (channels: readonly RecipientChannel[]) => string {
  const t = useTranslations("campaigns.recipients");
  const tChannels = useTranslations("sent.channels");
  return (channels) =>
    channels
      .map((channel) =>
        channel === "email" ? tChannels(channel) : t("byHand", { channel: tChannels(channel) }),
      )
      .join(" · ");
}

function addressOf(person: RecipientCandidate, channel: RecipientChannel): string {
  const address = {
    email: person.email,
    soundcloud: person.soundcloudUrl,
    trackstack: person.trackstackInboxUrl,
    instagram: person.instagramHandle && `@${person.instagramHandle}`,
    whatsapp: person.whatsappNumber,
  }[channel];
  return address?.replace(/^https?:\/\/(www\.)?/, "") ?? "";
}

/** One person: the row picks them, "Change" opens the other ways to reach them. */
export function PersonRow({
  person,
  pick,
  warm,
  showAddress,
  open,
  onPick,
  onChannel,
  onOpen,
}: {
  person: RecipientCandidate;
  pick: PersonPick | undefined;
  /** Usually listens all the way through. */
  warm: boolean;
  /** Someone else on the page has the same name. */
  showAddress: boolean;
  open: boolean;
  onPick: (on: boolean) => void;
  onChannel: (channel: RecipientChannel, on: boolean) => void;
  onOpen: (open: boolean) => void;
}) {
  const t = useTranslations("campaigns.recipients");
  const id = useId();
  const note = useNote(person);
  const waysText = useWaysText();
  const blocked = !canBePicked(person);
  const ready = useHydrated();
  const choices = channelChoices(person);
  const [firstWay] = choices;
  return (
    <li className="border-s-2 border-s-transparent has-[[data-person]:checked]:border-s-primary">
      <div className="flex items-center gap-2 pe-2">
        <label
          className={
            blocked
              ? "flex min-h-14 min-w-0 flex-1 items-center gap-3 py-1.5 ps-3 text-muted-foreground"
              : "flex min-h-14 min-w-0 flex-1 cursor-pointer items-center gap-3 py-1.5 ps-3"
          }
        >
          <input
            type="checkbox"
            data-person
            className="size-5 shrink-0 accent-primary"
            // A tick made before the page is ready would show and pick nobody.
            disabled={blocked || !ready}
            checked={pick !== undefined}
            onChange={(event) => onPick(event.target.checked)}
            aria-labelledby={`${id}-name`}
            aria-describedby={`${id}-about`}
          />
          <span className="flex min-w-0 flex-1 flex-col">
            <span id={`${id}-name`} className={blocked ? "break-words" : "font-medium break-words"}>
              {person.name}
              {person.alias ? (
                <span className="font-normal text-muted-foreground"> · {person.alias}</span>
              ) : null}
            </span>
            <span id={`${id}-about`} className="flex flex-col text-sm">
              {blocked ? null : (
                <span className="flex flex-wrap items-center gap-x-2 text-muted-foreground">
                  {waysText(waysFor(person, pick))}
                  {warm ? <WarmBadge /> : null}
                </span>
              )}
              {showAddress && firstWay ? (
                <span className="break-all text-muted-foreground">
                  {addressOf(person, firstWay)}
                </span>
              ) : null}
              {note ? <span className={blocked ? undefined : "text-signal"}>{note}</span> : null}
            </span>
          </span>
        </label>
        {!blocked && choices.length > 1 ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-expanded={open}
            aria-controls={`${id}-ways`}
            aria-label={t("changeFor", { name: person.name })}
            onClick={() => onOpen(!open)}
          >
            {t("change")}
          </Button>
        ) : null}
      </div>
      {open && !blocked ? (
        <div
          id={`${id}-ways`}
          role="group"
          aria-label={t("ways.title", { name: person.name })}
          className="flex flex-col border-t border-border bg-card px-3 py-2"
        >
          <p className="text-sm text-muted-foreground">{t("ways.hint")}</p>
          {choices.map((channel) => (
            <ChannelBox
              key={channel}
              person={person}
              channel={channel}
              picked={pick?.channels.has(channel) ?? false}
              onToggle={(on) => onChannel(channel, on)}
            />
          ))}
        </div>
      ) : null}
    </li>
  );
}

/** The one short note on a row, in words. */
function useNote(person: RecipientCandidate): string | null {
  const t = useTranslations("campaigns.recipients");
  const tChannels = useTranslations("sent.channels");
  const format = useFormatter();
  const note = noteFor(person);
  const inCampaign = (channels: readonly RecipientChannel[]) =>
    t("notes.inCampaign", {
      channels: format.list(channels.map((channel) => tChannels(channel))),
    });
  switch (note?.kind) {
    case undefined:
      return null;
    case "block":
      return t(`blocks.${note.block}`);
    case "email_bounced":
      return t("blocks.email_bounced");
    case "in_campaign":
      return inCampaign(note.channels);
    case "received": {
      const { what, sentAt } = note.received;
      const received = sentAt
        ? t(`notes.${what}.sent`, { date: format.dateTime(sentAt, { dateStyle: "medium" }) })
        : t(`notes.${what}.onItsWay`);
      return note.inCampaign.length > 0
        ? t("notes.both", { inCampaign: inCampaign(note.inCampaign), received })
        : received;
    }
  }
}

/** One way to send to one person. */
function ChannelBox({
  person,
  channel,
  picked,
  onToggle,
}: {
  person: RecipientCandidate;
  channel: RecipientChannel;
  picked: boolean;
  onToggle: (on: boolean) => void;
}) {
  const t = useTranslations("campaigns.recipients");
  const tChannels = useTranslations("sent.channels");
  const id = useId();
  const status = person.channels[channel];
  const available = status === "available";
  const added = status === "already_added";
  const way = tChannels(channel);
  return (
    <label
      className={
        available
          ? "flex min-h-11 cursor-pointer items-center gap-3 py-1 text-sm"
          : "flex min-h-11 items-center gap-3 py-1 text-sm text-muted-foreground"
      }
    >
      <input
        type="checkbox"
        className="size-5 shrink-0 accent-primary"
        disabled={!available}
        checked={added || (available && picked)}
        onChange={(event) => onToggle(event.target.checked)}
        aria-labelledby={`${id}-name`}
        aria-describedby={`${id}-about`}
      />
      <span className="flex min-w-0 flex-col">
        <span id={`${id}-name`}>
          {t.rich("ways.channelFor", {
            channel:
              status === "address_bounced"
                ? t("channelBounced", { channel: way })
                : status === "no_account"
                  ? t("channelNoAccount", { channel: way })
                  : way,
            name: person.name,
            who: (words) => <span className="sr-only">{words}</span>,
          })}
        </span>
        <span id={`${id}-about`} className="break-all text-muted-foreground">
          {t(added ? "ways.added" : channel === "email" ? "ways.auto" : "ways.byHand")}
          {" · "}
          {addressOf(person, channel)}
        </span>
      </span>
    </label>
  );
}
