"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useId } from "react";
import { cn } from "cn";
import { RowBell } from "@/components/contact-bell";
import { useDeviceTimeZone } from "@/components/device-time";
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

/**
 * One person: the row picks them on their usual channel. Somebody with more
 * than one way to be reached has a tick box for each, always in sight.
 */
export function PersonRow({
  person,
  pick,
  warm,
  showAddress,
  onBell,
  onPick,
  onChannel,
}: {
  person: RecipientCandidate;
  pick: PersonPick | undefined;
  /** Usually listens all the way through. */
  warm: boolean;
  /** Someone else on the page has the same name. */
  showAddress: boolean;
  /** Their bell was turned on. */
  onBell: () => void;
  onPick: (on: boolean) => void;
  onChannel: (channel: RecipientChannel, on: boolean) => void;
}) {
  const t = useTranslations("campaigns.recipients");
  const id = useId();
  const note = useNote(person);
  const waysText = useWaysText();
  const blocked = !canBePicked(person);
  const ready = useHydrated();
  const choices = channelChoices(person);
  const [firstWay] = choices;
  const severalWays = !blocked && choices.length > 1;
  return (
    <li className="border-s-2 border-s-transparent has-[[data-person]:checked]:border-s-primary">
      <div className="flex flex-col sm:flex-row sm:items-center">
        <div className="flex min-w-0 flex-1 items-center gap-1 pe-2">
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
              <span
                id={`${id}-name`}
                className={blocked ? "break-words" : "font-medium break-words"}
              >
                {person.name}
                {person.alias ? (
                  <span className="font-normal text-muted-foreground"> · {person.alias}</span>
                ) : null}
              </span>
              <span id={`${id}-about`} className="flex flex-col text-sm">
                {blocked ? null : (
                  <span className="flex flex-wrap items-center gap-x-2 text-muted-foreground">
                    {/* The tick boxes show it; the box of the person still says it. */}
                    <span className={severalWays ? "sr-only" : undefined}>
                      {waysText(waysFor(person, pick))}
                    </span>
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
          {/* Whoever opted out is not watched either. */}
          {person.block === "opted_out" ? null : (
            <RowBell
              contactId={person.contactId}
              name={person.name}
              hasBell={person.hasBell}
              onTurnOn={onBell}
            />
          )}
        </div>
        {severalWays ? (
          <div
            role="group"
            aria-label={t("ways.title", { name: person.name })}
            // Never wider than three fifths beside the name, and half where the sidebar
            // takes its part of a tablet, so the name keeps its room.
            className="flex flex-wrap gap-2 ps-11 pe-3 pb-2.5 sm:max-w-3/5 sm:justify-end md:max-w-1/2 lg:max-w-3/5 sm:py-1.5 sm:ps-0"
          >
            {choices.map((channel) => (
              <ChannelBox
                key={channel}
                person={person}
                channel={channel}
                picked={pick?.channels.has(channel) ?? false}
                ready={ready}
                onToggle={(on) => onChannel(channel, on)}
              />
            ))}
          </div>
        ) : null}
      </div>
    </li>
  );
}

/** The one short note on a row, in words. */
function useNote(person: RecipientCandidate): string | null {
  const t = useTranslations("campaigns.recipients");
  const tChannels = useTranslations("sent.channels");
  const format = useFormatter();
  const timeZone = useDeviceTimeZone() ?? undefined;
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
        ? t(`notes.${what}.sent`, {
            date: format.dateTime(sentAt, { dateStyle: "medium", timeZone }),
          })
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
  ready,
  onToggle,
}: {
  person: RecipientCandidate;
  channel: RecipientChannel;
  picked: boolean;
  /** A tick made before the page is ready would show and pick nobody. */
  ready: boolean;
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
      title={addressOf(person, channel)}
      className={cn(
        "flex min-h-9 items-center gap-2 pixel-box border px-2.5 py-1 text-sm pointer-coarse:min-h-11",
        available ? "cursor-pointer has-checked:border-primary" : "text-muted-foreground",
      )}
    >
      <input
        type="checkbox"
        className="size-4 shrink-0 accent-primary pointer-coarse:size-5"
        disabled={!available || !ready}
        checked={added || (available && picked)}
        onChange={(event) => onToggle(event.target.checked)}
        aria-labelledby={`${id}-name`}
        aria-describedby={`${id}-about`}
      />
      <span id={`${id}-name`} className="min-w-0">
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
      <span id={`${id}-about`} className="sr-only">
        {t(added ? "ways.added" : channel === "email" ? "ways.auto" : "ways.byHand")}
        {" · "}
        {addressOf(person, channel)}
      </span>
    </label>
  );
}
