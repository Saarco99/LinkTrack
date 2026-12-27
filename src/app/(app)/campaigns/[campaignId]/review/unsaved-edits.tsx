"use client";

import { useRouter } from "next/navigation";
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { OpenStep } from "@/server/domain/campaign-steps";
import { useStepGuard, type LeaveAnswer } from "../../step-guard";

/** Saves one editor's text; true when it is saved. */
export type SaveEdit = () => Promise<boolean>;

interface UnsavedEdits {
  ids: ReadonlySet<string>;
  mark: (messageId: string, unsaved: boolean) => void;
  register: (messageId: string, save: SaveEdit) => () => void;
  /** Saves one message's edits, when it has any. */
  save: (messageId: string) => Promise<boolean>;
  /** Saves every message with edits; true when all of them are saved. */
  saveAll: () => Promise<boolean>;
}

const UnsavedEditsContext = createContext<UnsavedEdits | null>(null);

/**
 * Which messages have edits that are not saved yet. Approving takes the saved
 * text, so the buttons that go on save the edits first, and stay put when one
 * cannot be saved: nobody gets another text than the artist sees.
 */
export function UnsavedEditsProvider({
  campaignId,
  children,
}: {
  campaignId: string;
  children: ReactNode;
}) {
  const router = useRouter();
  const [ids, setIds] = useState<ReadonlySet<string>>(new Set());
  const savers = useRef(new Map<string, SaveEdit>());
  const mark = useCallback((messageId: string, unsaved: boolean) => {
    setIds((previous) => {
      if (previous.has(messageId) === unsaved) return previous;
      const next = new Set(previous);
      if (unsaved) next.add(messageId);
      else next.delete(messageId);
      return next;
    });
  }, []);
  const register = useCallback((messageId: string, save: SaveEdit) => {
    savers.current.set(messageId, save);
    return () => {
      if (savers.current.get(messageId) === save) savers.current.delete(messageId);
    };
  }, []);
  const save = useCallback(
    async (messageId: string) =>
      ids.has(messageId) ? ((await savers.current.get(messageId)?.()) ?? false) : true,
    [ids],
  );
  const saveAll = useCallback(async () => {
    const results = await Promise.all([...ids].map((messageId) => save(messageId)));
    return results.every(Boolean);
  }, [ids, save]);
  const value = useMemo(
    () => ({ ids, mark, register, save, saveAll }),
    [ids, mark, register, save, saveAll],
  );
  // Another step in the step bar saves the edits first, like the main button.
  const guard = useCallback(
    (to: OpenStep): LeaveAnswer => {
      if (ids.size === 0) return "go";
      void saveAll().then((saved) => {
        if (saved) router.push(`/campaigns/${campaignId}/${to}`);
      });
      return "saving";
    },
    [campaignId, ids, router, saveAll],
  );
  useStepGuard({ guard, unsaved: ids.size > 0 });
  return <UnsavedEditsContext value={value}>{children}</UnsavedEditsContext>;
}

export function useUnsavedEdits(): UnsavedEdits {
  const context = use(UnsavedEditsContext);
  if (!context) throw new Error("useUnsavedEdits needs an UnsavedEditsProvider");
  return context;
}

/** Reports one editor's state and how to save it, and forgets both when the editor goes away. */
export function useMarkUnsaved(messageId: string, unsaved: boolean, save: SaveEdit): void {
  const { mark, register } = useUnsavedEdits();
  useEffect(() => {
    mark(messageId, unsaved);
    return () => mark(messageId, false);
  }, [mark, messageId, unsaved]);
  useEffect(() => register(messageId, save), [register, messageId, save]);
}
