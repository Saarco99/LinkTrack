"use client";

import { AlertDialog } from "@base-ui/react/alert-dialog";
import { useTranslations } from "next-intl";
import { useActionState, useEffect, useId, useRef, useState } from "react";
import { TaggedText } from "@/components/message-editor/tagged-text";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useErrorText } from "@/components/use-error-text";
import { templateLimits } from "@/server/domain/message-templates";
import { deleteTemplateAction, renameTemplateAction } from "./actions";
import { idleRenameTemplateState, type RenameTemplateState } from "./state";

/** One template: its name and subject, with rename and delete. */
export function TemplateRow({ id, name, subject }: { id: string; name: string; subject: string }) {
  const t = useTranslations("campaigns.templates");
  const errorText = useErrorText();
  const inputId = useId();
  const [renaming, setRenaming] = useState(false);
  const [state, formAction, pending] = useActionState(
    async (previous: RenameTemplateState, formData: FormData) => {
      const result = await renameTemplateAction(id, previous, formData);
      if (result.status === "saved") setRenaming(false);
      return result;
    },
    idleRenameTemplateState,
  );
  const renameButton = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const wasRenaming = useRef(false);
  const failed = state.status === "error" ? state : null;

  // Focus follows the switch: into the field, then back where the artist started.
  useEffect(() => {
    if (renaming) input.current?.focus();
    else if (wasRenaming.current) renameButton.current?.focus();
    wasRenaming.current = renaming;
  }, [renaming]);

  return (
    <li className="flex flex-col gap-3 px-4 py-3">
      {renaming ? (
        <form action={formAction} className="flex flex-col gap-2">
          <Label htmlFor={inputId}>{t("renameLabel", { name })}</Label>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              ref={input}
              id={inputId}
              name="name"
              defaultValue={failed?.value ?? name}
              maxLength={templateLimits.name}
              required
              aria-invalid={failed?.fieldError ? true : undefined}
              aria-describedby={failed ? `${inputId}-error` : undefined}
              className="max-w-sm"
            />
            <Button type="submit" pending={pending}>
              {t("saveName")}
            </Button>
            <Button type="button" variant="outline" onClick={() => setRenaming(false)}>
              {t("cancel")}
            </Button>
          </div>
          {failed ? (
            <p id={`${inputId}-error`} className="text-xs text-destructive">
              {failed.reason ? t(`errors.${failed.reason}`) : errorText(failed.fieldError)}
            </p>
          ) : null}
        </form>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="font-medium break-words">{name}</span>
            <span className="truncate text-sm text-muted-foreground">
              {t("subject")} <TaggedText text={subject} />
            </span>
          </div>
          {state.status === "saved" ? (
            <span role="status" className="text-sm text-success">
              {t("renamed")}
            </span>
          ) : null}
          <div className="flex gap-2">
            <Button
              ref={renameButton}
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setRenaming(true)}
            >
              {t("rename")}
            </Button>
            <DeleteTemplate id={id} name={name} />
          </div>
        </div>
      )}
    </li>
  );
}

function DeleteTemplate({ id, name }: { id: string; name: string }) {
  const t = useTranslations("campaigns.templates");
  return (
    <AlertDialog.Root>
      <AlertDialog.Trigger
        render={<Button variant="outline" size="sm" />}
        aria-label={t("deleteFor", { name })}
      >
        {t("delete")}
      </AlertDialog.Trigger>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className="fixed inset-0 bg-black/70 motion-safe:animate-in motion-safe:fade-in" />
        <AlertDialog.Popup className="animate-rise fixed inset-x-4 top-1/2 mx-auto flex max-h-[calc(100dvh-2rem)] max-w-lg -translate-y-1/2 flex-col gap-4 overflow-y-auto pixel-box border bg-card p-5 text-card-foreground">
          <AlertDialog.Title className="font-pixel text-xl">
            {t("deleteTitle", { name })}
          </AlertDialog.Title>
          <AlertDialog.Description className="text-sm text-muted-foreground">
            {t("deleteText")}
          </AlertDialog.Description>
          <form action={deleteTemplateAction.bind(null, id)} className="flex justify-end gap-2">
            <AlertDialog.Close render={<Button variant="outline" />}>
              {t("cancel")}
            </AlertDialog.Close>
            <Button type="submit" variant="destructive">
              {t("deleteConfirm")}
            </Button>
          </form>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
