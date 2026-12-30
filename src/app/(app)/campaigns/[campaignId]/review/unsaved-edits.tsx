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
interface Editor {
  save: SaveEdit;
  /** Goes back to the saved text. */
  reset: () => void;
}

interface UnsavedEdits {
  ids: ReadonlySet<string>;
  mark: (messageId: string, unsaved: boolean) => void;
  register: (messageId: string, editor: Editor) => () => void;
  /** Saves one message's edits, when it has any. */
  save: (messageId: string) => Promise<boolean>;
  /** Saves every message with edits; true when all of them are saved. */
  saveAll: () => Promise<boolean>;
  /** Tells what a message says after a save: `shown` is the print it had until then. */
  saidNow: (messageId: string, shown: string, words: string) => void;
  /**
   * The print to approve a message with. Right after a save that is the print
   * of the saved text, although the page may still hold the one before.
   */
  wordsOf: (messageId: string, shown: string) => string;
  /** Tells what the page shows now: once it caught up with a save, only that counts. */
  saw: (messageId: string, shown: string) => void;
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
  const editors = useRef(new Map<string, Editor>());
  const mark = useCallback((messageId: string, unsaved: boolean) => {
    setIds((previous) => {
      if (previous.has(messageId) === unsaved) return previous;
      const next = new Set(previous);
      if (unsaved) next.add(messageId);
      else next.delete(messageId);
      return next;
    });
  }, []);
  const register = useCallback((messageId: string, editor: Editor) => {
    editors.current.set(messageId, editor);
    return () => {
      if (editors.current.get(messageId) === editor) editors.current.delete(messageId);
    };
  }, []);
  const save = useCallback(
    async (messageId: string) =>
      ids.has(messageId) ? ((await editors.current.get(messageId)?.save()) ?? false) : true,
    [ids],
  );
  const saveAll = useCallback(async () => {
    const results = await Promise.all([...ids].map((messageId) => save(messageId)));
    return results.every(Boolean);
  }, [ids, save]);
  const saves = useRef(new Map<string, { shown: string; words: string }>());
  const saidNow = useCallback((messageId: string, shown: string, words: string) => {
    saves.current.set(messageId, { shown, words });
  }, []);
  const wordsOf = useCallback((messageId: string, shown: string) => {
    const last = saves.current.get(messageId);
    return last?.shown === shown ? last.words : shown;
  }, []);
  const saw = useCallback((messageId: string, shown: string) => {
    const last = saves.current.get(messageId);
    if (last && last.shown !== shown) saves.current.delete(messageId);
  }, []);
  const value = useMemo(
    () => ({ ids, mark, register, save, saveAll, saidNow, wordsOf, saw }),
    [ids, mark, register, save, saveAll, saidNow, wordsOf, saw],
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
  const discard = useCallback(() => {
    for (const messageId of ids) editors.current.get(messageId)?.reset();
  }, [ids]);
  useStepGuard({ guard, unsaved: ids.size > 0, discard });
  return <UnsavedEditsContext value={value}>{children}</UnsavedEditsContext>;
}

export function useUnsavedEdits(): UnsavedEdits {
  const context = use(UnsavedEditsContext);
  if (!context) throw new Error("useUnsavedEdits needs an UnsavedEditsProvider");
  return context;
}

/** Reports one editor's state and how to save it, and forgets both when the editor goes away. */
export function useMarkUnsaved(
  messageId: string,
  unsaved: boolean,
  save: SaveEdit,
  reset: () => void,
): void {
  const { mark, register } = useUnsavedEdits();
  useEffect(() => {
    mark(messageId, unsaved);
    return () => mark(messageId, false);
  }, [mark, messageId, unsaved]);
  useEffect(() => register(messageId, { save, reset }), [register, messageId, save, reset]);
}
