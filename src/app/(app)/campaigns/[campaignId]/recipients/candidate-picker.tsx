"use client";

import { useTranslations } from "next-intl";
import {
  startTransition,
  useActionState,
  useCallback,
  useId,
  useState,
  type ReactNode,
} from "react";
import { ListPager } from "@/components/list-pager";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { WarmBadge } from "@/components/warm-badge";
import { pageWindow } from "@/lib/pages";
import { RECIPIENT_CHANNELS, type RecipientChannel } from "@/server/domain/campaigns";
import type { OpenStep } from "@/server/domain/campaign-steps";
import { ReceivedWarningText } from "../../received-warning";
import { StepBar, stepButtonClass } from "../../step-bar";
import { useStepGuard, type LeaveAnswer } from "../../step-guard";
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

/**
 * The people step: pick, then go on or stay to pick more. Picks outlive a
 * change of the filters, so people can be gathered from several lists.
 */
export function CandidatePicker({
  action,
  candidates,
  warmIds,
  filters,
  addedKeys,
  resetKey,
  inCampaign,
  messageWritten,
  empty,
  children,
}: {
  action: (formData: FormData) => Promise<void>;
  candidates: RecipientCandidate[];
  /** Contacts who usually listen all the way through, to pick first. */
  warmIds: readonly string[];
  /** The filters in use, kept when the artist adds people and stays. */
  filters: Record<"q" | "tag" | "genre", string>;
  /** "contact:channel" for everything already in the campaign. */
  addedKeys: readonly string[];
  /** Changes when picks were just added, which clears them here. */
  resetKey: string | null;
  inCampaign: number;
  messageWritten: boolean;
  /** Shown when no contact matches. */
  empty: ReactNode;
  /** The people already in the campaign, between the list and the bar. */
  children: ReactNode;
}) {
  const t = useTranslations("campaigns.recipients");
  const addable = candidates.filter(
    (candidate) => candidate.block === null && candidate.defaultChannel !== null,
  );
  const formId = useId();
  const [, formAction, pending] = useActionState(
    (_previous: void, formData: FormData) => action(formData),
    undefined,
  );
  const [selected, setSelected] = useState<Selection>(new Map());
  /** Which of the two buttons was pressed, so only that one looks busy. */
  const [pressed, setPressed] = useState<"next" | "stay">("next");
  const [seenReset, setSeenReset] = useState(resetKey);
  if (resetKey !== seenReset) {
    setSeenReset(resetKey);
    if (resetKey !== null) setSelected(new Map());
  }
  // The selection outlives a submit, so only channels still free count.
  const picksOf = (candidate: RecipientCandidate) =>
    candidate.block === null
      ? RECIPIENT_CHANNELS.filter(
          (channel) =>
            candidate.channels[channel] === "available" &&
            selected.get(candidate.contactId)?.has(channel),
        )
      : [];
  const chosenHere = addable.filter((candidate) => picksOf(candidate).length > 0).length;
  // Picked under other filters: not on this list, and still picked.
  const listed = new Set(candidates.map((candidate) => candidate.contactId));
  const added = new Set(addedKeys);
  const elsewhere = [...selected]
    .filter(([contactId]) => !listed.has(contactId))
    .map(([contactId, channels]) =>
      [...channels].map((channel) => `${contactId}:${channel}`).filter((key) => !added.has(key)),
    )
    .filter((keys) => keys.length > 0);
  const chosen = chosenHere + elsewhere.length;
  // Every pick that has no ticked box on this page of the list.
  const unseen = () => [
    ...elsewhere.flat(),
    ...candidates
      .filter((candidate) => !onPageIds.has(candidate.contactId))
      .flatMap((candidate) =>
        picksOf(candidate).map((channel) => `${candidate.contactId}:${channel}`),
      ),
  ];
  const [page, setPage] = useState(1);
  const pages = pageWindow(candidates.length, page, PAGE_SIZE);
  const onPage = candidates.slice(pages.offset, pages.offset + PAGE_SIZE);
  const onPageIds = new Set(onPage.map((candidate) => candidate.contactId));
  const allSelected = addable.length > 0 && chosenHere === addable.length;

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
    setSelected((previous) =>
      addable.reduce<Selection>((selection, candidate) => {
        const current = picksOf(candidate);
        const channels =
          checked && current.length === 0 && candidate.defaultChannel !== null
            ? [candidate.defaultChannel]
            : checked
              ? current
              : [];
        return withChannels(selection, candidate.contactId, new Set(channels));
      }, previous),
    );

  // Another step in the step bar adds what is picked first, like the button.
  const guard = useCallback(
    (to: OpenStep): LeaveAnswer => {
      if (chosen === 0) return "go";
      const picks = new FormData();
      for (const [contactId, channels] of selected) {
        for (const channel of channels) picks.append("recipient", `${contactId}:${channel}`);
      }
      picks.set("then", to);
      startTransition(() => formAction(picks));
      return "saving";
    },
    [chosen, formAction, selected],
  );
  const discard = useCallback(() => setSelected(new Map()), []);
  useStepGuard({ guard, unsaved: chosen > 0 && !pending, discard });

  return (
    <div className="flex flex-col gap-8">
      <form id={formId} action={formAction} className="flex flex-col gap-3">
        {Object.entries(filters).map(([name, value]) => (
          <input key={name} type="hidden" name={name} value={value} />
        ))}
        {unseen().map((key) => (
          <input key={key} type="hidden" name="recipient" value={key} />
        ))}
        {elsewhere.length > 0 ? (
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 border-s-2 border-signal ps-3 text-sm">
            {t("pickedElsewhere", { count: elsewhere.length })}
            <Button
              type="button"
              variant="link"
              size="sm"
              className="px-0"
              onClick={() => setSelected(new Map())}
            >
              {t("clearPicks")}
            </Button>
          </p>
        ) : null}
        {candidates.length === 0 ? (
          empty
        ) : (
          <>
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
            </div>
            <p className="text-sm text-muted-foreground">{t("channelsHint")}</p>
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
                      <label
                        htmlFor={id}
                        className={blocked ? "text-muted-foreground" : "font-medium"}
                      >
                        {candidate.name}
                        {candidate.alias ? (
                          <span className="font-normal text-muted-foreground">
                            {" "}
                            · {candidate.alias}
                          </span>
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
                        <ReceivedWarningText received={candidate.receivedTrack} stillAddable />
                      </p>
                    ) : null}
                    {!blocked && shown.length > 0 ? (
                      <div className="flex flex-wrap items-center gap-x-6 gap-y-1 ps-7 text-sm">
                        {[
                          { way: "auto" as const, channels: shown.filter(isEmail) },
                          { way: "byHand" as const, channels: shown.filter(isNotEmail) },
                        ]
                          .filter(({ channels }) => channels.length > 0)
                          .map(({ way, channels }) => (
                            <div
                              key={way}
                              role="group"
                              aria-labelledby={`${id}-${way}`}
                              className="flex flex-wrap items-center gap-x-4 gap-y-1"
                            >
                              <span id={`${id}-${way}`} className="text-muted-foreground">
                                {t(`sendBy.${way}`)}
                              </span>
                              {channels.map((channel) => (
                                <ChannelBox
                                  key={channel}
                                  id={`${id}-${channel}`}
                                  candidate={candidate}
                                  channel={channel}
                                  picked={picks.includes(channel)}
                                  onToggle={(checked) =>
                                    toggleChannel(candidate.contactId, channel, checked)
                                  }
                                />
                              ))}
                            </div>
                          ))}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
            <ListPager window={pages} onPage={setPage} />
          </>
        )}
      </form>
      {children}
      <StepBar
        note={
          chosen > 0
            ? t("bar.picked", { count: chosen })
            : inCampaign > 0
              ? t("bar.inCampaign", { count: inCampaign })
              : t("bar.pickFirst")
        }
      >
        <Button
          type="submit"
          form={formId}
          name="then"
          value="message"
          size="lg"
          pending={pending && pressed === "next"}
          disabled={pending || (chosen === 0 && inCampaign === 0)}
          onClick={() => setPressed("next")}
          className={stepButtonClass}
        >
          {t(messageWritten ? "bar.nextCheck" : "bar.nextWrite")}
        </Button>
        {chosen > 0 ? (
          <Button
            type="submit"
            form={formId}
            name="then"
            value="stay"
            size="lg"
            variant="outline"
            pending={pending && pressed === "stay"}
            disabled={pending}
            onClick={() => setPressed("stay")}
            className="max-sm:px-3"
          >
            {t.rich("bar.addAndStay", {
              count: chosen,
              // Both buttons fit one line on a phone, so the main one stays where it is.
              stay: (words) => <span className="max-sm:sr-only">{words}</span>,
            })}
          </Button>
        ) : null}
      </StepBar>
    </div>
  );
}

const isEmail = (channel: RecipientChannel) => channel === "email";
const isNotEmail = (channel: RecipientChannel) => channel !== "email";

/** One way to send to one person. */
function ChannelBox({
  id,
  candidate,
  channel,
  picked,
  onToggle,
}: {
  id: string;
  candidate: RecipientCandidate;
  channel: RecipientChannel;
  picked: boolean;
  onToggle: (checked: boolean) => void;
}) {
  const t = useTranslations("campaigns.recipients");
  const tChannels = useTranslations("sent.channels");
  const added = candidate.channels[channel] === "already_added";
  const bounced = candidate.channels[channel] === "address_bounced";
  const noAccount = candidate.channels[channel] === "no_account";
  const off = bounced || noAccount;
  const name = off
    ? t(bounced ? "channelBounced" : "channelNoAccount", { channel: tChannels(channel) })
    : tChannels(channel);
  return (
    <span className="flex items-center gap-1.5">
      <input
        type="checkbox"
        id={id}
        name="recipient"
        value={`${candidate.contactId}:${channel}`}
        className="size-4 accent-primary"
        disabled={added || off}
        checked={added || (!off && picked)}
        onChange={(event) => onToggle(event.target.checked)}
        aria-label={t("channelFor", { channel: name, name: candidate.name })}
      />
      <label htmlFor={id} aria-hidden>
        {added ? t("channelAdded", { channel: tChannels(channel) }) : name}
      </label>
    </span>
  );
}
