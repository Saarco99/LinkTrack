"use client";

import { createEmptyHistoryState, registerHistory } from "@lexical/history";
import { registerPlainText } from "@lexical/plain-text";
import {
  $addUpdateTag,
  $getNearestNodeFromDOMNode,
  $getSelection,
  $isElementNode,
  $isRangeSelection,
  $selectAll,
  $setSelection,
  COMMAND_PRIORITY_CRITICAL,
  COMMAND_PRIORITY_LOW,
  createEditor,
  DELETE_CHARACTER_COMMAND,
  DELETE_LINE_COMMAND,
  DELETE_WORD_COMMAND,
  HISTORY_MERGE_TAG,
  HISTORY_PUSH_TAG,
  INSERT_LINE_BREAK_COMMAND,
  INSERT_PARAGRAPH_COMMAND,
  mergeRegister,
  SKIP_DOM_SELECTION_TAG,
  SKIP_SCROLL_INTO_VIEW_TAG,
  type LexicalEditor,
  type NodeKey,
} from "lexical";
import {
  useEffect,
  useImperativeHandle,
  useRef,
  useSyncExternalStore,
  type ComponentProps,
  type Ref,
} from "react";
import { cn } from "@/lib/utils";
import type { MergeField } from "@/server/domain/merge-fields";
import { caretInSight, followCaret } from "./keyboard-viewport";
import {
  $changeField,
  $insertField,
  $isFieldNode,
  $readTemplate,
  $removeField,
  $writeTemplate,
  FieldNode,
  registerFieldTags,
} from "./tag-text";
import { useFieldLabels } from "./use-field-labels";

export interface TagEditorHandle {
  focus(): void;
  /** Adds a field as a tag at the caret and returns there. */
  insert(field: MergeField): void;
  /** Takes the picked tag out. */
  removePicked(): void;
  /** Puts another field in the picked tag's place. */
  changePicked(field: MergeField): void;
  /** Leaves the picked tag as it is. */
  unpick(): void;
}

const noSubscription = () => () => {};

/** Typing in one burst is one step for undo. */
const UNDO_STEP_MS = 300;

/**
 * "Select all" from a phone's menu puts the selection on the field itself.
 * Lexical 0.54 reads the end of that as "after the first piece" when the text
 * ends with a tag, so it is turned into the editor's own "everything". Tools
 * that fill in text may select and insert before the browser reports the new
 * selection, so it is also checked right before any input.
 */
function registerNativeSelectAll(editor: LexicalEditor, root: HTMLElement): () => void {
  const takeOverSelectAll = () => {
    const selection = document.getSelection();
    if (selection === null || selection.rangeCount === 0) return;
    const range = selection.getRangeAt(0);
    if (
      range.startContainer === root &&
      range.endContainer === root &&
      range.startOffset === 0 &&
      range.endOffset === root.childNodes.length
    ) {
      editor.update(
        () => {
          $selectAll();
        },
        { discrete: true },
      );
    }
  };
  document.addEventListener("selectionchange", takeOverSelectAll);
  // Capture: before Lexical's own listener on the same element.
  root.addEventListener("beforeinput", takeOverSelectAll, { capture: true });
  return () => {
    document.removeEventListener("selectionchange", takeOverSelectAll);
    root.removeEventListener("beforeinput", takeOverSelectAll, { capture: true });
  };
}

/**
 * Deleting on a phone moved the page with every letter: the editor scrolled to
 * the caret by its own rule and the browser by another. A caret that is in
 * sight needs no scrolling.
 */
function registerStillDeletes(editor: LexicalEditor): () => void {
  const stay = () => {
    if (caretInSight()) $addUpdateTag(SKIP_SCROLL_INTO_VIEW_TAG);
    return false;
  };
  return mergeRegister(
    editor.registerCommand(DELETE_CHARACTER_COMMAND, stay, COMMAND_PRIORITY_CRITICAL),
    editor.registerCommand(DELETE_WORD_COMMAND, stay, COMMAND_PRIORITY_CRITICAL),
    editor.registerCommand(DELETE_LINE_COMMAND, stay, COMMAND_PRIORITY_CRITICAL),
  );
}

/**
 * While a tag is picked, deleting takes the tag, on whichever side of it the
 * caret is. Phones say so with `beforeinput`, keyboards through a command.
 */
function registerPickedDelete(
  editor: LexicalEditor,
  root: HTMLElement,
  removePicked: () => boolean,
): () => void {
  const onBeforeInput = (event: InputEvent) => {
    if (!event.inputType.startsWith("delete") || !removePicked()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  root.addEventListener("beforeinput", onBeforeInput, { capture: true });
  return mergeRegister(
    () => root.removeEventListener("beforeinput", onBeforeInput, { capture: true }),
    ...[DELETE_CHARACTER_COMMAND, DELETE_WORD_COMMAND, DELETE_LINE_COMMAND].map((command) =>
      editor.registerCommand(command, removePicked, COMMAND_PRIORITY_CRITICAL),
    ),
  );
}

/** The tag right before the caret, where nothing is selected. */
function $tagBeforeCaret(): FieldNode | null {
  const selection = $getSelection();
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) return null;
  const { anchor } = selection;
  const node = anchor.getNode();
  const before = $isElementNode(node)
    ? node.getChildAtIndex(anchor.offset - 1)
    : anchor.offset === 0
      ? node.getPreviousSibling()
      : null;
  return $isFieldNode(before) ? before : null;
}

/** Marks the update that puts the caret beside a tag that was just picked. */
const PICK_TAG = "pick-tag";

interface PickedTag {
  key: NodeKey;
  /** Where the caret was put; once it is elsewhere, the artist went on. */
  caret: string;
}

function markTag(editor: LexicalEditor, key: NodeKey, on: boolean): void {
  const element = editor.getElementByKey(key);
  if (!element) return;
  if (on) element.dataset.picked = "";
  else delete element.dataset.picked;
}

/** The caret as one text, to see whether it moved. */
function $caret(): string {
  const selection = $getSelection();
  if (!$isRangeSelection(selection)) return "";
  const { anchor, focus } = selection;
  return `${anchor.key}:${anchor.offset}-${focus.key}:${focus.offset}`;
}

/**
 * A tag is one piece, so browsers put no caret anywhere when it is clicked.
 * The caret goes to the nearest side of the tag instead, and the tag is picked.
 */
function registerTagClicks(
  editor: LexicalEditor,
  root: HTMLElement,
  pick: (key: NodeKey, field: MergeField) => void,
): () => void {
  const onMouseDown = (event: MouseEvent) => {
    const tag = event.target instanceof Element ? event.target.closest("[data-field]") : null;
    if (tag === null || event.button !== 0) return;
    event.preventDefault();
    const box = tag.getBoundingClientRect();
    const leftHalf = event.clientX < box.left + box.width / 2;
    const rtl = getComputedStyle(tag.parentElement ?? root).direction === "rtl";
    editor.update(
      () => {
        const node = $getNearestNodeFromDOMNode(tag);
        if (!$isFieldNode(node)) return;
        if (leftHalf !== rtl) node.selectPrevious();
        else node.selectNext(0, 0);
        pick(node.getKey(), node.getField());
      },
      { tag: PICK_TAG, onUpdate: () => editor.focus() },
    );
  };
  root.addEventListener("mousedown", onMouseDown);
  return () => root.removeEventListener("mousedown", onMouseDown);
}

/**
 * A plain-text field that shows `{{fields}}` as named tags. `value` and
 * `onChange` carry the stored format with LF line breaks. Built on Lexical,
 * because a hand-made contenteditable breaks undo, phone keyboards and input
 * methods.
 */
export function TagEditor({
  ref,
  value,
  onChange,
  onPick,
  singleLine = false,
  className,
  ...props
}: {
  ref?: Ref<TagEditorHandle>;
  value: string;
  onChange: (value: string) => void;
  /** A tag was clicked or stepped over with the arrow keys, or null once the artist goes on with something else. */
  onPick?: (field: MergeField | null) => void;
  singleLine?: boolean;
} & Omit<ComponentProps<"div">, "ref" | "onChange" | "children" | "contentEditable">) {
  const labels = useFieldLabels();
  const rootRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<LexicalEditor | null>(null);
  const onChangeRef = useRef(onChange);
  const onPickRef = useRef(onPick);
  const picked = useRef<PickedTag | null>(null);
  // What the parent has, or will have once it renders the last changes. A
  // `value` that is not in here came from somewhere else, such as a button.
  const ownValues = useRef([value]);
  // The server's HTML cannot be typed in: text entered before the editor
  // starts would be lost.
  const ready = useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );

  useEffect(() => {
    onChangeRef.current = onChange;
    onPickRef.current = onPick;
  }, [onChange, onPick]);

  useEffect(() => {
    const root = rootRef.current;
    if (root === null) return;
    const editor = createEditor({
      namespace: "message",
      nodes: [FieldNode],
      theme: { fieldLabels: labels },
      onError: (error) => {
        throw error;
      },
    });
    editorRef.current = editor;
    const last = () => ownValues.current.at(-1) ?? "";
    const unpick = () => {
      if (picked.current === null) return;
      markTag(editor, picked.current.key, false);
      picked.current = null;
      onPickRef.current?.(null);
    };
    const pick = (key: NodeKey, field: MergeField) => {
      if (picked.current) markTag(editor, picked.current.key, false);
      picked.current = { key, caret: $caret() };
      markTag(editor, key, true);
      onPickRef.current?.(field);
    };
    const removePicked = () => {
      const key = picked.current?.key;
      if (key === undefined) return false;
      editor.update(() => $removeField(key), { tag: HISTORY_PUSH_TAG });
      return true;
    };
    // Without a mouse, stepping over a tag with the arrow keys picks it.
    let stepped = false;
    const onKeyDown = (event: KeyboardEvent) => {
      stepped = !event.shiftKey && (event.key === "ArrowLeft" || event.key === "ArrowRight");
    };
    root.addEventListener("keydown", onKeyDown, { capture: true });
    const initial = last();
    // Before the editor's own listeners, so a picked tag goes first.
    const unregisterDelete = registerPickedDelete(editor, root, removePicked);
    editor.setRootElement(root);
    const unregister = mergeRegister(
      registerPlainText(editor),
      registerNativeSelectAll(editor, root),
      registerStillDeletes(editor),
      registerTagClicks(editor, root, pick),
      registerFieldTags(editor, { singleLine }),
      registerHistory(editor, createEmptyHistoryState(), UNDO_STEP_MS),
      ...(singleLine
        ? [
            editor.registerCommand(INSERT_LINE_BREAK_COMMAND, () => true, COMMAND_PRIORITY_LOW),
            editor.registerCommand(INSERT_PARAGRAPH_COMMAND, () => true, COMMAND_PRIORITY_LOW),
          ]
        : []),
      editor.registerUpdateListener(({ editorState, tags }) => {
        const text = editorState.read($readTemplate);
        const moved = picked.current?.caret !== editorState.read($caret);
        if (!tags.has(PICK_TAG) && (moved || text !== last())) {
          unpick();
          const tag = stepped && text === last() ? editorState.read($tagBeforeCaret) : null;
          stepped = false;
          if (tag) editorState.read(() => pick(tag.getKey(), tag.getField()));
        }
        if (text === last()) return;
        if (document.activeElement === root) followCaret();
        ownValues.current.push(text);
        onChangeRef.current(text);
      }),
    );
    editor.update(() => $writeTemplate(initial), {
      discrete: true,
      tag: [HISTORY_MERGE_TAG, SKIP_DOM_SELECTION_TAG],
    });
    return () => {
      unregister();
      unregisterDelete();
      root.removeEventListener("keydown", onKeyDown, { capture: true });
      editor.setRootElement(null);
      editorRef.current = null;
    };
  }, [labels, singleLine]);

  useEffect(() => {
    const known = ownValues.current.lastIndexOf(value);
    if (known !== -1) {
      ownValues.current.splice(0, known);
      return;
    }
    ownValues.current = [value];
    editorRef.current?.update(
      () => {
        $setSelection(null);
        $writeTemplate(value);
      },
      { tag: [HISTORY_PUSH_TAG, SKIP_DOM_SELECTION_TAG] },
    );
  }, [value]);

  useImperativeHandle(ref, () => {
    const changePick = ($change: (key: NodeKey) => void) => {
      const editor = editorRef.current;
      const key = picked.current?.key;
      if (!editor || key === undefined) return;
      editor.update(() => $change(key), {
        tag: HISTORY_PUSH_TAG,
        onUpdate: () => editor.focus(),
      });
    };
    return {
      focus: () => editorRef.current?.focus(),
      insert: (field) => {
        const editor = editorRef.current;
        editor?.update(() => $insertField(field), {
          tag: HISTORY_PUSH_TAG,
          onUpdate: () => editor.focus(),
        });
      },
      removePicked: () => changePick((key) => $removeField(key)),
      changePicked: (field) => changePick((key) => $changeField(key, field)),
      unpick: () => {
        const editor = editorRef.current;
        if (!editor || picked.current === null) return;
        markTag(editor, picked.current.key, false);
        picked.current = null;
        onPickRef.current?.(null);
      },
    };
  }, []);

  return (
    <div
      ref={rootRef}
      role="textbox"
      tabIndex={0}
      aria-multiline={!singleLine}
      aria-readonly={ready ? undefined : true}
      contentEditable={ready}
      suppressContentEditableWarning
      spellCheck
      dir="auto"
      className={cn(
        "pixel-box w-full min-w-0 border bg-transparent px-2.5 py-2 text-base leading-7 break-words whitespace-pre-wrap transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm md:leading-7 dark:bg-input/30 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40",
        className,
      )}
      {...props}
    />
  );
}
