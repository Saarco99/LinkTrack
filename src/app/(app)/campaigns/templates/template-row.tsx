"use client";

import { ActionForm } from "@/components/action-form";
import { askServer } from "@/components/press-notice";
import { useServerAction } from "@/components/use-server-action";
import { AlertDialog } from "@base-ui/react/alert-dialog";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { TaggedText } from "@/components/message-editor/tagged-text";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useErrorText } from "@/components/use-error-text";
import { useFirstError } from "@/components/use-first-error";
import { templateLimits } from "@/server/domain/message-templates";
import { renameTemplateAction, setDefaultTemplateAction } from "./actions";
import { idleRenameTemplateState, type RenameTemplateState } from "./state";

/** One template: its name and subject, with rename, delete and the default switch. */
export function TemplateRow({
  id,
  deleteAction,
  name,
  subject,
  isDefault,
}: {
  id: string;
  /** deleteTemplateAction bound to the template, on the server (see FormAction). */
  deleteAction: () => Promise<void>;
  name: string;
  subject: string;
  isDefault: boolean;
}) {
  const t = useTranslations("campaigns.templates");
  const errorText = useErrorText();
  const inputId = useId();
  const [renaming, setRenaming] = useState(false);
  const [state, formAction, pending, notReached] = useServerAction(
    async (previous: RenameTemplateState, formData: FormData) => {
      const result = await renameTemplateAction(id, previous, formData);
      if (result.status === "saved") setRenaming(false);
      return result;
    },
    idleRenameTemplateState,
  );
  const form = useFirstError(state);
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
        <form ref={form} action={formAction} className="flex flex-col gap-2">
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
            <p
              id={`${inputId}-error`}
              // Without a wrong field, the message itself is what to show.
              role={failed.reason ? "alert" : undefined}
              className="text-xs text-destructive"
            >
              {failed.reason ? t(`errors.${failed.reason}`) : errorText(failed.fieldError)}
            </p>
          ) : null}
        </form>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="flex flex-wrap items-center gap-2">
              <span className="font-medium break-words">{name}</span>
              {isDefault ? (
                <span className="pixel-box-match bg-card px-2 py-0.5 font-pixel text-xs text-success">
                  {t("isDefault")}
                </span>
              ) : null}
            </span>
            <span className="truncate text-sm text-muted-foreground">
              {t("subject")} <TaggedText text={subject} />
            </span>
          </div>
          {state.status === "saved" && !notReached ? (
            <span role="status" className="text-sm text-success">
              {t("renamed")}
            </span>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <DefaultSwitch id={id} name={name} isDefault={isDefault} />
            <Button
              ref={renameButton}
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setRenaming(true)}
            >
              {t("rename")}
            </Button>
            <DeleteTemplate action={deleteAction} name={name} isDefault={isDefault} />
          </div>
        </div>
      )}
    </li>
  );
}

/** Makes this template the one new campaigns start with, or stops that. */
function DefaultSwitch({ id, name, isDefault }: { id: string; name: string; isDefault: boolean }) {
  const t = useTranslations("campaigns.templates");
  const [pending, startSwitching] = useTransition();
  const button = useRef<HTMLButtonElement>(null);
  const wasPending = useRef(false);
  // The button is disabled while it works, which drops focus: give it back.
  useEffect(() => {
    if (wasPending.current && !pending) button.current?.focus();
    wasPending.current = pending;
  }, [pending]);
  /** What the last press did; shown only while the template is still in that state. */
  const [said, setSaid] = useState<"set" | "cleared" | "missing" | null>(null);
  const shown =
    said === "missing" || (said === "set" && isDefault) || (said === "cleared" && !isDefault)
      ? said
      : null;

  return (
    <>
      <Button
        ref={button}
        type="button"
        variant={isDefault ? "outline" : "secondary"}
        size="sm"
        pending={pending}
        aria-label={t(isDefault ? "clearDefaultFor" : "makeDefaultFor", { name })}
        onClick={() =>
          startSwitching(async () => {
            const result = await askServer(() => setDefaultTemplateAction(isDefault ? null : id));
            if (!result.reached) return setSaid(null);
            setSaid(result.answer ? (isDefault ? "cleared" : "set") : "missing");
          })
        }
      >
        {t(isDefault ? "clearDefault" : "makeDefault")}
      </Button>
      <span role="status" className="order-last basis-full text-sm text-success empty:hidden">
        {shown === "set"
          ? t("defaultSet", { name })
          : shown === "cleared"
            ? t("defaultCleared")
            : null}
        {shown === "missing" ? (
          <span className="text-destructive">{t("errors.not_found")}</span>
        ) : null}
      </span>
    </>
  );
}

function DeleteTemplate({
  action,
  name,
  isDefault,
}: {
  action: () => Promise<void>;
  name: string;
  isDefault: boolean;
}) {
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
            {t(isDefault ? "deleteTextDefault" : "deleteText")}
          </AlertDialog.Description>
          <ActionForm action={action} className="flex justify-end gap-2">
            <AlertDialog.Close render={<Button variant="outline" />}>
              {t("cancel")}
            </AlertDialog.Close>
            <Button type="submit" variant="destructive">
              {t("deleteConfirm")}
            </Button>
          </ActionForm>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
