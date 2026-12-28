import {
  $applyNodeReplacement,
  $createLineBreakNode,
  $createParagraphNode,
  $createTextNode,
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  $isTextNode,
  DecoratorNode,
  LineBreakNode,
  mergeRegister,
  TextNode,
  type EditorConfig,
  type LexicalEditor,
  type LexicalNode,
  type NodeKey,
} from "lexical";
import { templateSegments, type MergeField } from "@/server/domain/merge-fields";
import { fieldTagClass } from "./tag-style";

/*
 * Templates inside the Lexical editor. A known field is one FieldNode, shown
 * as a named tag; everything else, unknown fields included, is plain text.
 * The text read back is the stored format with `{{field}}`, unchanged.
 */

export type FieldLabels = Record<MergeField, string>;

/**
 * A field as a tag that the caret steps over and deletes in one go. It draws
 * itself without React: the label is fixed text.
 */
export class FieldNode extends DecoratorNode<never> {
  __field: MergeField;
  /** The text it was written as, spaces inside the braces included. */
  __raw: string;

  override $config() {
    return this.config("merge-field", { extends: DecoratorNode });
  }

  constructor(field: MergeField = "first_name", raw = `{{${field}}}`, key?: NodeKey) {
    super(key);
    this.__field = field;
    this.__raw = raw;
  }

  override afterCloneFrom(previous: this): void {
    super.afterCloneFrom(previous);
    this.__field = previous.__field;
    this.__raw = previous.__raw;
  }

  getField(): MergeField {
    return this.getLatest().__field;
  }

  override getTextContent(): string {
    return this.getLatest().__raw;
  }

  override createDOM(config: EditorConfig): HTMLElement {
    // Lexical types a theme's extra keys as `any`.
    const labels: FieldLabels = config.theme.fieldLabels;
    const element = document.createElement("span");
    element.className = fieldTagClass(this.__field);
    element.dir = "auto";
    element.dataset.field = this.__field;
    element.textContent = labels[this.__field];
    return element;
  }

  override updateDOM(): false {
    return false;
  }

  override isInline(): true {
    return true;
  }

  override isKeyboardSelectable(): false {
    return false;
  }
}

export function $isFieldNode(node: LexicalNode | null | undefined): node is FieldNode {
  return node instanceof FieldNode;
}

function $createFieldNode(field: MergeField, raw?: string): FieldNode {
  return $applyNodeReplacement(new FieldNode(field, raw));
}

function $nodesOf(text: string): LexicalNode[] {
  return templateSegments(text).flatMap((segment): LexicalNode[] => {
    if (typeof segment !== "string") return [$createFieldNode(segment.field, segment.raw)];
    return segment
      .split("\n")
      .flatMap((line, index) => [
        ...(index > 0 ? [$createLineBreakNode()] : []),
        ...(line === "" ? [] : [$createTextNode(line)]),
      ]);
  });
}

/** The whole text, in the stored format. */
export function $readTemplate(): string {
  return $getRoot()
    .getChildren()
    .map((block) => block.getTextContent())
    .join("\n");
}

/** Replaces the whole text. Line breaks must be LF. */
export function $writeTemplate(text: string): void {
  $getRoot()
    .clear()
    .append($createParagraphNode().append(...$nodesOf(text)));
}

/**
 * Puts a tag at the caret, or at the end when there is none. It gets a space
 * towards a word, the end of a sentence or another tag next to it: a link that
 * touches a word stops working.
 */
export function $insertField(field: MergeField): void {
  const current = $getSelection();
  const selection = $isRangeSelection(current) ? current : $getRoot().selectEnd();
  const node = $createFieldNode(field);
  selection.insertNodes([node]);
  const before = node.getPreviousSibling()?.getTextContent() ?? "";
  const after = node.getNextSibling()?.getTextContent() ?? "";
  if (/[\p{L}\p{N}.,:;!?)\]}]$/u.test(before)) node.insertBefore($createTextNode(" "));
  if (/^[\p{L}\p{N}{]/u.test(after)) node.insertAfter($createTextNode(" "));
  node.selectNext(0, 0);
}

/**
 * Takes a tag out and puts the caret there. The space that stood before it
 * goes too when it would now stand before another space, a comma or the end of
 * the line, and so does one that would now start the line.
 */
export function $removeField(key: NodeKey): void {
  const node = $getNodeByKey(key);
  if (!$isFieldNode(node)) return;
  const before = node.getPreviousSibling();
  const next = node.getNextSibling();
  const after = next?.getTextContent() ?? "";
  // First, so the caret has a place when the tag is gone.
  node.selectPrevious();
  node.remove();
  const startsLine = before === null || before.getTextContent() === "\n";
  if (startsLine && $isTextNode(next) && after.startsWith(" ") && after.length > 1) {
    next.setTextContent(after.slice(1));
    next.select(0, 0);
  }
  if (!$isTextNode(before)) return;
  const text = before.getTextContent();
  if (!text.endsWith(" ") || !/^($|[\s.,:;!?])/.test(after)) return;
  if (text.length === 1) {
    before.selectPrevious();
    before.remove();
    return;
  }
  before.setTextContent(text.slice(0, -1));
  before.select(text.length - 1, text.length - 1);
}

/** Puts another field in a tag's place, with the caret after it. */
export function $changeField(key: NodeKey, field: MergeField): void {
  const node = $getNodeByKey(key);
  if (!$isFieldNode(node)) return;
  node.replace($createFieldNode(field)).selectNext(0, 0);
}

/** Where the caret was in a text node that is replaced by several nodes. */
function $moveCaret(nodes: readonly LexicalNode[], offset: number): void {
  let rest = offset;
  for (const node of nodes) {
    const size = node.getTextContentSize();
    if ($isTextNode(node) && rest <= size) {
      node.select(rest, rest);
      return;
    }
    if (rest === 0) {
      node.selectPrevious();
      return;
    }
    if (rest <= size) {
      node.selectNext(0, 0);
      return;
    }
    rest -= size;
  }
}

/**
 * Turns fields that were typed, pasted or put in by the phone's keyboard into
 * tags, and line breaks inside a text into real ones (spaces in a one-line
 * field).
 */
export function registerFieldTags(
  editor: LexicalEditor,
  { singleLine }: { singleLine: boolean },
): () => void {
  return mergeRegister(
    editor.registerNodeTransform(TextNode, (node) => {
      // Replacing text in the middle of a composition breaks it.
      if (node.isComposing()) return;
      const text = node.getTextContent();
      const nodes = $nodesOf(singleLine ? text.replaceAll("\n", " ") : text);
      const [first, ...others] = nodes;
      if (
        first === undefined ||
        (others.length === 0 && $isTextNode(first) && first.getTextContent() === text)
      ) {
        return;
      }
      const selection = $getSelection();
      const caret =
        $isRangeSelection(selection) &&
        selection.isCollapsed() &&
        selection.anchor.key === node.getKey()
          ? selection.anchor.offset
          : null;
      node.replace(first);
      let last = first;
      for (const next of others) {
        last.insertAfter(next);
        last = next;
      }
      if (caret !== null) $moveCaret(nodes, caret);
    }),
    editor.registerNodeTransform(LineBreakNode, (node) => {
      if (singleLine) node.replace($createTextNode(" "));
    }),
  );
}
