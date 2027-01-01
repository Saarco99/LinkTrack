"use client";

import { askServer } from "@/components/press-notice";
import { AlertDialog } from "@base-ui/react/alert-dialog";
import { Dialog } from "@base-ui/react/dialog";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useId, useState, useTransition } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { useErrorText } from "@/components/use-error-text";
import { normalizeLineBreaks, type MessageValues } from "@/server/domain/message-compose";
import { replaceNeedsConfirm, templateLimits } from "@/server/domain/message-templates";
import { saveAsTemplateAction } from "../../templates/actions";
import { idleSaveAsTemplateState, type SaveAsTemplateState } from "../../templates/state";

export interface TemplateChoice extends MessageValues {
  id: string;
  name: string;
  /** New campaigns open with this one. */
  isDefault: boolean;
}

const popup =
  "fixed inset-x-4 top-1/2 mx-auto flex max-h-[calc(100dvh-2rem)] max-w-lg -translate-y-1/2 flex-col gap-4 overflow-y-auto pixel-box border bg-card p-5 text-card-foreground";

/**
 * The artist's templates, with the three that LinkTrack began them with: use
 * one, or save the current text as a new one. Using one replaces the text,
 * after asking if the artist wrote words of their own.
 */
export function SavedTemplates({
  values,
  start,
  templates,
  canSave,
  onPick,
}: {
  values: MessageValues;
  /** The text that a message begins with by itself. */
  start: MessageValues;
  templates: readonly TemplateChoice[];
  /** False while the text has problems the composer shows. */
  canSave: boolean;
  onPick: (values: MessageValues) => void;
}) {
  const t = useTranslations("campaigns.templates");
  const tMessage = useTranslations("campaigns.message");
  const selectId = useId();
  const [chosenId, setChosenId] = useState("");
  const [asking, setAsking] = useState<TemplateChoice | null>(null);
  const chosen = templates.find((template) => template.id === chosenId) ?? null;

  function apply(template: TemplateChoice) {
    onPick({
      subject: normalizeLineBreaks(template.subject),
      body: normalizeLineBreaks(template.body),
    });
  }

  function use() {
    if (!chosen) return;
    if (replaceNeedsConfirm(values, [start, ...templates])) setAsking(chosen);
    else apply(chosen);
  }

  return (
    <section aria-labelledby={`${selectId}-heading`} className="flex min-w-0 flex-col gap-2">
      <h3 id={`${selectId}-heading`} className="font-pixel text-sm text-muted-foreground">
        {t("yours")}
      </h3>
      {templates.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("none")}</p>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Label htmlFor={selectId} className="sr-only">
            {t("pick")}
          </Label>
          <NativeSelect
            id={selectId}
            value={chosenId}
            onChange={(event) => setChosenId(event.target.value)}
            className="min-w-48"
          >
            <NativeSelectOption value="">{t("pick")}</NativeSelectOption>
            {templates.map((template) => (
              <NativeSelectOption key={template.id} value={template.id}>
                {template.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          <Button type="button" variant="outline" disabled={!chosen} onClick={use}>
            {t("use")}
          </Button>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <SaveAsTemplate values={values} canSave={canSave} />
        {templates.length > 0 ? (
          <Link
            href="/campaigns/templates"
            className={buttonVariants({ variant: "link", size: "sm" })}
          >
            {t("manage")}
          </Link>
        ) : null}
      </div>

      <AlertDialog.Root
        open={asking !== null}
        onOpenChange={(open) => {
          if (!open) setAsking(null);
        }}
      >
        <AlertDialog.Portal>
          <AlertDialog.Backdrop className="fixed inset-0 bg-black/70" />
          <AlertDialog.Popup className={popup}>
            <AlertDialog.Title className="font-pixel text-xl">
              {tMessage("replace.title")}
            </AlertDialog.Title>
            <AlertDialog.Description className="text-sm text-muted-foreground">
              {tMessage("replace.description", { name: asking?.name ?? "" })}
            </AlertDialog.Description>
            <div className="flex flex-wrap justify-end gap-2">
              <AlertDialog.Close render={<Button variant="outline" />}>
                {tMessage("replace.cancel")}
              </AlertDialog.Close>
              <AlertDialog.Close
                render={<Button />}
                onClick={() => {
                  if (asking) apply(asking);
                }}
              >
                {tMessage("replace.confirm")}
              </AlertDialog.Close>
            </div>
          </AlertDialog.Popup>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </section>
  );
}

function SaveAsTemplate({ values, canSave }: { values: MessageValues; canSave: boolean }) {
  const t = useTranslations("campaigns.templates");
  const errorText = useErrorText();
  const nameId = useId();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [state, setState] = useState<SaveAsTemplateState>(idleSaveAsTemplateState);
  const [pending, startSaving] = useTransition();
  const failed = state.status === "error" ? state : null;
  const nameError = errorText(failed?.fieldErrors.name);

  // Not a <form>: the dialog's content belongs to the composer's own form in
  // React's tree, and a nested form would submit the message instead.
  function save() {
    startSaving(async () => {
      const asked = await askServer(() => saveAsTemplateAction({ name, ...values }));
      if (!asked.reached) return;
      const result = asked.answer;
      setState(result);
      if (result.status === "saved") {
        setOpen(false);
        setName("");
      }
    });
  }

  return (
    <>
      <Dialog.Root
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) setState(idleSaveAsTemplateState);
        }}
      >
        <Dialog.Trigger render={<Button type="button" variant="outline" disabled={!canSave} />}>
          {t("saveAs")}
        </Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Backdrop className="fixed inset-0 bg-black/70" />
          <Dialog.Popup className={popup}>
            <Dialog.Title className="font-pixel text-xl">{t("saveAs")}</Dialog.Title>
            <Dialog.Description className="text-sm text-muted-foreground">
              {t("saveText")}
            </Dialog.Description>
            <div className="flex flex-col gap-2">
              <Label htmlFor={nameId}>{t("name")}</Label>
              <Input
                id={nameId}
                value={name}
                maxLength={templateLimits.name}
                onChange={(event) => setName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    if (!pending) save();
                  }
                }}
                aria-invalid={nameError ? true : undefined}
                aria-describedby={`${nameId}-hint${nameError ? ` ${nameId}-error` : ""}`}
              />
              <p id={`${nameId}-hint`} className="text-xs text-muted-foreground">
                {t("nameHint")}
              </p>
              {nameError ? (
                <p id={`${nameId}-error`} className="text-xs text-destructive">
                  {nameError}
                </p>
              ) : null}
            </div>
            {failed?.reason ? (
              <p role="alert" className="text-sm text-destructive">
                {t(`errors.${failed.reason}`, { max: templateLimits.perWorkspace })}
              </p>
            ) : null}
            <div className="flex flex-wrap justify-end gap-2">
              <Dialog.Close render={<Button type="button" variant="outline" />}>
                {t("cancel")}
              </Dialog.Close>
              <Button type="button" pending={pending} onClick={save}>
                {pending ? t("saving") : t("saveConfirm")}
              </Button>
            </div>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
      {!canSave ? <p className="text-xs text-muted-foreground">{t("fixFirst")}</p> : null}
      {state.status === "saved" ? (
        <p role="status" className="text-sm text-success">
          {t("savedNotice", { name: state.name })}
        </p>
      ) : null}
    </>
  );
}
