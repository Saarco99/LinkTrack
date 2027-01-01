"use client";

import { useServerAction } from "@/components/use-server-action";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { startTransition, useEffect, useState, type ReactNode } from "react";
import { FormField, SelectField } from "@/components/form-field";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useFirstError } from "@/components/use-first-error";
import { cn } from "@/lib/utils";
import { contactLimits } from "@/server/domain/contacts/contact-options";
import { NEW_LIST } from "@/server/domain/contacts/lists";
import { addContactsToListAction } from "./actions";
import { idleAddToListState, listHref } from "./add-to-list-state";
import { useListErrorText } from "./use-list-error-text";
import { SELECTION_BAR_CLASS, useSelection } from "./use-selection";

/**
 * Wraps the contacts screen's people so each can be ticked, with a bar that
 * puts the ticked people on a list. The boxes come from the server-rendered
 * children; this only counts them and sends them.
 */
export function AddToListForm({
  lists,
  people,
  children,
}: {
  lists: string[];
  /** How many people on this page can be ticked. */
  people: number;
  children: ReactNode;
}) {
  const t = useTranslations("contacts.addToList");
  const errorText = useListErrorText();
  const [state, formAction, pending, notReached] = useServerAction(
    addContactsToListAction,
    idleAddToListState,
  );
  const { ref, picked, allPicked, recount, setAll, tickAll, resetCount } = useSelection(people);
  useFirstError(state, ref);
  const failed = state.status === "error" ? state : null;
  const [choice, setChoice] = useState("");

  // Done: untick everyone, so the next pick starts fresh. The count follows
  // the new result while rendering; the boxes are the page's, so an effect.
  const [shown, setShown] = useState(state);
  if (shown !== state) {
    setShown(state);
    if (state.status === "added") resetCount();
  }
  useEffect(() => {
    if (state.status === "added") tickAll(false);
  }, [state, tickAll]);

  const error = errorText(failed?.error);
  const listError = failed && failed.error !== "pick_someone" ? error : undefined;

  return (
    <form
      ref={ref}
      // Only for a press before the page is ready, which then posts the form.
      action={formAction}
      // Sent by hand once it is: React then skips the action and its form
      // reset, which would untick everyone on an error.
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        startTransition(() => formAction(data));
      }}
      onChange={recount}
      aria-label={t("label")}
      className="flex flex-col gap-3"
      noValidate
    >
      {state.status === "added" && !notReached ? (
        <Alert role="status">
          <AlertDescription className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>{t("added", { count: state.added, list: state.list })}</span>
            {state.full > 0 ? (
              <span>{t("full", { count: state.full, max: contactLimits.tags.maxItems })}</span>
            ) : null}
            <Link href={listHref(state.list)} className="underline">
              {t("openList")}
            </Link>
          </AlertDescription>
        </Alert>
      ) : null}
      {failed?.error === "pick_someone" ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {people > 0 ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
          <label className="flex min-h-11 items-center gap-2">
            <input
              type="checkbox"
              className="size-5 accent-primary"
              checked={allPicked}
              onChange={(event) => setAll(event.target.checked)}
            />
            {t("selectPage")}
          </label>
          <span className="text-muted-foreground">{t("hint")}</span>
        </div>
      ) : null}
      {children}
      {picked > 0 ? (
        <div
          className={cn(
            SELECTION_BAR_CLASS,
            "flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end",
          )}
        >
          <p role="status" className="text-sm font-medium sm:self-center">
            {t("picked", { count: picked })}
          </p>
          <div className="sm:w-56">
            <SelectField
              id="list"
              label={t("list")}
              value={choice}
              onChange={(event) => setChoice(event.target.value)}
              options={[
                { value: "", label: t("pickList") },
                ...lists.map((name) => ({ value: name, label: name })),
                { value: NEW_LIST, label: t("newList") },
              ]}
              error={choice === NEW_LIST ? undefined : listError}
            />
          </div>
          {choice === NEW_LIST ? (
            <div className="sm:w-56">
              <FormField
                id="newName"
                label={t("newName")}
                defaultValue={failed?.values.newName ?? ""}
                maxLength={contactLimits.tags.maxLength}
                autoFocus
                error={listError}
              />
            </div>
          ) : null}
          <div className="flex gap-2">
            <Button type="submit" pending={pending}>
              {t("submit")}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setAll(false)}>
              {t("clear")}
            </Button>
          </div>
        </div>
      ) : null}
    </form>
  );
}
