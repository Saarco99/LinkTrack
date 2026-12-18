export interface DocBlock {
  kind: "h1" | "h2" | "p";
  text: string;
}

/**
 * Reads the legal pages' simple format: a line starting with "# " or "## " is
 * a heading, a blank line ends a paragraph, and everything else is text. No
 * HTML or links: the result is only ever rendered as text.
 */
export function parsePlainTextDoc(body: string): DocBlock[] {
  const blocks: DocBlock[] = [];
  let paragraph: string[] = [];
  const add = (kind: DocBlock["kind"], text: string) => {
    if (text !== "") blocks.push({ kind, text });
  };
  const endParagraph = () => {
    add("p", paragraph.join("\n"));
    paragraph = [];
  };
  for (const line of body.split(/\r\n|\r|\n/)) {
    const text = line.trim();
    const heading = /^(##?)(?:\s+(.*))?$/.exec(text);
    if (heading) {
      endParagraph();
      add(heading[1] === "#" ? "h1" : "h2", heading[2] ?? "");
    } else if (text === "") {
      endParagraph();
    } else {
      paragraph.push(text);
    }
  }
  endParagraph();
  return blocks;
}
