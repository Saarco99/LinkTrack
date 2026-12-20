"use client";

import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useStepGuard, type LeaveAnswer } from "../../step-guard";

interface UnsavedEdits {
  ids: ReadonlySet<string>;
  mark: (messageId: string, unsaved: boolean) => void;
}

const UnsavedEditsContext = createContext<UnsavedEdits | null>(null);

/**
 * Which messages have edits that are not saved yet. Approving takes the saved
 * text, so it waits for them: nobody gets another text than the artist sees.
 */
export function UnsavedEditsProvider({ children }: { children: ReactNode }) {
  const [ids, setIds] = useState<ReadonlySet<string>>(new Set());
  const mark = useCallback((messageId: string, unsaved: boolean) => {
    setIds((previous) => {
      if (previous.has(messageId) === unsaved) return previous;
      const next = new Set(previous);
      if (unsaved) next.add(messageId);
      else next.delete(messageId);
      return next;
    });
  }, []);
  const value = useMemo(() => ({ ids, mark }), [ids, mark]);
  const guard = useCallback((): LeaveAnswer => (ids.size > 0 ? "ask" : "go"), [ids]);
  useStepGuard(guard);
  return <UnsavedEditsContext value={value}>{children}</UnsavedEditsContext>;
}

export function useUnsavedEdits(): UnsavedEdits {
  const context = use(UnsavedEditsContext);
  if (!context) throw new Error("useUnsavedEdits needs an UnsavedEditsProvider");
  return context;
}

/** Reports one editor's state, and forgets it when the editor goes away. */
export function useMarkUnsaved(messageId: string, unsaved: boolean): void {
  const { mark } = useUnsavedEdits();
  useEffect(() => {
    mark(messageId, unsaved);
    return () => mark(messageId, false);
  }, [mark, messageId, unsaved]);
}
