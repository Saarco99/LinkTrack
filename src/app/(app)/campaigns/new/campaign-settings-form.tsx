"use client";

import { useServerAction } from "@/components/use-server-action";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { startTransition, useEffect, useId, useRef, useState } from "react";
import { FormError } from "@/components/form-error";
import { FormField, SelectField, type SelectOption } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { useErrorText } from "@/components/use-error-text";
import { useFirstError } from "@/components/use-first-error";
import { idleFormState, sendByHand, type FormState } from "@/lib/form";
import { campaignNameFrom, nameFollowsPick } from "@/server/domain/campaign-start";
import { campaignLimits } from "@/server/domain/campaigns";
import { createCampaignAction } from "../actions";
import { SettingsFold, type AccountOption } from "../settings-fold";
import { refusedSettings, type SettingsValues } from "../settings-values";
import { StepBar, stepButtonClass } from "../step-bar";
import { PresetChoice, type PresetOption } from "./preset-choice";

/** A track or release to send, and the title a campaign with it is named after. */
export interface SubjectOption extends SelectOption {
  title: string;
}

export interface StartPreset extends PresetOption {
  settings: SettingsValues;
  /** What the preset holds, in one string: another one means it was edited. */
  revision: string;
}

export function CampaignSettingsForm({
  list,
  tracks,
  releases,
  silent,
  selected,
  accounts,
  presets,
  preset: presetAsked,
  settings,
  remembered,
}: {
  tracks: SubjectOption[];
  releases: SubjectOption[];
  /** The options above that have nothing to play yet. */
  silent: readonly string[];
  /** Picked on the page of the track or release, or in the address. */
  selected: string | null;
  accounts: AccountOption[];
  /** Started from this contact list's page. */
  list: string | null;
  presets: StartPreset[];
  /** Picked in the address, before the page's scripts were there. */
  preset: string | null;
  /** What a campaign without a preset starts with. */
  settings: SettingsValues;
  /** Whether those come from the artist's last campaign. */
  remembered: boolean;
}) {
  const t = useTranslations("campaigns.settings");
  const errorText = useErrorText();
  // Unlike a plain id, not shared with a form on a page Next.js keeps hidden.
  const id = useId();
  const [state, formAction, pending] = useServerAction(createCampaignAction, idleFormState);
  const form = useFirstError(state);
  const nameField = useRef<HTMLInputElement>(null);
  const subjectField = useRef<HTMLDivElement>(null);
  const failed = state.status === "error" ? state : null;
  const error = (name: string) => errorText(failed?.fieldErrors[name]);
  const subjects = [...tracks, ...releases];
  const only = subjects.length === 1 ? (subjects[0]?.value ?? "") : "";

  const suggestedName = (subject: string, presetId: string | null) => {
    const title = subjects.find(({ value }) => value === subject)?.title;
    const preset = presets.find((option) => option.id === presetId);
    return title === undefined ? "" : campaignNameFrom(title, preset?.name);
  };
  const settingsOf = (presetId: string | null) =>
    presets.find((option) => option.id === presetId)?.settings ?? settings;
  /** What the fields start with: what was refused, as it was, or a fresh form. */
  const startOf = (from: FormState) => {
    if (from.status === "error") {
      return {
        subject: from.values.trackId ?? "",
        presetId: from.values.presetId || null,
        name: from.values.name ?? "",
        settings: refusedSettings(from.values),
      };
    }
    const subject = selected ?? only;
    return {
      subject,
      presetId: presetAsked,
      name: suggestedName(subject, presetAsked),
      settings: settingsOf(presetAsked),
    };
  };
  const [start, setStart] = useState(() => ({ ...startOf(state), version: 0 }));
  const [subject, setSubject] = useState(start.subject);
  const [presetId, setPresetId] = useState(start.presetId);
  const [seen, setSeen] = useState(state);
  if (state !== seen) {
    setSeen(state);
    if (state.status === "error") {
      const next = startOf(state);
      setStart({ ...next, version: start.version + 1 });
      setSubject(next.subject);
      setPresetId(next.presetId);
    }
  }
  const preset = presets.find((option) => option.id === presetId) ?? null;
  const suggested = suggestedName(subject, presetId);
  // Next.js keeps this page. A preset edited in between fills its settings in again.
  const revision = preset?.revision ?? null;
  const [seenRevision, setSeenRevision] = useState(revision);
  if (revision !== seenRevision) {
    setSeenRevision(revision);
    if (preset) setStart({ ...start, settings: preset.settings });
  }

  // The name goes along with the track and the preset until the artist types their own.
  const filledName = useRef(suggested);
  useEffect(() => {
    const field = nameField.current;
    if (field && nameFollowsPick(field.value, filledName.current)) field.value = suggested;
    filledName.current = suggested;
  }, [suggested]);

  function pickPreset(next: string | null) {
    if (next === presetId) return;
    setPresetId(next);
    // Its settings, whatever was changed by hand before: that is what was pressed.
    setStart((before) => ({ ...before, settings: settingsOf(next) }));
  }

  // A track picked before the page's scripts were there told nobody.
  useEffect(() => {
    const select = subjectField.current?.querySelector("select");
    if (!select) return;
    const options = [...select.options];
    const first = options.find((option) => option.defaultSelected) ?? options[0];
    if (select.value !== first?.value) {
      select.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }, []);

  const hrefOf = (next: string | null) => {
    const params = new URLSearchParams({
      ...(subject ? { send: subject } : {}),
      ...(list ? { list } : {}),
      ...(next ? { preset: next } : {}),
    });
    return `/campaigns/new${params.size > 0 ? `?${params}` : ""}`;
  };
  const withReleases = releases.length > 0;
  const placeholder =
    only === "" ? [{ value: "", label: t(withReleases ? "pickTrackOrRelease" : "pickTrack") }] : [];
  /** The preset brings its own people, so the list the artist came from steps back. */
  const presetList = preset?.listName ?? null;

  return (
    <form
      ref={form}
      action={formAction}
      // Sent by hand, so React does not reset the fields after a refusal.
      onSubmit={(event) => sendByHand(event, (data) => startTransition(() => formAction(data)))}
      className="flex flex-col gap-8"
      noValidate
    >
      <div className="flex max-w-xl flex-col gap-5">
        <FormError message={errorText(failed?.formError) ?? null} />
        {/* First, so following the link loses nothing typed below. */}
        {accounts.length === 0 ? (
          <div className="flex flex-col items-start gap-1 border-s-2 border-signal ps-3 text-sm">
            <p>{t("noAccount")}</p>
            <Link href="/settings/email" className="tap-room underline underline-offset-4">
              {t("addAccount")}
            </Link>
          </div>
        ) : null}
        {presets.length > 0 ? (
          <PresetChoice presets={presets} chosen={preset} hrefOf={hrefOf} onPick={pickPreset} />
        ) : null}
        <input type="hidden" name="presetId" value={preset?.id ?? ""} />
        {list && presetList === null ? (
          <p className="text-sm text-muted-foreground">
            <input type="hidden" name="list" value={list} />
            {t("fromList", { list })}
          </p>
        ) : null}
        <div ref={subjectField} key={`subject-${start.version}`}>
          <SelectField
            id={`${id}-trackId`}
            name="trackId"
            label={t(withReleases ? "trackOrRelease" : "track")}
            hint={withReleases ? t("trackOrReleaseHint") : undefined}
            defaultValue={start.subject}
            onChange={(event) => setSubject(event.target.value)}
            options={withReleases ? placeholder : [...placeholder, ...tracks]}
            groups={
              withReleases
                ? [
                    { label: t("tracksGroup"), options: tracks },
                    { label: t("releasesGroup"), options: releases },
                  ]
                : []
            }
            error={error("trackId")}
          />
        </div>
        {/* A phone cuts the note in a long option off, so it is said here too. */}
        <p role="status" className="-mt-3 text-sm text-signal empty:hidden">
          {silent.includes(subject) ? t("nothingToPlay") : null}
        </p>
        <FormField
          key={`name-${start.version}`}
          ref={nameField}
          id={`${id}-name`}
          name="name"
          label={t("name")}
          hint={t("nameHint")}
          defaultValue={start.name}
          onBlur={(event) => {
            if (event.target.value.trim() === "") event.target.value = suggested;
          }}
          maxLength={campaignLimits.name}
          error={error("name")}
        />
        {/* What LinkTrack filled in: the server names the campaign after its track while it matches. */}
        <input type="hidden" name="filledName" value={suggested} />
        <SettingsFold
          values={start.settings}
          errors={failed?.fieldErrors ?? {}}
          accounts={accounts}
          note={
            failed
              ? undefined
              : preset
                ? t("fromPreset", { preset: preset.name })
                : remembered
                  ? t("fromLast")
                  : undefined
          }
        />
      </div>
      <StepBar note={t("nothingSent")}>
        <Button type="submit" size="lg" pending={pending} className={stepButtonClass}>
          {t(presetList === null ? "next" : "nextReview")}
        </Button>
      </StepBar>
    </form>
  );
}
