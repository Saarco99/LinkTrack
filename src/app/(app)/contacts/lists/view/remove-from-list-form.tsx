"use client";

import { ActionForm } from "@/components/action-form";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { SELECTION_BAR_CLASS, useSelection } from "../use-selection";

/** The people on one page of a list, each with a tick, and "Remove selected from list". */
export function RemoveFromListForm({
  action,
  people,
  children,
}: {
  action: (formData: FormData) => Promise<void>;
  /** How many people this page shows. */
  people: number;
  children: ReactNode;
}) {
  const t = useTranslations("contacts.lists");
  const { ref, picked, allPicked, recount, setAll } = useSelection(people);
  return (
    <ActionForm ref={ref} action={action} onChange={recount} className="flex flex-col gap-3">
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
        {picked > 0 ? (
          <span role="status" className="text-muted-foreground">
            {t("picker.picked", { count: picked })}
          </span>
        ) : null}
      </div>
      {children}
      {picked > 0 ? (
        <div className={SELECTION_BAR_CLASS}>
          <Button type="submit" variant="outline">
            {t("removeSelected")}
          </Button>
        </div>
      ) : null}
    </ActionForm>
  );
}
