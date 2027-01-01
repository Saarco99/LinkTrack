"use client";

import { ActionForm } from "@/components/action-form";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";

/** "Delete list" asks first, and says the people themselves stay. */
export function DeleteListForm({
  action,
  name,
  members,
}: {
  action: () => Promise<void>;
  name: string;
  members: number;
}) {
  const t = useTranslations("contacts.lists");
  const [asking, setAsking] = useState(false);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const openRef = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);

  // Move focus with the question, and back when the artist keeps the list.
  useEffect(() => {
    if (asking) confirmRef.current?.focus();
    else if (returnFocus.current) openRef.current?.focus();
    returnFocus.current = false;
  }, [asking]);

  if (!asking) {
    return (
      <Button
        ref={openRef}
        type="button"
        variant="outline"
        className="self-start"
        onClick={() => setAsking(true)}
      >
        {t("delete")}
      </Button>
    );
  }
  return (
    <ActionForm
      action={action}
      role="group"
      aria-labelledby="delete-list-question"
      className="flex flex-col gap-3 rounded-lg border border-destructive/40 p-4"
    >
      <p id="delete-list-question" className="text-sm">
        {t("deleteConfirm", { name, count: members })}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button ref={confirmRef} type="submit" variant="destructive">
          {t("deleteYes")}
        </Button>
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            returnFocus.current = true;
            setAsking(false);
          }}
        >
          {t("deleteNo")}
        </Button>
      </div>
    </ActionForm>
  );
}
