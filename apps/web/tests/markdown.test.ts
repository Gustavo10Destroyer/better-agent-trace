import { markdownFixtures } from "@agent-trace/test-support";
import { getSchema } from "@tiptap/core";
import { Image } from "@tiptap/extension-image";
import { TableKit } from "@tiptap/extension-table";
import { MarkdownManager } from "@tiptap/markdown";
import { StarterKit } from "@tiptap/starter-kit";
import { describe, expect, it } from "vitest";

const extensions = [StarterKit, TableKit, Image];
const markdown = new MarkdownManager({ extensions });
const schema = getSchema(extensions);

function parseDocument(source: string) {
  const document = schema.nodeFromJSON(markdown.parse(source));
  document.check();
  return document;
}

describe("Markdown editor compatibility", () => {
  it.each(markdownFixtures)("preserves $name through Markdown and structured document conversion", (fixture) => {
    const document = parseDocument(fixture.markdown);
    expect(document.toJSON()).toMatchObject({ type: "doc", content: [fixture.expected] });

    const exported = markdown.serialize(document.toJSON());
    expect(exported.trim()).not.toBe("");
    expect(parseDocument(exported).eq(document)).toBe(true);
  });
});
