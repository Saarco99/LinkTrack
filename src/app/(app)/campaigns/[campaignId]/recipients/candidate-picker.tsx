"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { WarmBadge } from "@/components/warm-badge";
import type { RecipientCandidate } from "@/server/repositories/campaigns";

export function CandidatePicker({
  action,
  candidates,
  warmIds,
}: {
  action: (formData: FormData) => Promise<void>;
  candidates: RecipientCandidate[];
  /** Contacts who usually listen all the way through, to pick first. */
  warmIds: readonly string[];
}) {
  const t = useTranslations("campaigns.recipients");
  const addable = candidates.filter((candidate) => candidate.block === null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  // The selection outlives a submit, so only contacts still addable count.
  const chosen = addable.filter((candidate) => selected.has(candidate.contactId)).length;
  const allSelected = addable.length > 0 && chosen === addable.length;

  const toggle = (contactId: string, checked: boolean) =>
    setSelected((previous) => {
      const next = new Set(previous);
      if (checked) next.add(contactId);
      else next.delete(contactId);
      return next;
    });

  return (
    <form action={action} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4 accent-primary"
            checked={allSelected}
            disabled={addable.length === 0}
            onChange={(event) =>
              setSelected(
                event.target.checked ? new Set(addable.map((c) => c.contactId)) : new Set(),
              )
            }
          />
          {t("selectAll", { count: addable.length })}
        </label>
        <Button type="submit" disabled={chosen === 0}>
          {t("addSelected", { count: chosen })}
        </Button>
      </div>
      <ul className="divide-y divide-border pixel-box border">
        {candidates.map((candidate) => {
          const id = `candidate-${candidate.contactId}`;
          const blocked = candidate.block !== null;
          return (
            <li key={candidate.contactId} className="flex flex-wrap items-center gap-3 px-4 py-2">
              <input
                type="checkbox"
                id={id}
                name="contactId"
                value={candidate.contactId}
                className="size-4 accent-primary"
                disabled={blocked}
                checked={!blocked && selected.has(candidate.contactId)}
                onChange={(event) => toggle(candidate.contactId, event.target.checked)}
                aria-describedby={blocked ? `${id}-block` : undefined}
              />
              <label htmlFor={id} className={blocked ? "text-muted-foreground" : "font-medium"}>
                {candidate.name}
                {candidate.alias ? (
                  <span className="font-normal text-muted-foreground"> · {candidate.alias}</span>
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
            </li>
          );
        })}
      </ul>
    </form>
  );
}
