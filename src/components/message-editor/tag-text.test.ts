import {
  $createTextNode,
  $getRoot,
  $getSelection,
  $isElementNode,
  $isRangeSelection,
  createEditor,
  DELETE_CHARACTER_COMMAND,
} from "lexical";
import { registerPlainText } from "@lexical/plain-text";
import { describe, expect, it } from "vitest";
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

/** The real editor, without a page around it. */
function editorWith(text: string, { singleLine = false } = {}) {
  const editor = createEditor({
    namespace: "test",
    nodes: [FieldNode],
    onError: (error) => {
      throw error;
    },
  });
  registerPlainText(editor);
  registerFieldTags(editor, { singleLine });
  const update = (run: () => void) => editor.update(run, { discrete: true });
  update(() => $writeTemplate(text));
  return {
    editor,
    update,
    /** Types or pastes at the caret, as one piece of text. */
    type: (typed: string) =>
      update(() => {
        const selection = $getSelection();
        if (!$isRangeSelection(selection)) throw new Error("no caret");
        selection.insertRawText(typed);
      }),
    read: () => editor.read(() => $readTemplate()),
    fields: () =>
      editor.read(() =>
        $getRoot()
          .getChildren()
          .flatMap((block) => ($isElementNode(block) ? block.getChildren() : []))
          .filter($isFieldNode)
          .map((node) => node.getField()),
      ),
  };
}

const caretToEnd = () => {
  $getRoot().selectEnd();
};

describe("a template in the editor", () => {
  it.each([
    "",
    "One line",
    "Hey {{first_name}},\n\nThis is {{track}}.\n\n{{listen_link}}\n\n{{artist}}",
    "{{first_name}}{{track}}{{listen_link}}",
    "\n\n{{ first_name }}\n",
    "Unknown {{nope}}, empty {{}}, single {first_name}, open {{ and close }}",
    "Literal { braces } and {a: {b: 1}}",
    "Two  spaces,\ttab and עברית {{first_name}}",
    "Trailing space ",
  ])("comes back as the same text: %j", (text) => {
    expect(editorWith(text).read()).toBe(text);
  });

  it("shows known fields as tags and leaves unknown ones as text", () => {
    expect(editorWith("{{first_name}}{{ track }} {{nope}}\n{{listen_link}}").fields()).toEqual([
      "first_name",
      "track",
      "listen_link",
    ]);
  });
});

describe("typing", () => {
  it("turns a typed field into a tag and keeps the caret after it", () => {
    const { update, type, read, fields } = editorWith("Hi ");
    update(caretToEnd);
    for (const key of "{{first_name}}") type(key);
    expect(fields()).toEqual(["first_name"]);
    type(", hello");
    expect(read()).toBe("Hi {{first_name}}, hello");
  });

  it("turns pasted fields into tags", () => {
    const { update, type, read, fields } = editorWith("Start ");
    update(caretToEnd);
    type("Hi {{first_name}},\n{{listen_link}}\nBye");
    expect(fields()).toEqual(["first_name", "listen_link"]);
    type("!");
    expect(read()).toBe("Start Hi {{first_name}},\n{{listen_link}}\nBye!");
  });

  it("keeps the subject on one line", () => {
    const { update, type, read } = editorWith("A", { singleLine: true });
    update(caretToEnd);
    type(" line\nand {{track}}\nmore");
    expect(read()).toBe("A line and {{track}} more");
  });

  it("deletes a tag as one unit", () => {
    const { editor, update, read } = editorWith("Hi {{first_name}}");
    update(caretToEnd);
    update(() => editor.dispatchCommand(DELETE_CHARACTER_COMMAND, true));
    expect(read()).toBe("Hi ");
  });
});

describe("the insert buttons", () => {
  it("put a tag at the caret", () => {
    const { update, read, type } = editorWith("Hi , hello");
    update(() => {
      $getRoot().getAllTextNodes()[0]?.select(3, 3);
    });
    update(() => $insertField("first_name"));
    expect(read()).toBe("Hi {{first_name}}, hello");
    type("!");
    expect(read()).toBe("Hi {{first_name}}!, hello");
  });

  it("add at the end when the field has no caret yet", () => {
    const { update, read } = editorWith("Hello ");
    update(() => $insertField("track"));
    expect(read()).toBe("Hello {{track}}");
  });

  it("replace the selected text", () => {
    const { update, read } = editorWith("Hi Maya, hello");
    update(() => {
      $getRoot().getAllTextNodes()[0]?.select(3, 7);
    });
    update(() => $insertField("first_name"));
    expect(read()).toBe("Hi {{first_name}}, hello");
  });

  it("keep a tag apart from the words and tags beside it, so a link stays a link", () => {
    const { update, read } = editorWith("{{artist}}");
    update(() => $insertField("listen_link"));
    update(() => $insertField("track"));
    expect(read()).toBe("{{artist}} {{listen_link}} {{track}}");
    const between = editorWith("Heyyou");
    between.update(() => {
      $getRoot().getAllTextNodes()[0]?.select(3, 3);
    });
    between.update(() => $insertField("first_name"));
    expect(between.read()).toBe("Hey {{first_name}} you");
    const sentence = editorWith("Listen here:");
    sentence.update(() => $insertField("listen_link"));
    expect(sentence.read()).toBe("Listen here: {{listen_link}}");
    const bracket = editorWith("Night Drive (");
    bracket.update(() => $insertField("track_version"));
    expect(bracket.read()).toBe("Night Drive ({{track_version}}");
  });
});

describe("a picked tag", () => {
  /** What the text is after something is done to its only `{{track}}` tag. */
  const after = (text: string, $change: (key: string) => void) => {
    const { update, read, type } = editorWith(text);
    update(() => {
      const tag = $getRoot()
        .getChildren()
        .flatMap((block) => ($isElementNode(block) ? block.getChildren() : []))
        .find((node) => $isFieldNode(node) && node.getField() === "track");
      if (!tag) throw new Error("no tag");
      $change(tag.getKey());
    });
    const changed = read();
    type("|");
    return { changed, caret: read() };
  };

  it.each([
    ["Hear {{track}} now", "Hear now", "Hear| now"],
    ["Hear {{track}}, please", "Hear, please", "Hear|, please"],
    ["Hear {{track}}", "Hear", "Hear|"],
    ["Hear {{track}}\nBye", "Hear\nBye", "Hear|\nBye"],
    ["{{track}} is out", "is out", "|is out"],
    ["Hi\n{{track}} is out", "Hi\nis out", "Hi\n|is out"],
    ["({{track}})", "()", "(|)"],
    ["{{track}}", "", "|"],
    ["{{first_name}} {{track}}", "{{first_name}}", "{{first_name}}|"],
    ["{{first_name}}{{track}}{{artist}}", "{{first_name}}{{artist}}", "{{first_name}}|{{artist}}"],
  ])("goes from %j without a space too many", (text, changed, caret) => {
    expect(after(text, $removeField)).toEqual({ changed, caret });
  });

  it("becomes another field in the same place", () => {
    expect(after("Hear {{track}} now", (key) => $changeField(key, "genre"))).toEqual({
      changed: "Hear {{genre}} now",
      caret: "Hear {{genre}}| now",
    });
  });
});

it("a text node added by other code gets its tags too", () => {
  const { update, read, fields } = editorWith("");
  update(() => {
    $getRoot()
      .selectEnd()
      .insertNodes([$createTextNode("{{bpm}} BPM")]);
  });
  expect(fields()).toEqual(["bpm"]);
  expect(read()).toBe("{{bpm}} BPM");
});
